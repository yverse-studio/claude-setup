import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from sound_library import main, pick, problems

SHIPPED = Path(__file__).resolve().parent.parent / "sound"

CLEAN = {
    "id": "thud-soft-01", "kind": "sfx", "category": "thud", "licence": "CC0-1.0",
    "url": "https://kenney.nl/assets/impact-sounds", "proof": "licences/kenney/License.txt",
    "file": "sfx/thud/thud-soft-01.wav", "presets": ["explainer"], "tags": ["warm"], "lufs": -20.0,
}


def library(entries, files=("licences/kenney/License.txt", "sfx/thud/thud-soft-01.wav")):
    root = Path(tempfile.mkdtemp())
    for name in files:
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text("x")
    (root / "manifest.json").write_text(json.dumps({"entries": entries}))
    return root


class Check(unittest.TestCase):
    def test_clean_entry_passes(self):
        self.assertEqual(problems(library([CLEAN])), [])

    def test_cc_by_is_rejected(self):
        found = problems(library([{**CLEAN, "licence": "CC-BY-4.0"}]))
        self.assertTrue(any("licence" in line for line in found))

    def test_missing_proof_is_rejected(self):
        found = problems(library([CLEAN], files=("sfx/thud/thud-soft-01.wav",)))
        self.assertTrue(any("proof" in line for line in found))

    def test_music_needs_bpm_and_known_mood(self):
        music = {**CLEAN, "kind": "music", "mood": "elevator", "file": CLEAN["file"]}
        found = problems(library([music]))
        self.assertTrue(any("bpm" in line for line in found))
        self.assertTrue(any("group" in line for line in found))

    def test_unknown_preset_and_duplicate_id(self):
        found = problems(library([{**CLEAN, "presets": ["vlog"]}, CLEAN]))
        self.assertTrue(any("presets" in line for line in found))
        self.assertTrue(any("duplicate" in line for line in found))


class ManifestOnly(unittest.TestCase):
    """CI has no audio (#884): the manifest rules still bite, a missing file does not."""

    def test_missing_files_pass_only_with_the_flag(self):
        root = str(library([CLEAN], files=()))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(main(["x", "check", root]), 1)
            self.assertEqual(main(["x", "check", root, "--manifest-only"]), 0)
            self.assertEqual(main(["x", "check", root, "--manifest"]), 2)  # an unknown flag is usage, never a pass

    def test_a_folder_without_a_manifest_is_not_clean(self):
        for flag in ([], ["--manifest-only"]):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(main(["x", "check", tempfile.mkdtemp(), *flag]), 1)
            self.assertIn("no manifest.json", out.getvalue())

    def test_the_manifest_rules_still_fail(self):
        music = {**CLEAN, "id": "bed", "kind": "music", "mood": "chill", "file": "music/chill/bed.mp3", "bpm": 90}
        self.assertEqual(problems(library([music], files=()), check_files=False), [])
        for base, broken in ((CLEAN, {"licence": "CC-BY-4.0"}), (CLEAN, {"url": None}), (CLEAN, {"tags": []}), (CLEAN, {"proof": None}),
                             (CLEAN, {"proof": "licences/../x.txt"}), (CLEAN, {"proof": "licences/"}), (CLEAN, {"proof": "licences/kenney/"}),
                             (CLEAN, {"id": "Thud 1", "file": "sfx/thud/Thud 1.wav"}), (CLEAN, {"file": "sfx/thud/thud-soft-01.mp3"}), (music, {"file": "music/chill/bed.html"}), (music, {"bpm": 9}), (CLEAN, {"file": None}), (CLEAN, {"file": "/etc/passwd"}), (CLEAN, {"file": "sfx/thud/thud-soft-1.wav"}),
                             (CLEAN, {"file": "sfx/hit/thud-soft-01.wav"}), (CLEAN, {"lufs": None}), (music, {"bpm": None})):
            found = problems(library([{**base, **broken}], files=()), check_files=False)
            self.assertEqual(len(found), 1, (broken, found))


class Paths(unittest.TestCase):
    def test_absolute_and_parent_paths_are_not_proof(self):
        for proof in ("/etc/passwd", "../manifest.json", "sfx/thud/thud-soft-01.wav"):
            found = problems(library([{**CLEAN, "proof": proof}]))
            self.assertTrue(any("proof" in line for line in found), proof)

    def test_absolute_file_is_rejected(self):
        found = problems(library([{**CLEAN, "file": "/etc/passwd"}]))
        self.assertTrue(any("outside the library" in line for line in found))

    def test_bad_bpm_and_malformed_entry_are_reported_not_raised(self):
        music = {**CLEAN, "kind": "music", "mood": "chill", "bpm": "fast"}
        self.assertTrue(any("bpm" in line for line in problems(library([music, "oops", {}]))))


class Shipped(unittest.TestCase):
    def test_shipped_library_is_clean(self):
        self.assertEqual(problems(SHIPPED, check_files=False), [])  # the audio lives outside the repo (#884)

    def test_real_talk_has_no_whoosh_bell_or_glitch(self):
        for category in ("whoosh", "bell", "glitch", "riser"):
            with self.assertRaises(ValueError):
                pick(SHIPPED, category, "real_talk")

    def test_glitch_needs_the_opt_in_tag(self):
        with self.assertRaises(ValueError):
            pick(SHIPPED, "glitch", "big")
        self.assertIn("glitch", pick(SHIPPED, "glitch", "big", tag="opt-in").name)

    def test_pick_never_repeats_the_last_file(self):
        first = pick(SHIPPED, "thud", "real_talk")
        self.assertNotEqual(pick(SHIPPED, "thud", "real_talk", last=first.relative_to(SHIPPED).as_posix()), first)


if __name__ == "__main__":
    unittest.main()

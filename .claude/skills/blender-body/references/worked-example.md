# Worked example: where Luna went wrong and what fixed it

| Round | Mistake | Rule |
|---|---|---|
| lc3 to lc4 | head scaled and moved, trapezius cut | 1 |
| lc6 to lc10 | Face keys inverted every hand and smooth edit in renders | 7 |
| lc10, lc11 | tilt, contact, cleavage, forms and profile stacked on the bust; reviewer let both through on numbers | 2, 4 |
| lc11 | chest trim at the neck base, 400-iteration smooth | 1, 7 |
| lc12 | side fit on a wrong trace plus lumbar fill forms | 6 |
| lc1 to lc13 | no posed frame until the animator's clip showed 11 errors | 3 |
| 2026-10-18 14:29 | user's decision: Hinata rigged base; its neck, bust shape and rig stay, shape keys on top (waist, hips, butt; bust scaled from Hinata's own breast mesh, no stuck-on spheres) | 1, 2 |

The full story, root causes, tool gotchas and his taste: `patches/base-body/LESSONS.md`.
Files: `characters/luna/REVIEWER-TO-BUILDER.md` (contract and verdicts), `BUILDER-HANDOFF.md` (LIVE
STATE blocks), `REVIEWER-HANDOFF.md`, `proof/rika-test/ERRORS.md` (the 11 posed errors), tools
`characters/luna/tools/handin-cloud.sh`, `quickcheck.sh`, `luna_facekeysync.py`, and `tools/ref-tracker/trk2/t3/zoom5.py`, all under
`/mnt/project-files/companyxy/patches/base-body/`.

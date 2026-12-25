# Our animation library (check it before searching the web)

Lives on the laptop at `lib/anims` under `STUDIO_ROOT`. Index: `catalog.json`. The full list with per-job pointers and
the gaps is `ANIM-LIBRARY.md` in the same folder: read it and keep it as the one home; this page holds only the pack
table so the two cannot drift. Raw packs stay out of git. Facts below from the laptop gate of 2026-12-23
(`catalog.json`, 7 packs); re-read the catalog before relying on a count.

| Pack | Clips | Licence and duty | Public template (this repo) |
|---|---|---|---|
| Rocketbox (`microsoft/Microsoft-Rocketbox`, `_source/AN_rocketbox`) | 471 local, 3 fitted in `sfw/solo/locomotion` | MIT (`LICENSE.md`); the README says "available for research and academic use": **open check, settle before any sale** | no raw clips; fitted clips only after the check |
| Quaternius UAL 1 | 45 | CC0 | yes |
| Quaternius UAL 2 | 42 | CC0 | yes |
| KayKit 1.2 | 30 (mostly fantasy and combat) | CC0 | yes |
| 100STYLE (Mason, Starke, Komura) | 810 BVH, zip not unpacked (3.4 GB) | CC BY 4.0, credit the authors | yes with credit; source of the natural-NPC plan |
| Mixamo basics | 23 | free in games, no raw redistribution | no raw FBX, never committed or shipped |
| CMU action | 14 | free incl. commercial, credit asked | no raw takes |

## Search
- By the `jobs` tags in `catalog.json`: `walk, start, stop, turn, talk, sit, carry, phone, market, eat, scooter`.
  "idle", "crouch", "shrug", "deny" and "hold bag" are not tags: search the clip name for them (for example
  `static/f_hold_bag_idle_01` has job `carry`).
- `catalog.json` holds no fit data. The fit numbers of a fitted clip are in its own folder, `sfw/solo/<kind>/AN_*/gate`.
  Folders under `sfw/solo/`: `idle`, `locomotion`, `gesture`, `action`. Names are `AN_<pack>[-_]<job>` (some use `_`, e.g.
  `AN_rb_walk`).
- A clip counts as fitted only if it passes on every figure of the crowd (feet on floor, loop seam, planted-foot slide);
  walks are the weak spot.

## Gaps
- **Eating:** drinking exists, and Quaternius UAL 2 `Consume` is tagged `eat`. No fork-and-plate clip exists.
- **Scooter riding:** none. Candidates only, closest and needing a hand-made clip: `Driving_Loop`, `Slide_*` (Quaternius),
  100STYLE `Balance`.

Public repo: never commit raw clips here. Older fit numbers (2026-11-30): vacation-game project files
`research/anim-inventory-2026-11-30.md`.

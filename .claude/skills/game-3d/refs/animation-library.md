# Our animation library (check it before searching the web)

Lives on the laptop at `lib/anims` under `STUDIO_ROOT`, index
`catalog.json`; clips live in `sfw/solo/{idle,locomotion,gesture}/` as `AN_<pack>-<job>` (`AN_rb-*` Rocketbox, `AN_mx-*`
Mixamo). Search by job (idle, walk, crouch, sit, talk, shrug, deny, hold bag) in `catalog.json`, then check the fit
rows before use. Packs: Rocketbox (MIT, credit text kept with the clips, 471 more FBX in `microsoft/Microsoft-Rocketbox`
`Assets/Animations`), Mixamo (free in games, never commit or ship the raw FBX), CMU mocap (free incl. commercial,
credit asked; raw takes, need a cut loop window). A clip counts only if it passes on every figure of the crowd
(feet on floor, loop seam, planted-foot slide); walks are the weak spot. **Gaps: no scooter riding, eating is only
drinking.** Open check before any sale: Rocketbox's README speaks of research use while its LICENSE file is MIT; settle it
before selling a game that ships those clips. Public repo: never commit raw clips here. Inventory and fit numbers
(2026-11-30): vacation-game project files `research/anim-inventory-2026-11-30.md`.

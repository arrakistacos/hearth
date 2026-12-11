# Hearth AI v1 (archived 2026-12-11)

The AI tab as it was before the multi-AI workspace rebuild: Mission Control (the 16-bit control room with
walking operators and consoles), the Business Building, the Pictures / Video / Voice / Models tabs, the usage
"tanks", the local-ownership slider and the artifacts browser.

Nothing here is loaded by the app any more. It is kept for reference and so the old version can be restored.

| Here | Was |
|---|---|
| `js/*.js` | `js/assistant.js`, `mission*.js`, `ai-screen.js`, `usage-meter.js`, `ownership-slider.js`, `dialogues.js`, `artifacts.js` |
| `css/ai.css` | the AI rules cut out of `css/app.css` |
| `assets-mission/` | `assets/mission/` (sprite sheets; `raw/` and `world-state.json` stay out of git, as before) |
| `tools/mission-sprites.ps1` | `tools/` |

The gateway side of v1 (gateway.mjs and friends on the home PC) is snapshotted outside this public repo, in
`C:\HearthAI\archive\ai-v1-2026-12-11\`. The old gateway routes still run there for the scheduled tasks.

**Restoring v1:** the git tag `ai-v1-final` is the last commit with v1 in place (`git checkout ai-v1-final -- js css assets index.html tools`).

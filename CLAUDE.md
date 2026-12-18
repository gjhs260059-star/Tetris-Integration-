# CLAUDE.md — NEON TETRIS v6.1.1 AI Guardrails

Follow `GEMINI.md` and `AGENTS.md` in the repository root strictly before editing any file:

- **Zero-build Vanilla JS PWA**: Do NOT introduce bundlers/frameworks or rename/move existing root files (`*_v5.*.js`, `tetris_mobile_v5.8.html`, `style_v5.8.css`, `sw.js`).
- **Frozen legacy Python archive**: Do NOT edit `tetris.py`, `tetris_net.py`, `puyo.py`, `patchnotes.py`, `launcher.py`, `version.json`, or `patchnotes_v5.10.js`. Add Web/PWA patch notes in `ui_pages_v5.8.js` (`WEB_PATCH_NOTES`).
- **Pure domain boundary**: Zero DOM/storage/network references in `core_v5.8.js`, `ai_tetris_v5.11.js`, `runner_v5.11.js`, `multi_rules_v5.11.js`, `ui_layout_v5.11.js`, `swap_core_v5.12.js`, `fusion_core_v5.12.js`.
- **PWA cache sync**: Every `<script>` in `tetris_mobile_v5.8.html` must exist in `sw.js` `PRECACHE_URLS`; bump `sw.js` `CACHE_NAME` when deploying changes.
- **Required tests**: `node --test tests/*.test.js`, `node test_core_v5.8.js`, `node test_net_v5.8.js` must all pass.
- **Versioning**: Follow `GEMINI.md` section 4 (`MAJOR.MINOR.PATCH`, sync `style_v5.8.css?v=<ver>`, `sw.js` `CACHE_NAME`, `WEB_PATCH_NOTES`, and version tests).

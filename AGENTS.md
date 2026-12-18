# AGENTS.md — NEON TETRIS v6.1.0 AI Guardrails

Read `GEMINI.md` in the repository root before making any changes. All AI coding agents (Codex, Cursor, Copilot, Claude, Gemini, etc.) MUST follow these hard rules:

1. **Do NOT rename, delete, or reorganize existing root files** (no `src/` migration, no bundler/Vite/Webpack/React introduction). This is a zero-build Vanilla JS Web/PWA deployed directly on GitHub Pages.
2. **Do NOT modify frozen legacy Python files**: `tetris.py`, `tetris_net.py`, `puyo.py`, `patchnotes.py`, `launcher.py`, `version.json`, `pc.html` (SHA-256 verified).
3. **Do NOT edit `patchnotes_v5.10.js` directly**: add Web/PWA release notes to `WEB_PATCH_NOTES` in `ui_pages_v5.8.js`.
4. **Respect Clean Architecture boundaries**: keep `core_v5.8.js`, `ai_tetris_v5.11.js`, `runner_v5.11.js`, `multi_rules_v5.11.js`, `ui_layout_v5.11.js`, `swap_core_v5.12.js`, and `fusion_core_v5.12.js` 100% free of DOM (`document.`, `window.`, `localStorage`) and network (`fetch`, `WebSocket`, `MQTT`) calls.
5. **Keep `tetris_mobile_v5.8.html` and `sw.js` in sync**: any new script added to `tetris_mobile_v5.8.html` MUST also be added to `PRECACHE_URLS` in `sw.js`, and `CACHE_NAME` in `sw.js` must be bumped on release.
6. **Run verification before finishing**:
   - `for f in *.js tests/*.js; do node --check "$f" || exit 1; done`
   - `node --test tests/*.test.js`
   - `node test_core_v5.8.js`
   - `node test_net_v5.8.js`

7. **Follow the versioning checklist in `GEMINI.md` section 4** (`MAJOR.MINOR.PATCH`, `verOk` compatibility, `style_v5.8.css?v=<ver>`, `sw.js` `CACHE_NAME`, and `WEB_PATCH_NOTES`).

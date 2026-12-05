# NEON TETRIS v5.10.0 (PC + 모바일 통합)

- **PC (Python/Tkinter):** `tetris.py`, `tetris_net.py`, `puyo.py`, `launcher.py`, `version.json`
  - 실행: `python launcher.py` (또는 `python tetris.py`)
- **모바일 웹 (HTML/JS, PWA):** `index.html` → `tetris_mobile_v5.8.html` 외 `*.js`, `*.css`, `manifest.json`, `sw.js`
  - GitHub Pages: Settings → Pages → `main` / `(root)`
- PC v5.10.0 ↔ 모바일 v5.10.0 온라인 크로스플레이 (같은 MQTT 프로토콜, 방 코드)
- `test_*.js`: 모바일 로직 테스트 (`node test_core_v5.8.js`, `node test_net_v5.8.js`)

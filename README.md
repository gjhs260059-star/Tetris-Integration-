# NEON TETRIS v5.10.3 (PC + 모바일 통합)

- **PC (Python/Tkinter):** `tetris.py`, `tetris_net.py`, `puyo.py`, `launcher.py`, `version.json`
  - 실행: `python launcher.py` (또는 `python tetris.py`)
- **모바일 웹 (HTML/JS, PWA):** `index.html` → `tetris_mobile_v5.8.html` 외 `*.js`, `*.css`, `manifest.json`, `sw.js`
  - GitHub Pages: Settings → Pages → `main` / `(root)`
- PC v5.10.3 ↔ 모바일 v5.10.3 온라인 크로스플레이 (같은 MQTT 프로토콜, 방 코드)
- `test_*.js`: 모바일 로직 테스트 (`node test_core_v5.8.js`, `node test_net_v5.8.js`)

## 기기별 자동 전환 (index.html)

- 접속 주소 하나로 기기를 판별해요. 모바일/태블릿 → `tetris_mobile_v5.8.html`, PC → `pc.html` (PC 안내 및 런처 다운로드 페이지)
- 강제 선택: `?m=1` (모바일 화면), `?pc=1` (PC 안내 화면), `?auto=1` (자동 판별로 되돌리기)
- 선택은 브라우저 localStorage(`nt_view`)에 기억돼요. 다른 기기에서는 적용되지 않아요.
- `?join=CODE` 같은 쿼리는 이동한 페이지에 그대로 전달돼요.

## PC 런처 설정 (launcher_config.json)

- `base_url`: 업데이트 파일을 받을 주소 (raw.githubusercontent.com/<계정>/<저장소>/main)
- `game_file`: 실행할 게임 파일 (기본 `tetris.py`)
- 파일이 없으면 런처가 기본값으로 만들어 줘요. 저장소 주소를 바꾸면 이 파일의 `base_url` 을 고치면 돼요.

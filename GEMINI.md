# NEON TETRIS v6.1.1 — AI Collaboration, Clean Architecture & PWA Rules

> **단일 코드베이스 원칙**: PC Python 런처(`tetris.py`, `tetris_net.py`, `puyo.py`, `patchnotes.py`, `launcher.py`, `version.json`, `pc.html`)는 **레거시 아카이브로 동결**합니다. 모든 신규 기능·버그 수정·배포는 **Web/PWA (`index.html` → `tetris_mobile_v5.8.html` + `sw.js`)** 기준으로만 진행합니다.

## 0. 구조 변경 금지 규칙 (AI 필수 준수)
1. **기존 파일명·폴더 구조 임의 변경/삭제 금지**: GitHub Pages 정적 호스팅 및 `sw.js` 캐시 호환을 위해 기존 `*_v5.x.js`, `*_v5.11.js`, `*_v5.12.js`, `tetris_mobile_v5.8.html`, `style_v5.8.css` 파일명을 임의로 리네임하거나 `src/` 등으로 옮기지 마세요.
2. **빌드 도구·번들러·프레임워크 도입 금지**: 순수 Vanilla JS(IIFE + `NT` 네임스페이스)와 정적 HTML/CSS로 GitHub Pages에서 빌드 없이 바로 실행되는 구조를 유지합니다 (`package.json` 빌드 파이프라인, React/Vite/Webpack 등 도입 금지).
3. **레거시 Python 파일 수정 금지**: `tetris.py`, `tetris_net.py`, `puyo.py`, `patchnotes.py`, `version.json`은 SHA-256 무결성 검증 대상이므로 수정하지 마세요.
4. **웹 패치노트 규칙**: `patchnotes_v5.10.js`는 `patchnotes.py`와 일치해야 하므로 직접 수정하지 말고, 웹 전용 패치노트는 `ui_pages_v5.8.js`의 `WEB_PATCH_NOTES` 배열 최상단에 추가하세요.

## 1. 계층 구조 (안쪽 계층 오염 금지)

| 계층 | 파일 | 규칙 |
|---|---|---|
| **Domain (순수 로직)** | `core_v5.8.js`, `ai_tetris_v5.11.js`, `puyo_core_v5.9.js`, `multi_rules_v5.11.js`, `swap_core_v5.12.js`, `fusion_core_v5.12.js` | `document`, `window`, `localStorage`, `sessionStorage`, `fetch`, `WebSocket`, `MQTT` 참조 금지. 필요한 상태는 인자로 주입 |
| **Use Cases** | `runner_v5.11.js`, `net_v5.8.js` | 게임 흐름·방 상태 머신·재접속 유예·방장 이관 담당. DOM 직접 조작 금지 |
| **Adapters** | `mqtt_client_v5.11.js`, `ui_layout_v5.11.js`, `stores_v5.4.js`, `replay_v5.4.js` | MQTT 3.1.1 코덱, 레이아웃/배경 기하학, 알림/SW/최고기록(`NT.MixRecords`) 순수 어댑터 |
| **UI / Drivers** | `ui_renderer_v5.11.js`, `spectate_stage_v5.11.js`, `ui_v5.8.js`, `ui_pages_v5.8.js`, `puyo_ui_v5.9.js`, `swap_ui_v5.12.js`, `fusion_ui_v5.12.js`, `multi_v5.8.js`, `sw.js` | 캔버스 렌더링, DOM 이벤트, PWA 캐시 관리 |

## 2. 필수 동기화 체크리스트
- **새 JS 모듈 추가 시**:
  1. `tetris_mobile_v5.8.html`의 `<script>` 로드 순서에 의존성 순서대로 추가 (`core` → `ai`/`runner` → `ui_layout` → `ui_renderer` → `ui` → `puyo`/`swap`/`fusion` → `mqtt_client` → `net` → `multi_rules` → `spectate_stage` → `multi`).
  2. `sw.js`의 `PRECACHE_URLS`에 `./<파일명>`을 추가하고 `CACHE_NAME`을 갱신.
- **JS·CSS·HTML·manifest 수정 시**:
  - `manifest.json`의 `"orientation": "any"` 유지.
  - 배포 전 `sw.js`의 `CACHE_NAME`을 반드시 갱신해 기존 PWA 캐시가 무효화되도록 보장.
- **오버레이 페이지 규칙**:
  - `.page` 기반 전체 화면 모드(뿌요·스왑·퓨전 등)는 `root.classList.add("show")`와 `doc.body.classList.add("puyo-open")`을 사용합니다 (`"on"` 아님).

## 3. TDD 및 검증 게이트
모든 코드 수정 후 아래 명령이 전량 통과해야 합니다:
```bash
for f in *.js tests/*.js; do node --check "$f" || exit 1; done
node --test tests/*.test.js
node test_core_v5.8.js
node test_net_v5.8.js
node test_crossplay.js
```
실제 브라우저 렌더링, 터치 조작감, Web Audio, OS 알림, 실브로커(`broker.hivemq.com`) 네트워크는 자동화 통과와 분리해 **검증 불가(실행 테스트 필요)**로 표기합니다.

## 4. 버전업 체크리스트 (`MAJOR.MINOR.PATCH`)
- **기준**:
  - `PATCH (.x)`: 버그 수정·미세 조정·UI 보강 (`verOk`는 `MAJOR.MINOR` 일치 기준이므로 멀티 호환 유지).
  - `MINOR (x.N.0)`: 새 모드·큰 기능 추가 (멀티 `verOk` 기준 변경 → 구버전 매칭 분리).
  - `MAJOR (N.0.0)`: 아키텍처·플랫폼 전환급 대개편.
- **버전 상향 시 필수 동기화**:
  1. 코드 버전 상수: `core_v5.8.js`(`NT.VERSION`, `NT.CORE_VERSION`), `puyo_core_v5.9.js`, `mqtt_client_v5.11.js`(`VERSION`), `ui_v5.8.js`
  2. 화면·매니페스트: `tetris_mobile_v5.8.html`(`<title>`, `menuSub`, `#ver`, `style_v5.8.css?v=<버전>`), `index.html`, `manifest.json`
  3. 캐시 무효화: `sw.js` `CACHE_NAME`을 `neontetris-mobile-v<버전>`으로 갱신 (CSS 쿼리 파라미터도 함께 변경)
  4. 패치노트: `ui_pages_v5.8.js`의 `WEB_PATCH_NOTES` 최상단에 추가 (`patchnotes_v5.10.js`는 동결 유지)
  5. 문서·테스트: `README.md`, `GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, `test_core_v5.8.js`, `test_net_v5.8.js`, `test_crossplay.js`, `tests/test_phase3_mqtt_split.test.js`

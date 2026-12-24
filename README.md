# NEON TETRIS v6.1.3 (Web/PWA 통합)

PC·태블릿·모바일을 하나의 **Web/PWA 코드베이스**로 통합한 NEON TETRIS입니다.  
기존 PC Python 버전(`tetris.py`, `tetris_net.py`, `puyo.py`, `launcher.py`, `version.json`)은 **레거시 아카이브로 동결**되었으며, 모든 신규 기능과 유지보수는 Web/PWA 쪽에서만 진행합니다.

## 접속 및 배포 (GitHub Pages)

- **엔트리 포인트**: `index.html` → 모든 기기(PC·태블릿·모바일)에서 기본적으로 `tetris_mobile_v5.8.html`로 이동합니다.
- **쿼리 옵션**:
  - `?join=CODE`: 방 코드가 대상 페이지로 그대로 전달됩니다.
  - `?pc=1`: 동결된 레거시 PC 안내 페이지(`pc.html`)로 이동합니다.
  - `?m=1` / `?auto=1`: 뷰 선택 강제/초기화 (`localStorage.nt_view`).
- **배포**: GitHub Pages → Settings → Pages → `main` / `(root)`.
- **PWA / 캐시**: `manifest.json`은 `"orientation": "any"`로 태블릿 가로·세로 회전을 허용합니다. JS·CSS·HTML 수정 시 `sw.js`의 `CACHE_NAME`을 반드시 올려야 합니다 (현재 `neontetris-mobile-v6.1.3`).

## 주요 기능

- **통합 UI & PC 편의 기능**: 마우스/키보드 환경(`pointer: fine`)에서 하단 터치바 자동 숨김, 설정에서 `자동(PC 숨김)` / `항상 켜기` / `항상 끄기` 선택 가능.
- **매치 시작 알림**: 탭 비활성 시 제목 깜빡임(`NT.TitleFlash`) 및 설정에서 켜는 OS 웹 알림(`NT.MatchNotify`).
- **새 버전 업데이트 토스트**: `sw.js` 갱신 감지 시 하단 `#swUpdateBar` 알림 표시 및 원클릭 새로고침.
- **스왑 모드 (테트리스↔뿌요)**: 25초마다 보드 자동 교체 + 3·2·1 카운트다운 + 스왑 콤보 보너스 (`swap_core_v5.12.js`, `swap_ui_v5.12.js`).
- **퓨전 모드 (테트리스+뿌요)**: 단일 10×20 보드에서 테트리미노·뿌요 혼합 낙하, 테트리미노가 뿌요를 밟고 위로 튕겨 올리는 물리 및 동시 액티브 체인 (`fusion_core_v5.12.js`, `fusion_ui_v5.12.js`).
- **AI 대전 시리즈전 (FT1~FT3)**: AI 대전에서 선승제 매치 포맷 선택, 세트 종료 후 3초 자동 다음 세트 전환.
- **온라인 멀티플레이**: MQTT over WSS 기반 P2P 방 코드 매치, 관전 스테이지, 핸디캡, 시리즈전.

## 클린 아키텍처 모듈 구조

| 계층 | 파일 | 역할 |
| :--- | :--- | :--- |
| Domain (순수 로직) | `core_v5.8.js` | 테트리스/뿌요 도메인 규칙·상태 |
| Domain (순수 로직) | `multi_rules_v5.11.js` | 멀티·관전·핸디캡·시리즈전(AI 포함) 순수 규칙 |
| Domain / Engine | `ai_tetris_v5.11.js`, `runner_v5.11.js` | AI 탐색 엔진 및 게임 루프 러너 |
| Adapter | `mqtt_client_v5.11.js` | MQTT/WSS 통신 어댑터 |
| Adapter | `ui_layout_v5.11.js` | 레이아웃 계산·배경·알림·SW 토스트 순수 로직 |
| Use Case | `net_v5.8.js` | 네트워크 매니저 (방/동기화/호스트 이관) |
| UI / Canvas | `spectate_stage_v5.11.js`, `ui_renderer_v5.11.js` | 관전 스테이지 및 보드 캔버스 렌더러 |
| UI / Driver | `multi_v5.8.js`, `ui_v5.8.js`, `ui_pages_v5.8.js` | 화면 전환·설정·입력 바인딩·이벤트 연결 |

## 테스트 실행

```bash
node --test tests/*.test.js   # 단위/통합 테스트 (44개)
node test_core_v5.8.js        # 코어/AI 회귀 테스트 (34개)
node test_net_v5.8.js         # 네트워크 로직 테스트 (8개)
node test_crossplay.js        # PC↔모바일 프로토콜 호환 테스트 (2개)
```

## 레거시 Python 아카이브 (동결)

- 대상 파일: `tetris.py`, `tetris_net.py`, `puyo.py`, `patchnotes.py`, `launcher.py`, `version.json`, `pc.html`
- `version.json` 기준 SHA-256 무결성이 유지되고 있으며, 기존 PC 클라이언트가 필요할 경우 `python launcher.py` 또는 `python tetris.py`로 실행할 수 있습니다.
- `launcher_config.json`의 `base_url`은 업데이트 원본 주소(`raw.githubusercontent.com/<계정>/<저장소>/main`)를 가리킵니다.

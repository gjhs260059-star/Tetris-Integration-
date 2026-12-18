# NEON TETRIS v5.11.0 Web/PWA 일원화 및 클린 아키텍처 리팩터링 계획서

> **기준선**: `gjhs260059-star/Tetris-Integration-` `main` (`647f308` + 태블릿 PWA 가로 모드 수정 반영)  
> **핵심 전략**: **PC Python 런처 동결(Legacy) → Web/PWA 단일 코드베이스 일원화 + 클린 아키텍처 5단계 리팩터링**  
> **개발 원칙**: Strangler Fig 점진 분리 · 모든 단계 TDD(Red → Green → Refactor) · `window.NT` 전역 계약 및 `neontetris_online_v2` 프로토콜 100% 유지

---

## 1. 전략 전환: PC Python 동결 및 Web/PWA 일원화

### 왜 일원화하는가
- **기능 패리티 확보**: Web/PWA 버전에 이미 치즈 18L, 2분 울트라, 뿌요뿌요, 챔피언 AI(오프너 북·PC 솔버), TETR.IO 관전 스테이지, 시리즈전(FT1~FT3)·핸디캡·룰렛, 리플레이, 커스텀 테마·배경, Web Audio, 풀 키보드 조작·키 리매핑이 모두 구현되어 있습니다.
- **이중 유지보수 제거**: 전체 3.3만 줄 중 약 절반(1.56만 줄)인 `tetris.py`(10,920줄)·`tetris_net.py`(2,716줄)·`puyo.py`(1,775줄)·`launcher.py`를 더 이상 중복 수정하지 않습니다.
- **배포 단순화**: GitHub Pages 업로드 + `sw.js` 자동 업데이트로 PC(Chrome/Edge "앱으로 설치"), 태블릿, 모바일 모두 런처 없이 최신 버전을 유지합니다.

### Python 레거시 처리 및 기능 대체 방안
| 항목 | 처리 방향 |
|---|---|
| `tetris.py`, `tetris_net.py`, `puyo.py`, `launcher.py`, `version.json` | **동결(수정 중단)**. `neontetris_online_v2` 프로토콜 호환은 유지하므로 기존 PC 사용자와 크로스플레이 가능 |
| 로컬 LAN TCP 대전 | 웹 브라우저 제약상 종료, 공용 WSS 브로커(`broker.hivemq.com`) 온라인 대전으로 일원화 |
| Windows 작업표시줄 깜빡임 | 브라우저 탭 제목 깜빡임 + 선택적 Web Notification API로 대체 |
| PC 화면 UX | Phase 5에서 데스크톱 터치 컨트롤 자동 숨김 + 와이드 레이아웃 + `index.html` 직행으로 완성 |

---

## 2. 목표 계층 구조 (Clean Architecture)

```text
[Domain]      순수 게임 규칙, SRS/7-bag, 공격·핸디캡 계산, TetrisAI, 시리즈전·룰렛 규칙
              (window / document / localStorage / WebSocket 참조 금지)
     ▲
[Use Cases]   GameRunner(타이머·입력 흐름), NetworkManager(방 상태 머신·재접속 유예·방장 이관)
     ▲
[Adapters]    MiniMqtt(MQTT 3.1.1 바이너리 코덱·검증 유틸), Stores(localStorage),
              순수 레이아웃 기하학·배경 계산·키 매핑
     ▲
[UI/Drivers]  DOM/Canvas 렌더러, TETR.IO 관전 캔버스, 터치/키보드 이벤트, sw.js
```

### 공통 불변 규칙 (모든 Phase 적용)
1. **안쪽 계층 오염 금지**: Domain 모듈은 DOM·브라우저·네트워크에 의존하지 않으며 상태를 인자로 주입받습니다.
2. **기존 API 및 프로토콜 유지**: `window.NT.*` 심볼과 `neontetris_online_v2` 메시지 포맷을 깨지 않습니다.
3. **HTML·SW 동기화**: 새 JS 파일을 분리할 때마다 `tetris_mobile_v5.8.html` `<script>` 로드 순서와 `sw.js` `PRECACHE_URLS`·`CACHE_NAME`을 함께 갱신합니다.
4. **단계별 통과 게이트**: 매 Phase 종료 시 `node --check`, `node --test`, `test_core_v5.8.js`(34건), `test_net_v5.8.js`(8건), `test_crossplay.js`(2시나리오) 전량 통과 확인.

---

## 3. 단계별 실행 계획 (Phase 1 ~ Phase 5)

### Phase 1: `core_v5.8.js` (2,196줄) 3분할 — Domain / AI / Runner
- **목표**: DOM 의존성 0인 핵심 엔진부터 분리해 클린 아키텍처 기준 패턴 확립.
- **분리 파일**:
  - `core_v5.8.js` (~820줄, Domain): `GameCore`, SRS, 7-bag, `sanitizeRules`, `sanitizeLimits`, `convertAttack`, `applyHandicapAttack`, `parseBoard`
  - `ai_tetris_v5.11.js` (~820줄, Domain): `TetrisAI` + `pro*`(비트보드·빔 탐색·PC 솔버·오프너 북)
  - `runner_v5.11.js` (~550줄, Use Case): `GameClock`, `GameRunner`, `outcomeSound`, `fmtTime`
- **로드 순서**: `core_v5.8.js` → `ai_tetris_v5.11.js` → `runner_v5.11.js`
- **TDD 테스트**: `tests/test_phase1_core_split.test.js` (각 모듈 단독 로드·DOM 0 확인 + 기존 34건 무회귀)

### Phase 2: `multi_v5.8.js` (2,557줄) 3분할 — 규칙 / 관전 스테이지 / 로비 UI
- **목표**: 가장 큰 결합 파일에서 순수 멀티플레이 규칙과 관전 캔버스를 떼어내 유지보수성 극대화.
- **분리 파일**:
  - `multi_rules_v5.11.js` (Domain/Use Case, DOM 0): 시리즈전(FT1~FT3) 점수·우승 판정, 랜덤 룰렛, 핸디캡 순환, 타깃 선정(`resolveTarget`), 관전 AUTO-CAM(`specPickBest`, `gridOrder`, `effectiveSpecView`, `calcGhostY`, `boardInDanger`)
  - `spectate_stage_v5.11.js` (UI/Canvas): TETR.IO 5인 GRID/FOCUS 캔버스 렌더링, 공격 빔(`atk_seq`), 킬피드, 관전 사이드 채팅
  - `multi_v5.8.js` (UI/Orchestrator): 로비·대기실 DOM, 방장 패널, `NT.Net` 이벤트 바인딩
- **TDD 테스트**: `tests/test_phase2_multi_rules.test.js` (시리즈전·핸디캡·관전 선정·고스트 계산 DOM 없이 단독 검증)

### Phase 3: `net_v5.8.js` (1,660줄) 2분할 — MQTT 코덱 Adapter / 방 상태 머신
- **목표**: 저수준 바이너리 통신과 고수준 방 상태 머신 분리.
- **분리 파일**:
  - `mqtt_client_v5.11.js` (Adapter): UTF-8/SHA-256/`hashPw`/`verOk`/`cleanBoard`/JPEG 검증 유틸 + MQTT 3.1.1 패킷 인코더·디코더 + `MiniMqtt`
  - `net_v5.8.js` (Use Case): `NetworkManager`(방 생성/참가, 12초 재접속 유예, 방장 자동/수동 이관, O8/O11/O12 가드)
- **TDD 테스트**: `tests/test_phase3_mqtt_split.test.js` + `test_net_v5.8.js`(8건) + `test_crossplay.js`(2시나리오)

### Phase 4: `ui_v5.8.js` (1,806줄) 3분할 — 레이아웃·입력 / 렌더러 / DOM 드라이버
- **목표**: 레이아웃 수식과 캔버스 그리기를 DOM 이벤트 루프에서 분리해 PC·태블릿·모바일 대응 기반 완성.
- **분리 파일**:
  - `ui_layout_v5.11.js` (Adapter, 순수 계산): PC/태블릿/모바일 가로·세로 레이아웃 수식, `NT.BG` 배경 기하학, `keysym`/`actionOf` 키 매핑
  - `ui_renderer_v5.11.js` (UI/Canvas): `drawBoardCore`, `drawGauge`, `drawPreviews`, `paintSpec`, `drawGameOver`
  - `ui_v5.8.js` (UI/Driver): DOM 초기화, 설정 로드/저장, 터치·키보드 이벤트 바인딩, 게임 라이프사이클 연결
- **TDD 테스트**: `tests/test_phase4_ui_layout.test.js` (PC/태블릿/모바일 레이아웃·터치바 숨김 계산·배경 수식 단독 검증)

### Phase 5: Web/PWA PC 통합 완성 (런처 대체 마무리)
- **목표**: PC에서도 런처 없이 웹/PWA 하나로 바로 플레이할 수 있는 완성도 확보.
- **작업 내용**:
  1. **PC 데스크톱 자동 감지 & 터치 컨트롤 숨김**: `(pointer: fine)` 또는 키보드 입력 감지 시 하단 터치 컨트롤(`#ctl`)을 숨겨 보드 공간을 최대화(설정에서 `터치 버튼: 자동 / 항상 켜기 / 항상 끄기` 선택 가능).
  2. **진입점 일원화 (`index.html`)**: PC·태블릿·모바일 모두 단일 웹앱으로 바로 진입(`pc.html`은 구버전 Python 런처 아카이브 안내용으로만 유지).
  3. **PC 편의 기능 보강**: 매치 시작 시 브라우저 탭 제목 깜빡임 알림, F1(패치노트)·F2(가이드) 키보드 단축키 연결, 데스크톱 PWA 설치 버튼 노출.
  4. **아키텍처 유지 문서 (`GEMINI.md`)**: 부루마블과 동일하게 계층 의존 규칙·스크립트 로드 순서·SW 동기화 체크리스트 문서화.
- **TDD 테스트**: `tests/test_phase5_pwa_desktop.test.js` (PC/태블릿/모바일 진입 라우팅, 터치바 자동 숨김 모드, 단축키 매핑, `sw.js` 전체 모듈 프리캐시 정합성)

---

## 4. 검증 및 배포 계획
- **단계별 검증**: 매 Phase마다 TDD Red → Green → Refactor 실행 및 전체 회귀 테스트 통과 확인.
- **최종 검증**: Phase 5 완료 후(또는 원하시는 마일스톤마다) **v2.3 2단계 강제 검증** 수행.
- **정직한 범위 구분**: Node.js `vm`·로컬 브로커 자동화 검증 통과 항목과 실제 PC/태블릿/모바일 브라우저 렌더링·터치감·Web Audio·실브로커(`broker.hivemq.com`) 네트워크(`검증 불가 — 실행 테스트 필요`)를 명확히 분리 보고.
- **배포 방식**: 부루마블과 동일하게 GitHub `main` 루트에 바로 덮어쓸 수 있는 **ZIP 패키지**로 제공 → GitHub Pages 자동 배포 + `sw.js` 자동 업데이트.

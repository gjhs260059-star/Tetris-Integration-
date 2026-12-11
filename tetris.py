# -*- coding: utf-8 -*-
"""
NEON CYBERPUNK TETRIS v5.11.0 (Tkinter)
----------------------------------
[v2 기능 그대로 유지]
  7-bag / NEXT 3개 / HOLD / 고스트 / 락 딜레이 / SRS 월킥 / 콤보 / B2B / 레벨 모드 ON·OFF
  DAS / 줄 삭제 애니메이션 / 효과음 / TOP 5 기록 / 배경화면 / 조작키 설정 / 전체화면(F11)

[v5 에서 추가된 기능]
  1) 스프린트 모드 (40줄)       2) 입력 기반 리플레이 (0.5x~4x, 진행 바)
  3) 상세 통계 + 누적 통계       4) 6종 테마 + 커스텀 테마 + 미리보기
  5) 콤보 / 테트리스 / 퍼펙트 클리어 연출 (설정에서 ON·OFF)
  6) T-스핀 / T-스핀 미니 정밀 판정 (표준 3코너 + SRS 5번째 킥 규칙)
  7) 업적 25종 (진행률 / 영구 저장)
  8) 배경 음악 + 효과음 확장 (볼륨 / ON·OFF, 외부 음악 파일 없어도 동작)
  9) 멀티플레이 (로컬 네트워크 대전, 최대 40명): 방 만들기/찾기, 준비, 공격·방해줄·상쇄, 탈락/우승
 11) [v5.3] 통신 코드를 tetris_net.py 로 분리 + 온라인 대전 TLS 암호화(8883)
 12) [v5.4] 창 크기·위치 기억 + 자유 크기 조절 (화면 밖이면 중앙 보정), 전체화면 해제 시 저장 크기로 복귀
 13) [v5.4] 관전 모드: 진행 중인 방에도 관전자로 입장(정원 제한 없음), 대기실에서 참가자↔관전자 전환,
           방장도 관전자 가능(방장 권한 유지), 격자 보기(G 키, 최대 12명/페이지, 클릭하면 크게),
           탈락하면 격자 보기로 자동 전환 + 순위 표시
 10) [v5.2 추가] 대전 중 상대 화면 보기 (오른쪽 관전 패널, V 키 / 버튼으로 상대 바꾸기, 탈락 후에도 관전)
 14) [v5.5 안정화] 연결 정리 통일(대기실 Esc/결과 메뉴), NET_OK 폴백, 키 충돌(Shift/Tab) 방지,
           방해줄 게임오버 상태 보정, 최근 플레이 멀티 표기, 오디오 스레드 락, 리플레이 메타 캐시·렌더 최적화
 15) [v5.5 P2P] 온라인 방 MQTT 중계 없는 직접 통신, 방장 자동/수동 승계(대기실 넘기기 + 대전 중 이탈 시 판 종료 후 승계),
           로컬/온라인 공통 12초 자동 재접속 복귀
 16) [v5.6.0] 뿌요뿌요 싱글 모드(puyo.py): 원작 클래식 6x12(+유령줄) 4색·원작 점수·퀵턴·치기리·네온 테마 연동

[저장 파일 - 모두 이 파이썬 파일과 같은 폴더]
  highscore.json / settings.json      : 기존 파일 그대로 (새 항목만 추가, 옛 파일도 읽힘)
  statistics.json / achievements.json / sprint_records.json : 신규
  replays/                           : 리플레이 (gzip, 최대 30개 자동 정리)
  music/menu.wav|mp3, music/game.wav|mp3 : (선택) 직접 넣은 배경 음악. 없으면 내장 음악 사용
"""

import os
import sys
import io
import re
import json
import gzip
import math
import time
import wave
import array
import queue
import socket
import random
import datetime
import io
import base64
import threading
import subprocess
import importlib
import tempfile
from functools import lru_cache
import tkinter as tk
from tkinter import filedialog, messagebox, colorchooser

# ==========================================================
# 1. 선택 라이브러리 (Pillow / winsound / winmm) - 없으면 해당 기능만 꺼짐
# ==========================================================
PIL_OK = False
try:
    from PIL import Image, ImageTk, ImageOps
    PIL_OK = True
except ImportError:
    try:
        print("[알림] Pillow가 없어 자동 설치를 시도합니다...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "Pillow"])
        importlib.invalidate_caches()
        from PIL import Image, ImageTk, ImageOps
        PIL_OK = True
    except Exception as e:
        print(f"[경고] Pillow 설치 실패: {e}")

VERSION = "5.11.0"                # 버전 표기 (시멘틱 버저닝, 멀티플레이는 MAJOR.MINOR 가 같으면 접속 가능)


class _NullNetworkManager:
    """tetris_net.py 를 불러오지 못했을 때 싱글 모드가 정상 실행되도록 대체하는 더미 객체"""

    def __init__(self):
        self.events = queue.Queue()
        self.nickname = f"Player_{random.randint(100, 999)}"
        self.connected = False
        self.is_host = False
        self.is_ready = False
        self.in_game = False
        self.online = False
        self.room_name = ""
        self.code = ""
        self.players = []
        self.want_spec = False

    def flush(self):
        pass

    def leave(self):
        self.connected = False
        self.in_game = False

    def transfer_host(self, target_nick):
        return False, "통신 모듈이 없어요"

    def set_share_bg(self, b64):
        pass

    def request_bg(self, target_nick):
        pass


# 통신 코드는 tetris_net.py 에 따로 있어요 (같은 폴더에 있어야 함)
try:
    import tetris_net as netmod
    from tetris_net import NetworkManager, MAX_PLAYERS
    netmod.VERSION = VERSION        # 접속 버전 검사용 (게임 VERSION 과 단일 값으로 동기화)
    NET_OK = True
except ImportError as _e:
    print(f"[경고] tetris_net.py 를 불러올 수 없어요 (멀티플레이 사용 불가): {_e}")
    NET_OK = False
    MAX_PLAYERS = 40
    NetworkManager = _NullNetworkManager

# 뿌요뿌요 싱글 모듈은 puyo.py 에 따로 있어요 (없어도 테트리스 정상 실행)
try:
    import puyo as puyomod
    from puyo import PuyoView, PuyoVersusView, PuyoAI, PUYO_AI_LEVELS, PuyoCore, draw_puyo, PUYO_W, PUYO_VISIBLE_H, PUYO_TOTAL_H, DEAD_ROW as PUYO_DEAD_ROW, OJAMA_COLOR as PUYO_OJAMA
    puyomod.VERSION = VERSION
    PUYO_OK = True
except ImportError as _e:
    print(f"[경고] puyo.py 를 불러올 수 없어요 (뿌요뿌요 사용 불가): {_e}")
    PUYO_OK = False
    PuyoView = None
    PuyoVersusView = None
    draw_puyo = None
    PuyoAI = None
    PUYO_AI_LEVELS = {}
    PuyoCore = None
    PUYO_W, PUYO_VISIBLE_H, PUYO_TOTAL_H, PUYO_DEAD_ROW, PUYO_OJAMA = 6, 12, 13, 1, 5

# 패치 노트 데이터는 patchnotes.py 에 따로 있어요 (없거나 잘못돼도 게임은 정상 실행)
try:
    from patchnotes import PATCH_NOTES
    if not isinstance(PATCH_NOTES, list):
        PATCH_NOTES = []
except Exception as _e:
    print(f"[알림] patchnotes.py 를 불러올 수 없어요 (패치 노트 화면 없이 실행): {_e}")
    PATCH_NOTES = []

if PIL_OK:
    RESAMPLE = getattr(Image, "Resampling", Image).LANCZOS

try:
    import winsound
    SOUND_OK = True
except ImportError:
    winsound = None
    SOUND_OK = False

WINMM = None
if sys.platform == "win32":
    try:
        import ctypes
        WINMM = ctypes.windll.winmm
    except Exception:
        WINMM = None

# ==========================================================
# 2. 설정값
# ==========================================================
WIDTH, HEIGHT = 10, 20
BASE_CELL = 30                 # 창 모드 블록 크기(px)
SPEED = 500                    # 클래식 모드 고정 속도(ms)
MIN_SPEED = 60                 # 레벨업 모드 최소 속도(ms)
SPEED_STEP = 45                # 레벨당 빨라지는 속도(ms)
LINES_PER_LEVEL = 10           # 레벨업에 필요한 줄 수

LOCK_DELAY = 500               # 바닥에 닿은 뒤 고정까지 대기(ms)
MAX_LOCK_RESETS = 15           # 락 딜레이 초기화 최대 횟수
DAS = 140                      # 좌우 키 길게 누를 때 반복 시작까지(ms)
ARR = 35                       # 좌우 반복 간격(ms)
SOFT_DELAY = 90                # 아래 키 반복 시작까지(ms)
SOFT_ARR = 40                  # 아래 키 반복 간격(ms)
CLEAR_FRAMES = 6               # 줄 삭제 깜빡임 횟수
CLEAR_FRAME_MS = 55            # 깜빡임 간격(ms)
CLEAR_TOTAL_MS = CLEAR_FRAMES * CLEAR_FRAME_MS
NEXT_COUNT = 3                 # NEXT 미리보기 개수
MAX_RECORDS = 5                # TOP 5 기록 개수
SPEC_EXTRA = 60                # 대전(VERSUS) 화면에서 오른쪽 패널이 차지하는 여백(px)
GRID_PAGE = 12                 # 격자 보기 한 페이지에 보이는 사람 수
MAX_CELL = 64                  # 창을 크게 늘렸을 때 블록 최대 크기(px)

SPRINT_LINES = 40              # 스프린트 목표 줄 수
SPRINT_SPEED = SPEED           # 스프린트 낙하 속도(레벨과 무관, 고정)
CHEESE_LINES = 18              # 치즈 레이스 목표 방해줄 수 (초기 10줄 + 리필 8줄)
CHEESE_INIT = 10               # 치즈 레이스 초기 배치 방해줄
ULTRA_MS = 120000              # 2분 울트라 제한 시간 (ms)
MAX_REPLAYS = 30               # 리플레이 보관 개수 (넘으면 오래된 것부터 삭제)
MAX_REPLAY_EVENTS = 150000     # 리플레이 1개당 이벤트 상한 (용량 보호)
MAX_HISTORY = 100              # 통계 최근 기록 보관 개수
SPRINT_BEST_KEEP = 10
SPRINT_RECENT_KEEP = 20

if getattr(sys, "frozen", False):      # exe로 묶였을 때: 기록/설정을 exe 옆 폴더에 저장
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
HIGHSCORE_FILE = os.path.join(BASE_DIR, "highscore.json")
SETTINGS_FILE = os.path.join(BASE_DIR, "settings.json")
STATS_FILE = os.path.join(BASE_DIR, "statistics.json")
ACH_FILE = os.path.join(BASE_DIR, "achievements.json")
SPRINT_FILE = os.path.join(BASE_DIR, "sprint_records.json")
REPLAY_DIR = os.path.join(BASE_DIR, "replays")
MUSIC_DIR = os.path.join(BASE_DIR, "music")
AUDIO_CACHE_DIR = os.path.join(BASE_DIR, "audio_cache")

FONT = "Malgun Gothic"

# SRS 표준 블록 모양 (I=4x4, O=2x2, 나머지=3x3) 순서: I J L O S T Z
SHAPES = [
    [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
    [[1, 1], [1, 1]],
    [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
]
PIECE_NAMES = ["I", "J", "L", "O", "S", "T", "Z"]


def trim(shape):
    """빈 행/열을 잘라낸 모양 (NEXT/HOLD 미니 캔버스용)"""
    rows = [r for r in shape if any(r)]
    cols = [c for c in range(len(shape[0])) if any(r[c] for r in shape)]
    return [[r[c] for c in cols] for r in rows]


TIGHT = [trim(s) for s in SHAPES]

# SRS 월킥 테이블: (현재 회전, 목표 회전) -> [(dx, dy)...]  (dy는 위쪽이 +)
JLSTZ_KICKS = {
    (0, 1): [(0, 0), (-1, 0), (-1, 1), (0, -2), (-1, -2)],
    (1, 0): [(0, 0), (1, 0), (1, -1), (0, 2), (1, 2)],
    (1, 2): [(0, 0), (1, 0), (1, -1), (0, 2), (1, 2)],
    (2, 1): [(0, 0), (-1, 0), (-1, 1), (0, -2), (-1, -2)],
    (2, 3): [(0, 0), (1, 0), (1, 1), (0, -2), (1, -2)],
    (3, 2): [(0, 0), (-1, 0), (-1, -1), (0, 2), (-1, 2)],
    (3, 0): [(0, 0), (-1, 0), (-1, -1), (0, 2), (-1, 2)],
    (0, 3): [(0, 0), (1, 0), (1, 1), (0, -2), (1, -2)],
}
I_KICKS = {
    (0, 1): [(0, 0), (-2, 0), (1, 0), (-2, -1), (1, 2)],
    (1, 0): [(0, 0), (2, 0), (-1, 0), (2, 1), (-1, -2)],
    (1, 2): [(0, 0), (-1, 0), (2, 0), (-1, 2), (2, -1)],
    (2, 1): [(0, 0), (1, 0), (-2, 0), (1, -2), (-2, 1)],
    (2, 3): [(0, 0), (2, 0), (-1, 0), (2, 1), (-1, -2)],
    (3, 2): [(0, 0), (-2, 0), (1, 0), (-2, -1), (1, 2)],
    (3, 0): [(0, 0), (1, 0), (-2, 0), (1, -2), (-2, 1)],
    (0, 3): [(0, 0), (-1, 0), (2, 0), (-1, 2), (2, -1)],
}

DEFAULT_KEYS = {
    "왼쪽 이동": "a",
    "오른쪽 이동": "d",
    "아래 이동": "s",
    "시계 회전": "w",
    "반시계 회전": "q",
    "즉시 낙하": "space",
    "홀드": "c",             # Shift 키도 항상 홀드로 동작
    "일시정지": "p"
}

# 감도 기본값 / 조절 범위 (ms) - 설정 > 감도 조절에서 변경
DEFAULT_SENS = {"das": DAS, "arr": ARR, "soft_delay": SOFT_DELAY, "soft_arr": SOFT_ARR}
SENS_RANGE = {"das": (40, 400), "arr": (5, 150), "soft_delay": (20, 300), "soft_arr": (5, 150)}

# 키를 꾹 눌렀을 때 반복되는 동작 -> (시작 지연, 반복 간격)  (감도 설정에 따라 제자리 갱신됨)
REPEAT = {
    "왼쪽 이동": (DAS, ARR),
    "오른쪽 이동": (DAS, ARR),
    "아래 이동": (SOFT_DELAY, SOFT_ARR),
}

# 효과음 (주파수Hz, 길이ms)  - 기존 효과음은 그대로, 아래쪽이 신규
SOUNDS = {
    "rotate": [(900, 25)],
    "lock": [(180, 55)],
    "hold": [(600, 40), (800, 40)],
    "clear": [(700, 60), (900, 60)],
    "tetris": [(600, 70), (800, 70), (1000, 70), (1300, 120)],
    "levelup": [(800, 80), (1000, 80), (1200, 130)],
    "gameover": [(400, 150), (300, 150), (200, 300)],
    # --- 신규 ---
    "tspin": [(1000, 60), (1250, 60), (1500, 110)],
    "pc": [(523, 90), (659, 90), (784, 90), (1047, 90), (1319, 90), (1568, 260)],
    "record": [(784, 90), (988, 90), (1175, 90), (1568, 140), (1319, 90), (1568, 300)],
    "achieve": [(1319, 70), (1568, 70), (2093, 160)],
    "attack": [(900, 40), (1200, 70)],
    "garbage": [(220, 70), (160, 110)],
}
# 겹쳐 재생될 때 중요한 소리가 짧은 소리에 끊기지 않도록 우선순위 사용
SOUND_PRIO = {
    "rotate": 1, "lock": 1, "hold": 1, "combo": 2, "clear": 3, "achieve": 3,
    "tspin": 4, "tetris": 4, "levelup": 4, "pc": 5, "record": 5, "gameover": 5,
    "attack": 2, "garbage": 3,
}

# 리플레이 이벤트 코드
EV_LEFT, EV_RIGHT, EV_SOFT, EV_CW, EV_CCW, EV_HARD, EV_HOLD, EV_GRAV, EV_LOCK = range(9)


# ==========================================================
# 3. 색상 / 시간 / JSON 도우미
# ==========================================================
@lru_cache(maxsize=8192)
def mix(c1, c2, t):
    """두 색을 섞기 (t=0 → c1, t=1 → c2) - 글로우 색 계산용"""
    a, b = c1.lstrip("#"), c2.lstrip("#")
    r = [int(int(a[i:i + 2], 16) * (1 - t) + int(b[i:i + 2], 16) * t)
         for i in (0, 2, 4)]
    return f"#{r[0]:02x}{r[1]:02x}{r[2]:02x}"


def lighten(color, amount=0.45):
    return mix(color, "#FFFFFF", amount)


def darken(color, amount=0.4):
    return mix(color, "#000000", amount)


def norm_color(c, default="#FFFFFF"):
    """'#rrggbb' 형식만 허용 (아니면 기본값)"""
    if isinstance(c, str) and len(c) == 7 and c[0] == "#":
        try:
            int(c[1:], 16)
            return c.upper()
        except ValueError:
            pass
    return default


def fmt_time(ms):
    """밀리초 → m:ss.cc"""
    if ms is None:
        return "--:--.--"
    cs = max(0, int(ms)) // 10
    return f"{cs // 6000}:{(cs % 6000) / 100:05.2f}"


def fmt_dur(ms):
    """밀리초 → 사람이 읽기 쉬운 길이 (1시간 2분 3초)"""
    s = max(0, int(ms)) // 1000
    h, m, s = s // 3600, (s % 3600) // 60, s % 60
    if h:
        return f"{h}시간 {m}분 {s}초"
    if m:
        return f"{m}분 {s}초"
    return f"{s}초"


def read_json(path, default=None):
    """JSON 읽기. 없으면 default, 손상됐으면 원본을 .corrupt 로 보존하고 default"""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default
    except Exception as e:
        print(f"[경고] {os.path.basename(path)} 를 읽을 수 없어 기본값을 사용합니다: {e}")
        try:
            os.replace(path, path + ".corrupt")
        except Exception:
            pass
        return default


def write_json(path, data):
    """임시 파일에 쓴 뒤 교체 (저장 도중 오류가 나도 기존 파일이 깨지지 않음)"""
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
        return True
    except Exception as e:
        print(f"[경고] {os.path.basename(path)} 저장 실패: {e}")
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass
        return False


# ==========================================================
# 4. 테마 (색상 + 블록 스타일)
# ==========================================================
# style: neon / arcade / minimal / crystal / metal / pastel
# glow: 바깥 글로우 세기(0~1), gloss: 광택 세기(0~1)
THEMES = {
    "네온 사이버펑크": {
        "style": "neon", "glow": 1.0, "gloss": 0.55,
        "C_BG": "#0F1016", "C_PANEL": "#14151F", "C_BTN": "#1C1E2E",
        "C_GRID": "#1E2030", "C_GRID_IMG": "#4A4F73", "C_TEXT": "#E6E6FF",
        "C_CYAN": "#00F5FF", "C_PINK": "#FF2E97",
        "COLORS": ["#00F5FF", "#4D7CFF", "#FF9100", "#FFEA00",
                   "#39FF14", "#BF5FFF", "#FF2E63"],
    },
    "클래식 아케이드": {
        "style": "arcade", "glow": 0.0, "gloss": 0.5,
        "C_BG": "#000000", "C_PANEL": "#101010", "C_BTN": "#222222",
        "C_GRID": "#2A2A2A", "C_GRID_IMG": "#666666", "C_TEXT": "#FFFFFF",
        "C_CYAN": "#FFD400", "C_PINK": "#FF3B30",
        "COLORS": ["#00E5FF", "#2F4BFF", "#FF9F0A", "#FFE600",
                   "#2EDB2E", "#B14AED", "#FF3030"],
    },
    "미니멀 다크": {
        "style": "minimal", "glow": 0.0, "gloss": 0.0,
        "C_BG": "#141414", "C_PANEL": "#1C1C1C", "C_BTN": "#272727",
        "C_GRID": "#202020", "C_GRID_IMG": "#555555", "C_TEXT": "#D0D0D0",
        "C_CYAN": "#8AA4B8", "C_PINK": "#B89A8A",
        "COLORS": ["#6FA8B5", "#6B7FA3", "#B58E6B", "#BDB07A",
                   "#7FA67F", "#9A80AD", "#B27273"],
    },
    "크리스털": {
        "style": "crystal", "glow": 0.45, "gloss": 0.9,
        "C_BG": "#0A1628", "C_PANEL": "#102340", "C_BTN": "#173258",
        "C_GRID": "#17294A", "C_GRID_IMG": "#4D6A99", "C_TEXT": "#E8F4FF",
        "C_CYAN": "#8EF3FF", "C_PINK": "#FF9ECF",
        "COLORS": ["#7DF9FF", "#6C8BFF", "#FFC46B", "#FFF59A",
                   "#8DFFB0", "#D6A6FF", "#FF8FA8"],
    },
    "메탈릭": {
        "style": "metal", "glow": 0.0, "gloss": 0.8,
        "C_BG": "#1F2229", "C_PANEL": "#2A2E38", "C_BTN": "#383D4A",
        "C_GRID": "#2F3440", "C_GRID_IMG": "#69708A", "C_TEXT": "#E6EAF0",
        "C_CYAN": "#B8C4D6", "C_PINK": "#E8A24A",
        "COLORS": ["#9FB4C7", "#6F8FB8", "#C98B4A", "#D9C27A",
                   "#7FA58C", "#9C86B5", "#B85C5C"],
    },
    "파스텔": {
        "style": "pastel", "glow": 0.0, "gloss": 0.6,
        "C_BG": "#FFF8F3", "C_PANEL": "#F3E6EC", "C_BTN": "#FBDDE8",
        "C_GRID": "#EADCD6", "C_GRID_IMG": "#B8A9B0", "C_TEXT": "#5B4B5E",
        "C_CYAN": "#2F9C86", "C_PINK": "#D6477F",
        "COLORS": ["#9ADCF5", "#A9B7F5", "#F7C6A3", "#FBE8A0",
                   "#B5EAC0", "#D4B5F0", "#F5A9B8"],
    },
}
THEME_ORDER = list(THEMES.keys())
CUSTOM_NAME = "커스텀"
DEFAULT_THEME = "네온 사이버펑크"
GARBAGE_COLOR = "#777777"


def default_custom_theme():
    return {"base": DEFAULT_THEME, "colors": list(THEMES[DEFAULT_THEME]["COLORS"])}


def sanitize_custom(data):
    """settings.json 의 custom_theme 검증 (잘못된 값은 기본값으로)"""
    base = default_custom_theme()
    if not isinstance(data, dict):
        return base
    if data.get("base") in THEMES:
        base["base"] = data["base"]
    cols = data.get("colors")
    if isinstance(cols, list) and len(cols) == 7:
        base["colors"] = [norm_color(c, d) for c, d in
                          zip(cols, THEMES[base["base"]]["COLORS"])]
    return base


def build_theme(name, custom):
    """테마 이름 → 실제 테마 dict (커스텀은 기본 테마 UI + 사용자 블록 색)"""
    if name == CUSTOM_NAME:
        c = sanitize_custom(custom)
        th = dict(THEMES[c["base"]])
        th["COLORS"] = list(c["colors"])
        return th
    return dict(THEMES.get(name, THEMES[DEFAULT_THEME]))


def cell_color(th, v):
    """보드 칸 값(1~7=블록 종류, 8=방해줄) → 테마 색"""
    if v == 8:
        return GARBAGE_COLOR
    return th["COLORS"][(v - 1) % 7]


# ==========================================================
# 5. 블록 그리기 (테마별 스타일)
# ==========================================================
def draw_cell(cv, x1, y1, x2, y2, color, th):
    """한 칸을 테마 스타일로 그린다 (네온 스타일은 v2 와 동일한 모양)"""
    style = th.get("style", "neon")
    c = x2 - x1
    bg = th["C_BG"]
    glow = th.get("glow", 0)
    gloss = th.get("gloss", 0.5)

    if glow > 0:     # 바깥 글로우 (네온 / 크리스털)
        cv.create_rectangle(x1 - 1, y1 - 1, x2 + 1, y2 + 1,
                            outline=mix(color, bg, 1 - 0.35 * glow), width=2)

    if style == "arcade":
        b = max(2, int(c * 0.14))
        cv.create_rectangle(x1, y1, x2, y2, fill=darken(color, 0.5), outline="#000000")
        cv.create_rectangle(x1 + 1, y1 + 1, x2 - 1, y1 + b,
                            fill=lighten(color, 0.55), outline="")
        cv.create_rectangle(x1 + 1, y1 + 1, x1 + b, y2 - 1,
                            fill=lighten(color, 0.35), outline="")
        cv.create_rectangle(x1 + 1, y2 - b, x2 - 1, y2 - 1,
                            fill=darken(color, 0.45), outline="")
        cv.create_rectangle(x2 - b, y1 + 1, x2 - 1, y2 - 1,
                            fill=darken(color, 0.3), outline="")
        cv.create_rectangle(x1 + b, y1 + b, x2 - b, y2 - b, fill=color, outline="")
    elif style == "minimal":
        cv.create_rectangle(x1 + 1, y1 + 1, x2 - 1, y2 - 1,
                            fill=color, outline=mix(color, bg, 0.35))
    elif style == "crystal":
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        cv.create_rectangle(x1, y1, x2, y2, fill=color, outline=lighten(color, 0.6))
        cv.create_polygon(x1, y1, x2, y1, cx, cy,
                          fill=lighten(color, 0.30 + 0.30 * gloss), outline="")
        cv.create_polygon(x1, y1, cx, cy, x1, y2,
                          fill=lighten(color, 0.12 + 0.18 * gloss), outline="")
        cv.create_polygon(x2, y1, x2, y2, cx, cy, fill=darken(color, 0.15), outline="")
        cv.create_polygon(x1, y2, x2, y2, cx, cy, fill=darken(color, 0.30), outline="")
        r = max(2, c * 0.12)
        cv.create_polygon(cx, cy - r * 1.6, cx + r, cy, cx, cy + r * 1.6, cx - r, cy,
                          fill=lighten(color, 0.8), outline="")
    elif style == "metal":
        h = y2 - y1
        cv.create_rectangle(x1, y1, x2, y2, fill=darken(color, 0.35),
                            outline=darken(color, 0.5))
        cv.create_rectangle(x1 + 1, y1 + 1, x2 - 1, y1 + h * 0.33,
                            fill=lighten(color, 0.1 + 0.4 * gloss), outline="")
        cv.create_rectangle(x1 + 1, y1 + h * 0.33, x2 - 1, y1 + h * 0.66,
                            fill=color, outline="")
        cv.create_rectangle(x1 + 1, y1 + h * 0.66, x2 - 1, y2 - 1,
                            fill=darken(color, 0.2), outline="")
        cv.create_line(x1 + 2, y1 + 2, x2 - 2, y1 + 2, fill=lighten(color, 0.85))
        cv.create_line(x1 + 2, y1 + 2, x1 + 2, y2 - 2, fill=lighten(color, 0.6))
    elif style == "pastel":
        r = max(3, c * 0.28)
        pts = [x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r, x2, y2 - r, x2, y2,
               x2 - r, y2, x1 + r, y2, x1, y2, x1, y2 - r, x1, y1 + r, x1, y1]
        cv.create_polygon(pts, smooth=True, fill=color, outline=darken(color, 0.12))
        cv.create_oval(x1 + c * 0.2, y1 + c * 0.15, x1 + c * 0.45, y1 + c * 0.35,
                       fill=lighten(color, 0.4 + 0.3 * gloss), outline="")
    else:   # neon (v2 기본 모양)
        inset = max(3, c // 8)
        cv.create_rectangle(x1, y1, x2, y2, fill=color, outline=lighten(color, 0.55))
        cv.create_rectangle(x1 + inset, y1 + inset, x2 - inset, y2 - inset,
                            outline=lighten(color, 0.3))


def draw_board(cv, core, cell, th, bg_photo=None, anim=None):
    """보드(배경/격자/쌓인 블록/줄 삭제 깜빡임/고스트/현재 블록) 그리기.
    라이브 게임과 리플레이가 같은 함수를 쓴다.  anim = (지워질 줄들, 단계)"""
    c = cell
    if bg_photo:
        cv.create_image(0, 0, image=bg_photo, anchor="nw")
    gcol = th.get("C_GRID_IMG", "#4A4F73") if bg_photo else th["C_GRID"]
    for i in range(1, WIDTH):
        cv.create_line(i * c, 0, i * c, HEIGHT * c, fill=gcol)
    for j in range(1, HEIGHT):
        cv.create_line(0, j * c, WIDTH * c, j * c, fill=gcol)

    for y, row in enumerate(core.board):
        for x, v in enumerate(row):
            if v:
                draw_cell(cv, x * c + 1, y * c + 1, (x + 1) * c - 1, (y + 1) * c - 1,
                          cell_color(th, v), th)

    if anim:
        rows, step = anim
        flash = "#FFFFFF" if step % 2 else th["C_CYAN"]
        for y in rows:
            for x in range(WIDTH):
                cv.create_rectangle(x * c + 1, y * c + 1, (x + 1) * c - 1,
                                    (y + 1) * c - 1, fill=flash, outline="")

    if core.active and not core.game_over:
        color = th["COLORS"][core.piece_index]
        gy = core.ghost_y()
        if gy != core.y and getattr(core, "show_ghost", True):
            for r, row in enumerate(core.shape):
                for col, cellv in enumerate(row):
                    if cellv and gy + r >= 0:
                        gx1 = (core.x + col) * c + 2
                        gy1 = (gy + r) * c + 2
                        cv.create_rectangle(gx1, gy1, gx1 + c - 4, gy1 + c - 4,
                                            outline=color, width=2, dash=(3, 3))
        for r, row in enumerate(core.shape):
            for col, cellv in enumerate(row):
                if cellv and core.y + r >= 0:
                    x, y = core.x + col, core.y + r
                    draw_cell(cv, x * c + 1, y * c + 1, (x + 1) * c - 1,
                              (y + 1) * c - 1, color, th)


def draw_mini_piece(cv, index, w, h, y0, bs, th, dim=False):
    """NEXT / HOLD 미니 블록"""
    shape = TIGHT[index]
    color = "#444455" if dim else th["COLORS"][index]
    ox = (w - len(shape[0]) * bs) // 2
    oy = y0 + (h - len(shape) * bs) // 2
    for r, row in enumerate(shape):
        for c, v in enumerate(row):
            if v:
                x1, y1 = ox + c * bs, oy + r * bs
                draw_cell(cv, x1, y1, x1 + bs - 2, y1 + bs - 2, color, th)


# ==========================================================
# 6. 게임 핵심 로직 (화면/타이머와 분리 → 리플레이와 테스트에 같은 코드 사용)
# ==========================================================
FRONT_CORNERS = {                      # T 블록이 가리키는 쪽의 두 모서리
    0: ((0, 0), (2, 0)),
    1: ((2, 0), (2, 2)),
    2: ((0, 2), (2, 2)),
    3: ((0, 0), (0, 2)),
}
TSPIN_SCORE = (0, 800, 1200, 1600)     # T-스핀 싱글/더블/트리플
TSPIN_MINI_SCORE = (0, 200, 400, 400)  # T-스핀 미니 싱글/더블
LINE_SCORE = (0, 100, 300, 500, 800)
PC_BONUS = (0, 800, 1200, 1800, 2000)  # 퍼펙트 클리어 보너스(지운 줄 수별)
ATTACK_LINES = (0, 0, 1, 2, 4)         # 멀티플레이: 지운 줄 수별 공격력
COMBO_ATTACK = (0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5)   # 콤보 보너스 공격력
MAX_GARBAGE_PER_LOCK = 8               # 한 번 고정될 때 올라오는 방해줄 상한

# 멀티플레이 공격 규칙 (방장이 정해 모든 참가자에게 똑같이 적용). 기본값 = 위 상수와 동일
DEFAULT_RULES = {"attack": [0, 1, 2, 4], "tspin_mult": 2, "b2b": 1,
                 "combo_pct": 100, "pc": 10, "max_garbage": MAX_GARBAGE_PER_LOCK,
                 "puyo_div": 70, "t2p": 6, "p2t": 6, "puyo_max_drop": 30, "series_target": 1}
RULE_PRESETS = {
    "기본": DEFAULT_RULES,
    "뉴비": {"attack": [0, 1, 1, 2], "tspin_mult": 1, "b2b": 0,
             "combo_pct": 50, "pc": 5, "max_garbage": 4,
             "puyo_div": 90, "t2p": 4, "p2t": 8, "puyo_max_drop": 18},
    "하드코어": {"attack": [1, 2, 4, 8], "tspin_mult": 3, "b2b": 2,
                 "combo_pct": 150, "pc": 15, "max_garbage": 12,
                 "puyo_div": 50, "t2p": 8, "p2t": 4, "puyo_max_drop": 42},
    "콤보 중심": {"attack": [0, 1, 2, 3], "tspin_mult": 2, "b2b": 1,
                  "combo_pct": 250, "pc": 10, "max_garbage": 8,
                  "puyo_div": 70, "t2p": 6, "p2t": 6, "puyo_max_drop": 30},
    "T-스핀 특화": {"attack": [0, 1, 2, 3], "tspin_mult": 3, "b2b": 2,
                    "combo_pct": 100, "pc": 10, "max_garbage": 10,
                    "puyo_div": 70, "t2p": 6, "p2t": 6, "puyo_max_drop": 30},
    "클린 클래식": {"attack": [0, 1, 2, 4], "tspin_mult": 1, "b2b": 0,
                    "combo_pct": 0, "pc": 6, "max_garbage": 6,
                    "puyo_div": 80, "t2p": 5, "p2t": 7, "puyo_max_drop": 24},
    "원샷 PC": {"attack": [0, 1, 2, 4], "tspin_mult": 2, "b2b": 1,
                "combo_pct": 100, "pc": 18, "max_garbage": 15,
                "puyo_div": 60, "t2p": 7, "p2t": 5, "puyo_max_drop": 36},
}
RULE_LIMITS = {"attack": (0, 20), "tspin_mult": (0, 6), "b2b": (0, 10),
               "combo_pct": (0, 500), "pc": (0, 40), "max_garbage": (1, 20),
               "puyo_div": (10, 500), "t2p": (1, 30), "p2t": (1, 30), "puyo_max_drop": (6, 60),
               "series_target": (1, 5)}


LIMIT_KEYS = [("no_tspin", "T-스핀 금지"), ("no_hold", "홀드 금지"), ("no_ghost", "고스트 숨김")]


def sanitize_limits(data):
    """{닉네임: {제약/핸디캡}} 검증 (기본값 항목은 생략해 하위호환 유지)"""
    out = {}
    if isinstance(data, dict):
        for nick, d in data.items():
            if isinstance(d, dict):
                lim = {k: True for k, _ in LIMIT_KEYS if d.get(k)}
                am = d.get("atk_mult")
                if isinstance(am, (int, float)) and not isinstance(am, bool):
                    am_v = round(max(0.5, min(1.5, float(am))), 2)
                    if abs(am_v - 1.0) >= 0.01:
                        lim["atk_mult"] = am_v
                sg = d.get("start_garbage")
                if isinstance(sg, (int, float)) and not isinstance(sg, bool):
                    sg_v = max(0, min(6, int(sg)))
                    if sg_v > 0:
                        lim["start_garbage"] = sg_v
                if lim:
                    out[str(nick)[:20]] = lim
    return out


def apply_handicap_attack(amount, atk_mult=1.0, carry=0.0):
    """개인별 공격 배율(0.5x~1.5x) 적용 + 소수점 캐리 유지 → (정수 공격량, 새 캐리)"""
    if amount <= 0:
        return 0, float(carry or 0.0)
    m = max(0.5, min(1.5, float(atk_mult or 1.0)))
    if abs(m - 1.0) < 0.005:
        return int(amount), float(carry or 0.0)
    total = float(amount) * m + float(carry or 0.0)
    out = int(total)
    return out, total - out


def format_limit_tags(lim):
    """대기실 표시용 제약·핸디캡 태그 문자열"""
    if not isinstance(lim, dict):
        return ""
    parts = [lb_ for k, lb_ in LIMIT_KEYS if lim.get(k)]
    am = lim.get("atk_mult")
    if isinstance(am, (int, float)) and abs(float(am) - 1.0) >= 0.01:
        parts.append(f"공격×{float(am):g}")
    sg = int(lim.get("start_garbage", 0) or 0)
    if sg > 0:
        parts.append(f"시작+{sg}줄")
    return ", ".join(parts)


def rules_text(r):
    a = r["attack"]
    return (f"싱글 {a[0]} / 더블 {a[1]} / 트리플 {a[2]} / 테트리스 {a[3]} · T-스핀 ×{r['tspin_mult']} · "
            f"B2B +{r['b2b']} · 콤보 {r['combo_pct']}% · 퍼펙트 +{r['pc']} · 방해줄 상한 {r['max_garbage']} · "
            f"뿌요 기준 {r.get('puyo_div', 70)}점 · 테→뿌 ×{r.get('t2p', 6)} · 뿌→테 ÷{r.get('p2t', 6)} · 뿌요낙하 {r.get('puyo_max_drop', 30)}")


def sanitize_rules(data):
    """공격 규칙 검증 (잘못된 값은 기본값, 범위 밖은 범위 안으로)"""
    out = {k: (list(v) if isinstance(v, list) else v) for k, v in DEFAULT_RULES.items()}
    if not isinstance(data, dict):
        return out

    def num(v, lim, default):
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return max(lim[0], min(lim[1], int(v)))
        return default
    att = data.get("attack")
    if isinstance(att, list) and len(att) == 4:
        out["attack"] = [num(a, RULE_LIMITS["attack"], d) for a, d in zip(att, out["attack"])]
    for k in ("tspin_mult", "b2b", "combo_pct", "pc", "max_garbage",
              "puyo_div", "t2p", "p2t", "puyo_max_drop", "series_target"):
        out[k] = num(data.get(k), RULE_LIMITS[k], out[k])
    return out


# 커스텀 배경화면 옵션 및 공통 렌더링 공식 (PC · 모바일 동일)
DEFAULT_BG_OPTS = {
    "fit": "cover",
    "scope": "board",
    "pos_x": 0.5,
    "pos_y": 0.5,
    "zoom": 1.0,
    "dim": 40,
    "share_bg": False,
    "show_opp_bg": False,
}


def sanitize_bg_opts(data):
    """bg_opts 8키 타입·범위 보정 (기존 설정 파일과 100% 하위 호환)."""
    out = dict(DEFAULT_BG_OPTS)
    if not isinstance(data, dict):
        return out
    if data.get("fit") in ("cover", "contain"):
        out["fit"] = data["fit"]
    if data.get("scope") in ("board", "screen"):
        out["scope"] = data["scope"]
    for k, lo, hi in (("pos_x", 0.0, 1.0), ("pos_y", 0.0, 1.0), ("zoom", 1.0, 3.0)):
        v = data.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
            out[k] = max(lo, min(hi, float(v)))
    dv = data.get("dim")
    if isinstance(dv, (int, float)) and not isinstance(dv, bool) and math.isfinite(dv):
        out["dim"] = max(0, min(80, int(round(dv))))
    if isinstance(data.get("share_bg"), bool):
        out["share_bg"] = data["share_bg"]
    if isinstance(data.get("show_opp_bg"), bool):
        out["show_opp_bg"] = data["show_opp_bg"]
    return out


def compute_bg_rect(iw, ih, tw, th, opts):
    """원본(iw, ih)을 대상(tw, th)에 그릴 (dx, dy, dw, dh) 계산 (PC·모바일 공통)."""
    iw = max(1.0, float(iw))
    ih = max(1.0, float(ih))
    tw = max(1.0, float(tw))
    th = max(1.0, float(th))
    o = sanitize_bg_opts(opts) if not isinstance(opts, dict) else opts
    fit = o.get("fit", "cover")
    zoom = max(1.0, min(3.0, float(o.get("zoom", 1.0))))
    px = max(0.0, min(1.0, float(o.get("pos_x", 0.5))))
    py = max(0.0, min(1.0, float(o.get("pos_y", 0.5))))
    base = max(tw / iw, th / ih) if fit == "cover" else min(tw / iw, th / ih)
    dw = iw * base * zoom
    dh = ih * base * zoom
    dx = (tw - dw) * px
    dy = (th - dh) * py
    return dx, dy, dw, dh


def apply_bg_drag(opts, iw, ih, tw, th, delta_x, delta_y):
    """드래그 이동량(delta_x, delta_y)을 pos_x/pos_y에 반영 (NaN 원천 차단)."""
    _, _, dw, dh = compute_bg_rect(iw, ih, tw, th, opts)
    rx = tw - dw
    ry = th - dh
    if abs(rx) >= 1.0:
        opts["pos_x"] = max(0.0, min(1.0, float(opts.get("pos_x", 0.5)) + delta_x / rx))
    if abs(ry) >= 1.0:
        opts["pos_y"] = max(0.0, min(1.0, float(opts.get("pos_y", 0.5)) + delta_y / ry))
    return opts


def _hex_to_rgb(hex_col, default=(15, 16, 22)):
    try:
        s = str(hex_col).lstrip("#")
        if len(s) == 6:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except Exception:
        pass
    return default


def render_bg_pil(src, tw, th, opts, bg_hex="#0F1016", resample=None):
    """Pillow 이미지 렌더링 (보드/전체 화면/미리보기/120x240 썸네일 공용)."""
    tw = max(1, int(round(tw)))
    th = max(1, int(round(th)))
    o = sanitize_bg_opts(opts)
    dx, dy, dw, dh = compute_bg_rect(src.width, src.height, tw, th, o)
    canvas = Image.new("RGB", (tw, th), _hex_to_rgb(bg_hex))
    rw = max(1, int(round(dw)))
    rh = max(1, int(round(dh)))
    rs = resample if resample is not None else RESAMPLE
    resized = src.resize((rw, rh), rs)
    canvas.paste(resized, (int(round(dx)), int(round(dy))))
    dim = o["dim"]
    if dim > 0:
        dark = Image.new("RGB", (tw, th), (15, 16, 22))
        canvas = Image.blend(canvas, dark, dim / 100.0)
    return canvas


def encode_bg_thumb(src, opts, bg_hex="#0F1016"):
    """공유용 120x240 JPEG Base64 썸네일 생성 (최대 24KB Base64)."""
    if not PIL_OK or src is None:
        return ""
    img = render_bg_pil(src, 120, 240, opts, bg_hex=bg_hex)
    for q in (55, 42, 30):
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=q, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        if len(b64) <= 24576:
            return b64
    return ""


def convert_attack(amount, src_kind, dst_kind, rules=None, carry=0):
    """종류 간 공격 변환 순수 함수.
    반환: (변환된 공격량, 새 carry)"""
    n = max(0, int(amount))
    c = max(0, int(carry))
    if n <= 0:
        return 0, c
    sk = src_kind if src_kind in ("t", "p") else "t"
    dk = dst_kind if dst_kind in ("t", "p") else "t"
    if sk == dk:
        return n, c
    r = sanitize_rules(rules) if rules is not None else DEFAULT_RULES
    if sk == "t" and dk == "p":
        return n * int(r["t2p"]), c
    p2t = max(1, int(r["p2t"]))
    total = n + c
    return total // p2t, total % p2t


def new_stats():
    return {
        "singles": 0, "doubles": 0, "triples": 0, "tetrises": 0,
        "tspin": 0, "tspin_mini": 0, "tspin_zero": 0,
        "tspin_single": 0, "tspin_double": 0, "tspin_triple": 0,
        "max_combo": 0, "max_b2b": 0,
        "soft_drops": 0, "hard_drops": 0, "drop_dist": 0,
        "pcs": 0, "actions": 0, "attack": 0, "pieces": [0] * 7,
    }


class GameCore:
    """보드 / 블록 / 점수 규칙만 담당. tkinter 도 타이머도 모른다.
    라이브 게임과 리플레이가 각자 인스턴스를 만들어 쓰므로 서로 데이터가 섞이지 않는다."""

    def __init__(self, seed=None, level_mode=True, sprint_target=0, rules=None, limits=None, mode=None):
        self.rules = sanitize_rules(rules)
        self.limits = {k: True for k, _ in LIMIT_KEYS if isinstance(limits, dict) and limits.get(k)}
        self.show_ghost = not self.limits.get("no_ghost")
        self.seed = seed if seed is not None else random.getrandbits(32)
        self.rng = random.Random(self.seed)         # 7-bag 전용 난수 (재현 가능)
        self.mode = mode or ("sprint" if sprint_target else "classic")
        self.level_mode = level_mode
        self.sprint_target = sprint_target          # 0이면 스프린트 아님
        self.cheese_target = CHEESE_LINES if self.mode == "cheese" else 0
        self.cheese_cleared = 0
        self.cheese_queue = (CHEESE_LINES - CHEESE_INIT) if self.mode == "cheese" else 0
        self.cheese_rng_state = ((self.seed ^ 0x9E3779B9) & 0xFFFFFFFF) or 1
        self.cheese_prev_hole = -1
        self.ultra_limit_ms = ULTRA_MS if self.mode == "ultra" else 0

        self.board = [[0] * WIDTH for _ in range(HEIGHT)]
        self.score = 0
        self.lines = 0
        self.combo = -1
        self.b2b = False
        self.b2b_streak = 0
        self.stats = new_stats()
        self.incoming = 0            # 멀티플레이: 상대가 보낸, 아직 올라오지 않은 방해줄
        self.garbage_rng = random.Random(self.seed ^ 0x9E3779B9)

        self.hold_index = None
        self.hold_used = False
        self.queue = []
        self.bag = []

        self.game_over = False
        self.finished = False        # 스프린트 목표 달성
        self.awaiting = None         # 줄 삭제 연출 대기 중인 lock 정보
        self.active = False
        self.piece_index = 0
        self.rot = 0
        self.shape = SHAPES[0]
        self.x = 0
        self.y = 0
        self.lock_resets = 0
        self.last_rotate = False
        self.last_kick = -1

        if self.cheese_target > 0:
            rows = [self._next_cheese_row() for _ in range(CHEESE_INIT)]
            self.board = self.board[CHEESE_INIT:] + rows
        self.refill_queue()
        self.new_piece()

    def _next_cheese_row(self):
        """치즈 레이스용 독립 32-bit LCG 구멍 생성 (PC/모바일 100% 동일)"""
        self.cheese_rng_state = (self.cheese_rng_state * 1664525 + 1013904223) & 0xFFFFFFFF
        hole = (self.cheese_rng_state >> 16) % WIDTH
        if hole == self.cheese_prev_hole:
            hole = (hole + 1) % WIDTH
        self.cheese_prev_hole = hole
        return [0 if x == hole else 8 for x in range(WIDTH)]

    # ---------------- 레벨 / 블록 생성 ----------------
    def current_level(self):
        if not self.level_mode:
            return 1
        return self.lines // LINES_PER_LEVEL + 1

    def refill_queue(self):
        """7종을 한 세트로 섞어 뽑기 → 같은 블록이 연속으로 덜 나옴"""
        while len(self.queue) < NEXT_COUNT + 1:
            if not self.bag:
                self.bag = list(range(len(SHAPES)))
                self.rng.shuffle(self.bag)
            self.queue.append(self.bag.pop())

    def spawn(self, index):
        self.piece_index = index
        self.rot = 0
        self.shape = [row[:] for row in SHAPES[index]]
        self.x = (WIDTH - len(self.shape[0])) // 2
        self.y = -1 if index == 0 else 0
        self.active = True
        self.lock_resets = 0
        self.last_rotate = False
        self.last_kick = -1
        if self.collides(self.x, self.y, self.shape):
            self.game_over = True
            self.active = False

    def new_piece(self):
        self.hold_used = False
        index = self.queue.pop(0)
        self.refill_queue()
        self.spawn(index)

    def hold(self):
        """현재 블록 저장/교체 (블록당 1회)"""
        if self.limits.get("no_hold") or self.hold_used or not self.active \
                or self.game_over or self.awaiting:
            return False
        if self.hold_index is None:
            self.hold_index = self.piece_index
            self.new_piece()
        else:
            saved = self.hold_index
            self.hold_index = self.piece_index
            self.spawn(saved)
        self.hold_used = True
        return True

    # ---------------- 충돌 / 이동 / 회전 ----------------
    def collides(self, x, y, shape):
        for r, row in enumerate(shape):
            for c, cell in enumerate(row):
                if cell:
                    nx, ny = x + c, y + r
                    if nx < 0 or nx >= WIDTH or ny >= HEIGHT:
                        return True
                    if ny >= 0 and self.board[ny][nx]:
                        return True
        return False

    def ghost_y(self):
        gy = self.y
        while not self.collides(self.x, gy + 1, self.shape):
            gy += 1
        return gy

    def _ready(self):
        return self.active and not self.game_over and not self.awaiting

    def move(self, dx, dy):
        if not self._ready() or self.collides(self.x + dx, self.y + dy, self.shape):
            return False
        self.x += dx
        self.y += dy
        self.last_rotate = False
        return True

    def soft_drop(self):
        if self.move(0, 1):
            self.score += 1
            self.stats["soft_drops"] += 1
            self.stats["drop_dist"] += 1
            return True
        return False

    def gravity_step(self):
        """자동 낙하 한 칸 (점수 없음)"""
        return self.move(0, 1)

    def rotate(self, direction):
        """SRS 회전 (direction: +1 시계, -1 반시계) + 월킥. 몇 번째 킥을 썼는지 기록"""
        if not self._ready() or self.piece_index == 3:      # O 블록은 회전 없음
            return False
        if direction > 0:
            rotated = [list(r) for r in zip(*self.shape[::-1])]
        else:
            rotated = [list(r) for r in zip(*self.shape)][::-1]
        new_rot = (self.rot + direction) % 4
        table = I_KICKS if self.piece_index == 0 else JLSTZ_KICKS
        for i, (kx, ky) in enumerate(table[(self.rot, new_rot)]):
            nx, ny = self.x + kx, self.y - ky
            if not self.collides(nx, ny, rotated):
                self.x, self.y = nx, ny
                self.shape = rotated
                self.rot = new_rot
                self.last_rotate = True
                self.last_kick = i
                return True
        return False

    def hard_drop(self):
        if not self._ready():
            return None
        dist = 0
        while not self.collides(self.x, self.y + 1, self.shape):
            self.y += 1
            dist += 1
        if dist:
            self.score += 2 * dist
            self.last_rotate = False
        self.stats["hard_drops"] += 1
        self.stats["drop_dist"] += dist
        return self.lock()

    # ---------------- T-스핀 판정 ----------------
    def _blocked(self, x, y):
        return (x < 0 or x >= WIDTH or y >= HEIGHT
                or (y >= 0 and self.board[y][x] != 0))

    def detect_tspin(self):
        """반환: 0=없음, 1=T-스핀 미니, 2=T-스핀
        표준 규칙: 마지막 동작이 회전 + 3x3 모서리 3곳 이상 막힘.
        T 가 가리키는 쪽 모서리 2곳이 모두 막혔거나, SRS 5번째 킥(1x2 이동)이면 정식 T-스핀,
        아니면 미니."""
        if self.limits.get("no_tspin") or self.piece_index != 5 or not self.last_rotate:
            return 0
        filled = sum(1 for cx, cy in ((0, 0), (2, 0), (0, 2), (2, 2))
                     if self._blocked(self.x + cx, self.y + cy))
        if filled < 3:
            return 0
        front = all(self._blocked(self.x + cx, self.y + cy)
                    for cx, cy in FRONT_CORNERS[self.rot])
        return 2 if (front or self.last_kick == 4) else 1

    # ---------------- 고정 / 줄 삭제 / 점수 ----------------
    def lock(self):
        """현재 블록을 보드에 고정. 지워질 줄이 있으면 resolve() 를 부를 때까지 대기.
        반환 dict: rows(지워질 줄), tspin, lockout, outcome(지울 줄이 없을 때 즉시 결과)"""
        if not self.active or self.game_over or self.awaiting:
            return None
        tspin = self.detect_tspin()
        lockout = False
        for r, row in enumerate(self.shape):
            for c, cell in enumerate(row):
                if cell:
                    nx, ny = self.x + c, self.y + r
                    if ny < 0:
                        lockout = True
                    else:
                        self.board[ny][nx] = self.piece_index + 1
        self.stats["pieces"][self.piece_index] += 1
        self.active = False

        if lockout:                      # 화면 위로 쌓이면 게임 오버
            self.game_over = True
            return {"rows": [], "tspin": tspin, "lockout": True, "outcome": None}

        full = [i for i, row in enumerate(self.board) if all(row)]
        info = {"rows": full, "tspin": tspin, "lockout": False, "outcome": None}
        if full:
            self.awaiting = info
        else:
            info["outcome"] = self._score(info)
        return info

    def resolve(self):
        """줄 삭제 연출이 끝난 뒤 호출: 줄 제거 + 점수 + 다음 블록"""
        info = self.awaiting
        if info is None:
            return None
        self.awaiting = None
        rows = set(info["rows"])
        gc = sum(1 for r in rows if 8 in self.board[r]) if self.cheese_target > 0 else 0
        keep = [row for i, row in enumerate(self.board) if i not in rows]
        self.board = [[0] * WIDTH for _ in rows] + keep
        if self.cheese_target > 0 and gc > 0:
            self.cheese_cleared += gc
            refill = min(gc, self.cheese_queue)
            for _ in range(refill):
                if any(self.board[0]):
                    self.game_over = True
                self.board = self.board[1:] + [self._next_cheese_row()]
            self.cheese_queue -= refill
        info["outcome"] = self._score(info)
        return info["outcome"]

    def apply_start_garbage(self, count):
        """핸디캡 시작 방해줄을 하단에 결정론적으로 배치 (최대 6줄)"""
        n = max(0, min(6, int(count or 0)))
        if n <= 0:
            return
        st = ((self.seed ^ 0x517CC1B7) & 0xFFFFFFFF) or 1
        rows = []
        prev = -1
        for _ in range(n):
            st = (st * 1664525 + 1013904223) & 0xFFFFFFFF
            hole = (st >> 16) % WIDTH
            if hole == prev:
                hole = (hole + 1) % WIDTH
            prev = hole
            rows.append([0 if x == hole else 8 for x in range(WIDTH)])
        self.board = self.board[n:] + rows

    def push_garbage(self, n):
        """아래에서 방해줄 n줄을 올림 (빈 칸 1곳, 위로 넘치면 게임 오버)"""
        for _ in range(n):
            if any(self.board[0]):
                self.game_over = True
            gap = self.garbage_rng.randrange(WIDTH)
            row = [8] * WIDTH
            row[gap] = 0
            self.board = self.board[1:] + [row]

    def _score(self, info):
        """점수 계산: 줄 수 / T-스핀 / B2B / 콤보 / 퍼펙트 클리어 / 레벨 배율 (v2 규칙 유지)"""
        cleared = len(info["rows"])
        tspin = info["tspin"]
        st = self.stats
        level = self.current_level()
        msgs = []
        gained = 0
        b2b_hit = False
        pc = False

        if cleared:
            if tspin == 2:
                gained = TSPIN_SCORE[min(cleared, 3)]
                msgs.append("T-SPIN " + ("", "SINGLE", "DOUBLE", "TRIPLE")[min(cleared, 3)])
                st["tspin"] += 1
                st[("", "tspin_single", "tspin_double", "tspin_triple")[min(cleared, 3)]] += 1
            elif tspin == 1:
                gained = TSPIN_MINI_SCORE[min(cleared, 3)]
                msgs.append("T-SPIN MINI" + ("", " SINGLE", " DOUBLE", "")[min(cleared, 3)])
                st["tspin_mini"] += 1
            else:
                gained = LINE_SCORE[cleared]
                if cleared == 4:
                    msgs.append("TETRIS")

            st[("", "singles", "doubles", "triples", "tetrises")[cleared]] += 1

            difficult = tspin > 0 or cleared == 4
            if difficult and self.b2b:
                gained = int(gained * 1.5)
                msgs.append("BACK-TO-BACK")
                b2b_hit = True
                self.b2b_streak += 1
                st["max_b2b"] = max(st["max_b2b"], self.b2b_streak)
            elif difficult:
                self.b2b_streak = 0
            else:
                self.b2b_streak = 0
            self.b2b = difficult

            self.combo += 1
            if self.combo > 0:
                gained += 50 * self.combo
                msgs.append(f"{self.combo} COMBO")
                st["max_combo"] = max(st["max_combo"], self.combo)

            self.lines += cleared

            if all(not any(row) for row in self.board):
                pc = True
                gained += PC_BONUS[cleared]
                msgs.append("PERFECT CLEAR")
                st["pcs"] += 1
        else:
            self.combo = -1
            if tspin == 2:
                gained = 400
                msgs.append("T-SPIN")
                st["tspin"] += 1
                st["tspin_zero"] += 1
            elif tspin == 1:
                gained = 100
                msgs.append("T-SPIN MINI")
                st["tspin_mini"] += 1

        self.score += gained * level

        leveled = self.level_mode and self.current_level() > level
        if leveled:
            msgs.append(f"LEVEL UP! → {self.current_level()}")

        # ---- 멀티플레이: 공격력 계산 → 받을 방해줄 상쇄 → (줄을 못 지웠으면) 방해줄 올라옴
        attack = 0
        if cleared:
            rl = self.rules
            if tspin == 2:
                attack = cleared * rl["tspin_mult"]
            elif tspin == 1:
                attack = cleared - 1
            else:
                attack = rl["attack"][min(cleared, 4) - 1]
            if b2b_hit:
                attack += rl["b2b"]
            if self.combo >= 0:
                base = COMBO_ATTACK[min(self.combo, len(COMBO_ATTACK) - 1)]
                attack += int(round(base * rl["combo_pct"] / 100.0))
            if pc:
                attack += rl["pc"]
        canceled = added = 0
        if self.incoming:
            if attack:
                canceled = min(self.incoming, attack)
                self.incoming -= canceled
                attack -= canceled
            if not cleared and self.incoming:
                added = min(self.incoming, self.rules["max_garbage"])
                self.incoming -= added
                self.push_garbage(added)
        st["attack"] += attack

        done = ((bool(self.sprint_target) and self.lines >= self.sprint_target) or (bool(self.cheese_target) and self.cheese_cleared >= self.cheese_target))
        if done:
            self.finished = True
            self.active = False
        elif self.game_over:
            self.active = False
        else:
            self.new_piece()                 # 스폰 자리가 막혀 있으면 game_over

        return {
            "cleared": cleared, "tspin": tspin, "b2b": b2b_hit, "combo": self.combo,
            "pc": pc, "gained": gained * level, "leveled": leveled, "msgs": msgs,
            "rows": list(info["rows"]), "finished": done, "game_over": self.game_over,
            "attack": attack, "canceled": canceled, "garbage": added,
        }


# ==========================================================
# 7. 게임 시계 (일시정지 중에는 멈춤)
# ==========================================================
class GameClock:
    def __init__(self, now=None):
        self.now = now or time.perf_counter
        self.reset()

    def reset(self):
        self.t0 = 0.0
        self.acc = 0.0
        self.running = False

    def start(self):
        if not self.running:
            self.t0 = self.now()
            self.running = True

    def stop(self):
        if self.running:
            self.acc += self.now() - self.t0
            self.running = False

    def ms(self):
        total = self.acc + (self.now() - self.t0 if self.running else 0.0)
        return int(total * 1000)


# ==========================================================
# 8. 리플레이 (입력 기록 / 저장 / 재생)
# ==========================================================
class ReplayRecorder:
    """플레이어 입력과 낙하/고정 이벤트를 (시각, 종류) 로 기록.
    시각은 '게임 진행 시간'(일시정지 제외). 이벤트는 (간격ms*16+코드) 정수 하나로 압축."""

    def __init__(self, seed, mode, level_mode, sprint_target):
        self.seed = seed
        self.mode = mode
        self.level_mode = level_mode
        self.sprint_target = sprint_target
        self.events = []
        self.last_t = 0
        self.truncated = False

    def add(self, t_ms, code):
        if len(self.events) >= MAX_REPLAY_EVENTS:
            self.truncated = True
            return
        dt = max(0, int(t_ms) - self.last_t)
        self.last_t += dt
        self.events.append(dt * 16 + code)


def decode_events(packed):
    out = []
    t = 0
    for v in packed:
        t += v // 16
        out.append((t, v % 16))
    return out


class ReplayStore:
    INDEX_NAME = "index.json"

    def __init__(self, folder=REPLAY_DIR):
        self.folder = folder

    def _index_path(self):
        return os.path.join(self.folder, self.INDEX_NAME)

    def _load_index(self):
        raw = read_json(self._index_path(), None)
        return raw if isinstance(raw, dict) else {}

    def _save_index(self, idx):
        try:
            os.makedirs(self.folder, exist_ok=True)
            write_json(self._index_path(), idx)
        except Exception:
            pass

    @staticmethod
    def _file_sig(path):
        st = os.stat(path)
        return st.st_mtime_ns, st.st_size

    def save(self, rec, meta, protected=()):
        """리플레이를 gzip JSON 으로 저장. 실패해도 게임은 계속 (None 반환)"""
        try:
            os.makedirs(self.folder, exist_ok=True)
            stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            name = f"{stamp}_{rec.mode}.rpl"
            n = 1
            while os.path.exists(os.path.join(self.folder, name)):
                n += 1
                name = f"{stamp}_{rec.mode}_{n}.rpl"
            data = {
                "v": 1, "mode": rec.mode, "seed": rec.seed,
                "level_mode": rec.level_mode, "sprint_target": rec.sprint_target,
                "truncated": rec.truncated, "ev": rec.events,
            }
            data.update(meta)
            path = os.path.join(self.folder, name)
            tmp = path + ".tmp"
            try:
                with gzip.open(tmp, "wt", encoding="utf-8") as f:
                    json.dump(data, f, separators=(",", ":"))
                os.replace(tmp, path)
            except Exception:
                try:
                    if os.path.exists(tmp):
                        os.remove(tmp)
                except OSError:
                    pass
                raise
            idx = self._load_index()
            mtime, size = self._file_sig(path)
            idx[name] = {"mtime": mtime, "size": size,
                         "meta": {k: v for k, v in data.items() if k != "ev"}}
            self._save_index(idx)
            self.prune(set(protected) | {name})
            return name
        except Exception as e:
            print(f"[경고] 리플레이 저장 실패: {e}")
            return None

    def files(self):
        try:
            return sorted(f for f in os.listdir(self.folder) if f.endswith(".rpl"))
        except Exception:
            return []

    def prune(self, protected=()):
        names = self.files()
        extra = len(names) - MAX_REPLAYS
        removed = []
        for name in names:                       # 파일명이 시간순이라 오래된 것부터
            if extra <= 0:
                break
            if name in protected:
                continue
            try:
                os.remove(os.path.join(self.folder, name))
                removed.append(name)
                extra -= 1
            except Exception:
                pass
        if removed:
            idx = self._load_index()
            changed = False
            for name in removed:
                if name in idx:
                    idx.pop(name, None)
                    changed = True
            if changed:
                self._save_index(idx)

    def load(self, name):
        try:
            with gzip.open(os.path.join(self.folder, name), "rt", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict) or not isinstance(data.get("ev"), list):
                return None
            return data
        except Exception:
            return None

    def delete(self, name):
        try:
            os.remove(os.path.join(self.folder, name))
            idx = self._load_index()
            if name in idx:
                idx.pop(name, None)
                self._save_index(idx)
            return True
        except Exception:
            return False

    def listing(self):
        """(파일명, 메타) 최신순. 캐시(index.json)를 우선 사용해 전체 이벤트 파싱을 피함"""
        names = self.files()
        name_set = set(names)
        idx = self._load_index()
        dirty = False
        for k in list(idx.keys()):
            if k not in name_set:
                idx.pop(k, None)
                dirty = True
        out = []
        for name in reversed(names):
            path = os.path.join(self.folder, name)
            try:
                mtime, size = self._file_sig(path)
            except OSError:
                continue
            cached = idx.get(name)
            if (isinstance(cached, dict) and cached.get("mtime") == mtime
                    and cached.get("size") == size and isinstance(cached.get("meta"), dict)):
                out.append((name, dict(cached["meta"])))
                continue
            d = self.load(name)
            if d is not None:
                meta = {k: v for k, v in d.items() if k != "ev"}
                idx[name] = {"mtime": mtime, "size": size, "meta": meta}
                dirty = True
                out.append((name, meta))
        if dirty:
            self._save_index(idx)
        return out


class ReplayPlayer:
    """기록된 입력으로 게임을 처음부터 다시 진행. 원본 게임과 완전히 별개의 GameCore 사용"""

    def __init__(self, data):
        self.data = data
        self.events = decode_events(data.get("ev", []))
        self.duration = int(data.get("duration_ms") or
                            (self.events[-1][0] if self.events else 0))
        self.reset()

    def reset(self):
        d = self.data
        self.core = GameCore(seed=d.get("seed", 0),
                             level_mode=bool(d.get("level_mode", True)),
                             sprint_target=int(d.get("sprint_target", 0) or 0),
                             mode=d.get("mode", "classic"))
        self.idx = 0
        self.pending = None          # (lock 정보, 연출 끝나는 시각)
        self.t = 0

    @property
    def ended(self):
        return self.idx >= len(self.events) and self.pending is None

    def anim(self):
        """줄 삭제 깜빡임 정보 (rows, step) 또는 None"""
        if self.pending is None:
            return None
        info, end = self.pending
        step = min(CLEAR_FRAMES, (self.t - (end - CLEAR_TOTAL_MS)) // CLEAR_FRAME_MS + 1)
        return info["rows"], max(1, step)

    def _apply(self, code):
        c = self.core
        if code == EV_LEFT:
            c.move(-1, 0)
        elif code == EV_RIGHT:
            c.move(1, 0)
        elif code == EV_SOFT:
            c.soft_drop()
        elif code == EV_CW:
            c.rotate(1)
        elif code == EV_CCW:
            c.rotate(-1)
        elif code == EV_HOLD:
            c.hold()
        elif code == EV_GRAV:
            c.gravity_step()
        elif code == EV_HARD:
            return c.hard_drop()
        elif code == EV_LOCK:
            return c.lock()
        return None

    def advance_to(self, t_ms):
        """t_ms 까지의 이벤트를 모두 적용. 연출용 outcome 목록을 돌려줌"""
        self.t = t_ms
        outcomes = []
        while True:
            nxt = self.events[self.idx] if self.idx < len(self.events) else None
            if self.pending is not None:
                info, end = self.pending
                if (nxt is not None and nxt[0] <= t_ms) or t_ms >= end:
                    self.pending = None
                    outcomes.append(self.core.resolve())
                    continue
                break
            if nxt is None or nxt[0] > t_ms or self.core.game_over or self.core.finished:
                break
            self.idx += 1
            info = self._apply(nxt[1])
            if info:
                if info["rows"] and not info["lockout"]:
                    self.pending = (info, nxt[0] + CLEAR_TOTAL_MS)
                elif info["outcome"]:
                    outcomes.append(info["outcome"])
        return outcomes

    def seek(self, t_ms):
        """원하는 위치로 이동 (처음부터 빠르게 다시 계산)"""
        self.reset()
        self.advance_to(t_ms)


# ==========================================================
# 9. 저장소: 통계 / 스프린트 기록 / 업적
# ==========================================================
STAT_MODES = ("classic", "sprint", "cheese", "ultra", "multi")
SUM_KEYS = ("soft_drops", "hard_drops", "drop_dist", "pcs", "actions", "attack",
            "singles", "doubles", "triples", "tetrises",
            "tspin", "tspin_mini", "tspin_zero", "tspin_single", "tspin_double", "tspin_triple")
MAX_KEYS = ("max_combo", "max_b2b")


def empty_mode_stats():
    d = {"games": 0, "finished": 0, "fails": 0, "aborted": 0,
         "play_time_ms": 0, "score_total": 0, "best_score": 0, "lines": 0,
         "max_survival_ms": 0, "best_time_ms": None, "records_broken": 0, "wins": 0,
         "pieces": [0] * 7}
    for k in SUM_KEYS + MAX_KEYS:
        d[k] = 0
    return d


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


class StatsStore:
    """statistics.json : 게임 모드별 누적 통계 + 최근 게임 기록"""

    def __init__(self, path=STATS_FILE):
        self.path = path
        self.data = {"version": 1,
                     "modes": {m: empty_mode_stats() for m in STAT_MODES},
                     "history": []}
        self.load()

    def load(self):
        raw = read_json(self.path, None)
        if not isinstance(raw, dict):
            return
        modes = raw.get("modes")
        if isinstance(modes, dict):
            for m in STAT_MODES:
                src = modes.get(m)
                if not isinstance(src, dict):
                    continue
                dst = self.data["modes"][m]
                for k in list(dst.keys()):
                    v = src.get(k)
                    if k == "pieces":
                        if isinstance(v, list) and len(v) == 7 and all(_is_int(i) for i in v):
                            dst[k] = list(v)
                    elif k == "best_time_ms":
                        if _is_int(v) and v > 0:
                            dst[k] = v
                    elif _is_int(v):
                        dst[k] = v
        hist = raw.get("history")
        if isinstance(hist, list):
            self.data["history"] = [h for h in hist if isinstance(h, dict)][-MAX_HISTORY:]

    def save(self):
        return write_json(self.path, self.data)

    def totals(self, mode):
        return self.data["modes"][mode]

    def add_game(self, s):
        """게임 1판 결과(summary)를 누적. s['mode'] 별로 따로 저장되어 서로 섞이지 않음"""
        t = self.data["modes"][s["mode"]]
        t["games"] += 1
        if s["outcome"] in ("cleared", "win"):
            t["finished"] += 1
            if s["outcome"] == "win":
                t["wins"] += 1
        elif s["outcome"] == "gameover":
            t["fails"] += 1
        else:
            t["aborted"] += 1
        t["play_time_ms"] += s["time_ms"]
        t["score_total"] += s["score"]
        t["best_score"] = max(t["best_score"], s["score"])
        t["lines"] += s["lines"]
        st = s["stats"]
        for k in SUM_KEYS:
            t[k] += int(st.get(k, 0))
        for k in MAX_KEYS:
            t[k] = max(t[k], int(st.get(k, 0)))
        for i in range(7):
            t["pieces"][i] += int(st["pieces"][i])
        t["max_survival_ms"] = max(t["max_survival_ms"], s["time_ms"])
        if s["outcome"] == "cleared":
            if t["best_time_ms"] is None or s["time_ms"] < t["best_time_ms"]:
                t["best_time_ms"] = s["time_ms"]
        if s.get("record") == "broken":
            t["records_broken"] += 1
        self.data["history"].append({
            "mode": s["mode"], "date": s["date"], "outcome": s["outcome"],
            "time_ms": s["time_ms"], "score": s["score"], "lines": s["lines"],
            "apm": round(s["apm"], 1), "ppm": round(s["ppm"], 1)})
        self.data["history"] = self.data["history"][-MAX_HISTORY:]
        self.save()


class SprintStore:
    """sprint_records.json : best(빠른 순 TOP 10) + recent(최근 완주 기록, 시간순)"""

    def __init__(self, path=SPRINT_FILE):
        self.path = path
        self.best = []
        self.recent = []
        self.load()

    @staticmethod
    def _clean(lst, cap):
        out = []
        if isinstance(lst, list):
            for e in lst:
                if isinstance(e, dict) and _is_int(e.get("time_ms")) and e["time_ms"] > 0:
                    out.append(e)
        return out[:cap]

    def load(self):
        raw = read_json(self.path, None)
        if isinstance(raw, dict):
            self.best = self._clean(raw.get("best"), SPRINT_BEST_KEEP)
            self.best.sort(key=lambda e: e["time_ms"])
            self.recent = self._clean(raw.get("recent"), SPRINT_RECENT_KEEP)

    def save(self):
        return write_json(self.path, {"best": self.best, "recent": self.recent})

    def best_ms(self):
        return self.best[0]["time_ms"] if self.best else None

    def add(self, entry):
        """기록 추가. 반환: 'first'(첫 완주) / 'broken'(최고 기록 갱신) / None"""
        prev = self.best_ms()
        kind = None
        if prev is None:
            kind = "first"
        elif entry["time_ms"] < prev:
            kind = "broken"
        self.recent.insert(0, entry)
        self.recent = self.recent[:SPRINT_RECENT_KEEP]
        self.best.append(entry)
        self.best.sort(key=lambda e: e["time_ms"])
        self.best = self.best[:SPRINT_BEST_KEEP]
        self.save()
        return kind


# (id, 이름, 설명, 지표, 목표, 방식)  방식: ge=이상, le=이하(작을수록 좋음)
ACHIEVEMENTS = [
    ("first_line", "첫 발자국", "처음으로 줄을 삭제한다", "lines_total", 1, "ge"),
    ("first_tetris", "테트리스!", "한 번에 4줄을 삭제한다", "tetrises", 1, "ge"),
    ("combo_10", "콤보 폭주", "10콤보를 달성한다", "max_combo", 10, "ge"),
    ("first_tspin", "회전의 기술", "T-스핀(또는 미니)에 처음 성공한다", "tspin_any", 1, "ge"),
    ("first_pc", "신의 손", "퍼펙트 클리어를 처음 달성한다", "pcs", 1, "ge"),
    ("lines_1000", "줄지우기 장인", "누적 1,000줄을 삭제한다", "lines_total", 1000, "ge"),
    ("sprint_finish", "스프린터", "스프린트 40줄을 완주한다", "sprint_clears", 1, "ge"),
    ("sprint_record", "신기록 사냥꾼", "스프린트 최고 기록을 갱신한다", "sprint_broken", 1, "ge"),
    ("score_50k", "5만 점 클럽", "일반 모드에서 50,000점을 넘긴다", "best_score", 50000, "ge"),
    ("score_100k", "10만 점 클럽", "일반 모드에서 100,000점을 넘긴다", "best_score", 100000, "ge"),
    ("score_500k", "50만 점의 전설", "일반 모드에서 500,000점을 넘긴다", "best_score", 500000, "ge"),
    ("survive_5m", "버티기 입문", "한 판에서 5분 이상 생존한다", "max_survival_ms", 300000, "ge"),
    ("survive_15m", "철인", "한 판에서 15분 이상 생존한다", "max_survival_ms", 900000, "ge"),
    ("tspin_triple", "트리플 스피너", "T-스핀 트리플에 성공한다", "tspin_triple", 1, "ge"),
    ("b2b_5", "연속 고난도", "Back-to-Back을 5연속으로 잇는다", "max_b2b", 5, "ge"),
    ("combo_20", "끝나지 않는 콤보", "20콤보를 달성한다", "max_combo", 20, "ge"),
    ("pc_10", "완벽주의자", "퍼펙트 클리어를 10회 달성한다", "pcs", 10, "ge"),
    ("tetris_500", "테트리스 중독", "테트리스를 누적 500회 성공한다", "tetrises", 500, "ge"),
    ("tspin_100", "T 마스터", "T-스핀을 누적 100회 성공한다", "tspin", 100, "ge"),
    ("lines_10000", "만 줄의 신화", "누적 10,000줄을 삭제한다", "lines_total", 10000, "ge"),
    ("games_100", "단골 손님", "게임을 100판 플레이한다", "games_total", 100, "ge"),
    ("drops_10000", "낙하의 달인", "하드 드롭을 누적 10,000회 한다", "hard_drops", 10000, "ge"),
    ("sprint_120", "2분의 벽", "스프린트를 2분 안에 완주한다", "sprint_best_ms", 120000, "le"),
    ("sprint_60", "1분의 벽", "스프린트를 1분 안에 완주한다", "sprint_best_ms", 60000, "le"),
    ("sprint_40", "초인", "스프린트를 40초 안에 완주한다", "sprint_best_ms", 40000, "le"),
    ("first_win", "첫 승리", "멀티플레이에서 1위를 차지한다", "multi_wins", 1, "ge"),
    ("win_10", "상위 포식자", "멀티플레이에서 10번 승리한다", "multi_wins", 10, "ge"),
    ("attack_100", "공격 개시", "멀티플레이에서 누적 100줄을 공격한다", "attack_total", 100, "ge"),
]
ACH_BY_ID = {a[0]: a for a in ACHIEVEMENTS}
ADD_METRICS = ("lines_total", "tetrises", "tspin", "tspin_any", "tspin_triple", "pcs", "hard_drops",
               "attack_total")
MAX_METRICS = ("max_combo", "max_b2b", "best_score", "max_survival_ms")


def metrics_from_stats(store):
    """저장된 누적 통계에서 업적 지표를 계산 (일반 + 스프린트 + 멀티 합산)"""
    c, s, m = store.totals("classic"), store.totals("sprint"), store.totals("multi")
    allm = (c, s, store.totals("cheese"), store.totals("ultra"), m)

    def tot(k):
        return sum(x[k] for x in allm)
    return {
        "lines_total": tot("lines"),
        "tetrises": tot("tetrises"),
        "tspin": tot("tspin"),
        "tspin_any": tot("tspin") + tot("tspin_mini"),
        "tspin_triple": tot("tspin_triple"),
        "pcs": tot("pcs"),
        "hard_drops": tot("hard_drops"),
        "attack_total": tot("attack"),
        "max_combo": max(x["max_combo"] for x in allm),
        "max_b2b": max(x["max_b2b"] for x in allm),
        "best_score": c["best_score"],
        "max_survival_ms": c["max_survival_ms"],
        "sprint_clears": s["finished"],
        "sprint_best_ms": s["best_time_ms"],
        "sprint_broken": s["records_broken"],
        "multi_wins": m["wins"],
        "games_total": tot("games"),
    }


def session_metrics(core, mode, time_ms):
    """진행 중인 판의 지표 (저장 전이라도 업적을 바로 달성할 수 있게)"""
    st = core.stats
    return {
        "lines_total": core.lines, "tetrises": st["tetrises"], "tspin": st["tspin"],
        "tspin_any": st["tspin"] + st["tspin_mini"], "tspin_triple": st["tspin_triple"],
        "pcs": st["pcs"], "hard_drops": st["hard_drops"], "attack_total": st["attack"],
        "max_combo": st["max_combo"], "max_b2b": st["max_b2b"],
        "best_score": core.score if mode == "classic" else 0,
        "max_survival_ms": time_ms if mode == "classic" else 0,
    }


def combine_metrics(base, sess):
    m = dict(base)
    for k in ADD_METRICS:
        m[k] = base[k] + sess.get(k, 0)
    for k in MAX_METRICS:
        m[k] = max(base[k], sess.get(k, 0))
    return m


class AchievementStore:
    """achievements.json : 달성한 업적과 날짜 (영구 저장)"""

    def __init__(self, path=ACH_FILE):
        self.path = path
        self.unlocked = {}
        raw = read_json(path, None)
        if isinstance(raw, dict) and isinstance(raw.get("unlocked"), dict):
            self.unlocked = {k: str(v) for k, v in raw["unlocked"].items() if k in ACH_BY_ID}

    def save(self):
        return write_json(self.path, {"unlocked": self.unlocked})

    @staticmethod
    def satisfied(ach, metrics):
        v = metrics.get(ach[3])
        if v is None:
            return False
        return v >= ach[4] if ach[5] == "ge" else v <= ach[4]

    @staticmethod
    def progress(ach, metrics):
        """(진행률 0~1, 표시 문자열)"""
        v = metrics.get(ach[3])
        goal = ach[4]
        if ach[3] in ("max_survival_ms", "sprint_best_ms"):
            fmt = fmt_time if ach[3] == "sprint_best_ms" else (lambda x: fmt_dur(x))
            vt = fmt(v) if v is not None and (ach[3] == "sprint_best_ms" or v >= 0) else "-"
            text = f"{vt} / {fmt(goal)}"
        else:
            text = f"{min(v or 0, goal):,} / {goal:,}" if ach[5] == "ge" else f"{v} / {goal}"
        if v is None:
            return 0.0, text
        if ach[5] == "ge":
            return max(0.0, min(1.0, v / goal)), text
        return (1.0 if v <= goal else max(0.0, min(1.0, goal / v))), text

    def evaluate(self, metrics):
        """새로 달성한 업적 목록을 돌려주고 즉시 저장"""
        new = []
        for ach in ACHIEVEMENTS:
            if ach[0] not in self.unlocked and self.satisfied(ach, metrics):
                self.unlocked[ach[0]] = datetime.date.today().isoformat()
                new.append(ach)
        if new:
            self.save()
        return new


# ==========================================================
# 10. 사운드 (효과음 + 배경 음악)
# ==========================================================
SR_SFX = 22050
SR_BGM = 16000


def _wav_bytes(samples, sr):
    buf = io.BytesIO()
    arr = samples if isinstance(samples, array.array) else array.array("h", samples)
    if sys.byteorder == "big":
        arr = array.array("h", arr)
        arr.byteswap()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(arr.tobytes())
    return buf.getvalue()


def synth_tones(seq, sr, amp):
    """(주파수, 길이ms) 목록 → 16bit 샘플 (부드러운 사각파 느낌)"""
    out = array.array("h")
    for freq, dur in seq:
        n = int(sr * dur / 1000)
        if freq <= 0:
            out.extend([0] * n)
            continue
        w = 2 * math.pi * freq / sr
        atk = max(1, min(n // 4, int(sr * 0.004)))
        rel = max(1, min(n // 3, int(sr * 0.012)))
        for i in range(n):
            env = 1.0
            if i < atk:
                env = i / atk
            elif i > n - rel:
                env = (n - i) / rel
            s = math.sin(w * i) + 0.35 * math.sin(3 * w * i)
            out.append(int(amp * env * s * 32767 / 1.35))
    return out


def combo_tone(n):
    """콤보가 올라갈수록 높은 음"""
    f = 523.25 * (2 ** (min(n, 14) / 12.0))
    return [(f, 45), (f * 1.26, 80)]


def vol_gain(vol):
    """슬라이더(0~100) → 진폭. 낮은 쪽을 더 세밀하게"""
    return (max(0, min(100, vol)) / 100.0) ** 1.6


def _midi(n):
    return 440.0 * 2 ** ((n - 69) / 12.0)


def _add_note(buf, sr, start, dur, freq, amp, wave_kind, duty=0.5):
    """float 버퍼에 음 하나를 더한다 (square / tri / sine)"""
    i0 = int(start * sr)
    n = int(dur * sr)
    if n <= 0 or i0 >= len(buf):
        return
    n = min(n, len(buf) - i0)
    atk = max(1, min(n // 3, int(sr * 0.006)))
    rel = max(1, min(n // 2, int(sr * 0.05)))
    step = freq / sr
    ph = 0.0
    tau = 2 * math.pi
    for i in range(n):
        env = 1.0
        if i < atk:
            env = i / atk
        elif i > n - rel:
            env = (n - i) / rel
        if wave_kind == "square":
            v = 1.0 if ph < duty else -1.0
        elif wave_kind == "tri":
            v = 4.0 * abs(ph - 0.5) - 1.0
        else:
            v = math.sin(tau * ph)
        buf[i0 + i] += amp * env * v
        ph += step
        if ph >= 1.0:
            ph -= 1.0


def synth_bgm(track):
    """내장 배경 음악(루프) 생성 - 외부 파일이 없어도 음악이 나오도록 직접 합성.
    game: 경쾌한 칩튠 / menu: 잔잔한 아르페지오"""
    sr = SR_BGM
    if track == "game":
        bpm = 150
        chords = [(45, [57, 60, 64, 69]), (41, [53, 57, 60, 65]),
                  (48, [55, 60, 64, 67]), (43, [55, 59, 62, 67])]
        beat = 60.0 / bpm
        bars_per_chord = 2
        total = len(chords) * bars_per_chord * 4 * beat
        buf = [0.0] * int(total * sr)
        lead_a = [3, 2, 1, 2, 3, 3, 2, 0, 1, 2, 3, 2, 1, 0, 1, None]
        lead_b = [2, 3, 2, 1, 0, 1, 2, 3, 3, 2, 1, 2, 3, None, 2, 1]
        for ci, (root, tones) in enumerate(chords):
            t0 = ci * bars_per_chord * 4 * beat
            for b in range(bars_per_chord * 4):                 # 베이스: 8분음표 옥타브 교차
                _add_note(buf, sr, t0 + b * beat, beat * 0.45, _midi(root), 0.30, "tri")
                _add_note(buf, sr, t0 + b * beat + beat * 0.5, beat * 0.45,
                          _midi(root + 12), 0.22, "tri")
            for k in range(bars_per_chord * 16):                # 아르페지오: 16분음표
                tn = tones[(k % 4) if (k // 4) % 2 == 0 else (3 - k % 4)]
                _add_note(buf, sr, t0 + k * beat / 4, beat / 4 * 0.8, _midi(tn), 0.09,
                          "square", 0.25)
            pat = lead_a if ci % 2 == 0 else lead_b             # 리드: 8분음표
            for k, idx in enumerate(pat):
                if idx is not None:
                    _add_note(buf, sr, t0 + k * beat / 2, beat / 2 * 0.85,
                              _midi(tones[idx] + 12), 0.17, "square", 0.5)
    else:
        bpm = 80
        chords = [(48, [60, 64, 67, 71]), (45, [57, 60, 64, 67]),
                  (41, [53, 57, 60, 64]), (43, [55, 59, 62, 64])]
        beat = 60.0 / bpm
        total = len(chords) * 4 * beat
        buf = [0.0] * int(total * sr)
        for ci, (root, tones) in enumerate(chords):
            t0 = ci * 4 * beat
            for tn in tones[:3]:                                # 패드
                _add_note(buf, sr, t0, 4 * beat * 0.98, _midi(tn - 12), 0.06, "sine")
            _add_note(buf, sr, t0, 2 * beat, _midi(root), 0.22, "sine")
            _add_note(buf, sr, t0 + 2 * beat, 2 * beat, _midi(root + 7), 0.18, "sine")
            seq = [0, 1, 2, 3, 2, 1, 2, 3]
            for k, idx in enumerate(seq):                       # 아르페지오: 8분음표
                _add_note(buf, sr, t0 + k * beat / 2, beat / 2 * 0.9,
                          _midi(tones[idx] + 12), 0.14, "tri")
    peak = max(1e-9, max(abs(v) for v in buf))
    scale = 0.85 / peak if peak > 0.85 else 1.0
    return array.array("h", (int(v * scale * 32767) for v in buf))


class AudioManager:
    """효과음: winsound(파일 PlaySound, 비동기) / 배경 음악: winmm MCI (별도 장치라 서로 충돌 없음).
    - 윈도우가 아니거나 모듈이 없으면 소리 기능만 조용히 꺼짐
    - 볼륨은 합성 단계에서 적용 (winsound 는 볼륨 조절 불가) → 슬라이더에서 손을 뗄 때 반영"""

    def __init__(self, sfx_on=True, bgm_on=True, sfx_vol=70, bgm_vol=50):
        self.sfx_on = bool(sfx_on)
        self.bgm_on = bool(bgm_on)
        self.sfx_vol = int(sfx_vol)
        self.bgm_vol = int(bgm_vol)
        self.sfx_available = SOUND_OK
        self.bgm_available = WINMM is not None
        self.dir = self._pick_dir()
        self._lock = threading.RLock()
        self._gen = 0
        self._files = {}
        self._until = 0.0
        self._prio = 0
        self.track = None
        self._q = queue.Queue()
        self._worker = None
        self._base = {}
        self._written = {}
        if self.dir:
            self._clean_cache()
            if self.sfx_available:
                threading.Thread(target=self._pregen, args=(self._gen,), daemon=True).start()

    # ---------------- 공통 ----------------
    @staticmethod
    def _pick_dir():
        for d in (AUDIO_CACHE_DIR, os.path.join(tempfile.gettempdir(), "neon_tetris_audio")):
            try:
                os.makedirs(d, exist_ok=True)
                probe = os.path.join(d, ".probe")
                with open(probe, "wb") as f:
                    f.write(b"0")
                os.remove(probe)
                return d
            except Exception:
                continue
        return None

    def _clean_cache(self):
        with self._lock:
            try:
                for n in os.listdir(self.dir):
                    if n.startswith("tt_sfx_"):
                        os.remove(os.path.join(self.dir, n))
            except Exception:
                pass

    # ---------------- 효과음 ----------------
    def _seq_for(self, name, combo):
        seq = list(SOUNDS.get(name, []))
        if combo >= 1:
            seq += combo_tone(combo)
        return seq

    def _sfx_path(self, name, combo, expected_gen=None):
        with self._lock:
            if expected_gen is not None and expected_gen != self._gen:
                return None
            vol = self.sfx_vol
            gen = self._gen
            key = (name, combo, vol)
            path = self._files.get(key)
            if path and os.path.exists(path):
                return path
            if not self.dir:
                return None
        seq = self._seq_for(name, combo)
        if not seq:
            return None
        wav = _wav_bytes(synth_tones(seq, SR_SFX, 0.8 * vol_gain(vol)), SR_SFX)
        path = os.path.join(self.dir, f"tt_sfx_{name}_{combo}_{vol}.wav")
        tmp = f"{path}.{threading.get_ident()}.tmp"
        try:
            with open(tmp, "wb") as f:
                f.write(wav)
            with self._lock:
                if gen != self._gen or self.sfx_vol != vol:
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
                    return None
                os.replace(tmp, path)
                self._files[key] = path
                return path
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            return None

    def _pregen(self, gen):
        for name in SOUNDS:
            if gen != self._gen:
                return
            try:
                self._sfx_path(name, 0, expected_gen=gen)
            except Exception:
                pass

    def play(self, name, combo=0):
        """효과음 재생. combo>=1 이면 콤보 음을 뒤에 이어 붙임"""
        if not (self.sfx_on and self.sfx_vol > 0 and self.sfx_available):
            return
        prio = SOUND_PRIO.get(name, 1)
        if combo >= 1:
            prio = max(prio, SOUND_PRIO["combo"])
        now = time.perf_counter()
        if now < self._until and prio < self._prio:      # 더 중요한 소리가 재생 중이면 건너뜀
            return
        seq = self._seq_for(name, combo)
        if not seq:
            return
        self._until = now + sum(d for _, d in seq) / 1000.0
        self._prio = prio
        path = self._sfx_path(name, combo)
        try:
            if path:
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC
                                   | winsound.SND_NODEFAULT)
                return
        except Exception:
            pass
        threading.Thread(target=self._beep, args=(seq,), daemon=True).start()   # 예전 방식 대체

    @staticmethod
    def _beep(seq):
        for freq, dur in seq:
            try:
                winsound.Beep(max(37, min(32767, int(freq))), int(dur))
            except Exception:
                return

    def set_sfx_volume(self, vol):
        with self._lock:
            self._gen += 1
            gen = self._gen
            self.sfx_vol = int(vol)
            self._files.clear()
            if self.dir:
                self._clean_cache()
        if self.dir and self.sfx_available:
            threading.Thread(target=self._pregen, args=(gen,), daemon=True).start()

    # ---------------- 배경 음악 ----------------
    def set_track(self, track, force=False):
        """track: 'menu' / 'game' / None(끄기)"""
        self.track = track
        if not self.bgm_available:
            return
        if not (self.bgm_on and track and self.bgm_vol > 0):
            if self._worker is not None:
                self._q.put(("stop", None, False))
            return
        self._ensure_worker()
        self._q.put(("play", track, force))

    def set_bgm_on(self, on):
        self.bgm_on = bool(on)
        self.set_track(self.track)

    def set_bgm_volume(self, vol):
        self.bgm_vol = int(vol)
        self.set_track(self.track, force=True)

    def shutdown(self):
        if self._worker is not None:
            self._q.put(("quit", None, False))
            self._worker.join(timeout=1.0)

    def _ensure_worker(self):
        if self._worker is None:
            self._worker = threading.Thread(target=self._bgm_loop, daemon=True)
            self._worker.start()

    @staticmethod
    def _mci(cmd):
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(255)
            err = WINMM.mciSendStringW(cmd, buf, 254, 0)
            return err, buf.value
        except Exception:
            return -1, ""

    def _bgm_file(self, track):
        """(파일 경로, 외부 파일 여부).  music/ 폴더의 파일이 있으면 그걸 우선 사용"""
        for ext in (".wav", ".mp3"):
            p = os.path.join(MUSIC_DIR, track + ext)
            if os.path.isfile(p):
                return p, True
        if not self.dir:
            return None, False
        if track not in self._base:
            self._base[track] = synth_bgm(track)
        path = os.path.join(self.dir, f"tt_bgm_{track}.wav")
        if self._written.get(track) != self.bgm_vol or not os.path.exists(path):
            g = vol_gain(self.bgm_vol)
            data = array.array("h", (int(s * g) for s in self._base[track]))
            tmp = f"{path}.{threading.get_ident()}.tmp"
            try:
                with open(tmp, "wb") as f:
                    f.write(_wav_bytes(data, SR_BGM))
                os.replace(tmp, path)
            except Exception:
                try:
                    if os.path.exists(tmp):
                        os.remove(tmp)
                except OSError:
                    pass
                raise
            self._written[track] = self.bgm_vol
        return path, False

    def _bgm_loop(self):
        alias = "tt_bgm"
        playing = None
        while True:
            try:
                cmd = self._q.get(timeout=0.5)
            except queue.Empty:
                cmd = None
            if cmd is None:                                  # 한 곡이 끝나면 처음부터 반복
                if playing and self._mci(f"status {alias} mode")[1] == "stopped":
                    self._mci(f"play {alias} from 0")
                continue
            while True:                                      # 밀린 명령은 마지막 것만 처리
                try:
                    cmd = self._q.get_nowait()
                except queue.Empty:
                    break
            kind, track, force = cmd
            if kind == "quit":
                self._mci(f"close {alias}")
                return
            try:
                if kind == "stop":
                    if playing:
                        self._mci(f"close {alias}")
                        playing = None
                    continue
                if playing == track and not force and \
                        self._mci(f"status {alias} mode")[1] == "playing":
                    continue
                if playing:
                    self._mci(f"close {alias}")
                    playing = None
                path, external = self._bgm_file(track)
                if not path:
                    continue
                kindtype = "mpegvideo" if path.lower().endswith(".mp3") else "waveaudio"
                err, _ = self._mci(f'open "{path}" type {kindtype} alias {alias}')
                if err:
                    continue
                if external:
                    self._mci(f"setaudio {alias} volume to {int(self.bgm_vol * 10)}")
                self._mci(f"play {alias}")
                playing = track
            except Exception:
                playing = None


# ==========================================================
# 11. 연출(파티클 / 콤보 / 테트리스 / 퍼펙트 클리어 / 알림)
#     게임 로직과 분리, 연출이 있을 때만 33ms 간격으로 가볍게 갱신
# ==========================================================
RAINBOW = ["#FF2E63", "#FF9100", "#FFEA00", "#39FF14", "#00F5FF", "#4D7CFF", "#BF5FFF"]
MAX_PARTICLES = 160


class EffectsManager:
    def __init__(self):
        self.particles_on = True
        self.combo_on = True
        self.perfect_on = True
        self.particles = []      # [x, y, vx, vy, life, max_life, color, size, gravity]
        self.texts = []          # dict
        self.rings = []          # [cx, cy, r, vr, life, max_life, color, width]
        self.toasts = []         # [(text, sub), ...] 대기열
        self.toast_cur = None    # [text, sub, age]
        self.flash = 0.0         # 테두리 번쩍임 남은 시간
        self.flash_color = "#FFFFFF"

    def clear(self):
        self.particles.clear()
        self.texts.clear()
        self.rings.clear()
        self.toasts.clear()
        self.toast_cur = None
        self.flash = 0.0

    def active(self):
        return bool(self.particles or self.texts or self.rings or self.toast_cur
                    or self.toasts or self.flash > 0)

    # ---------------- 생성 ----------------
    def _add_particle(self, x, y, vx, vy, life, color, size, gravity=0.0):
        if len(self.particles) >= MAX_PARTICLES:
            self.particles.pop(0)
        self.particles.append([x, y, vx, vy, life, life, color, size, gravity])

    def burst_rows(self, rows, cell, th, per_row=12):
        """줄 삭제 파티클: 지워진 줄 위에서 사방으로 튀는 불꽃"""
        if not self.particles_on:
            return
        colors = th["COLORS"]
        for y in rows:
            for _ in range(per_row):
                x = random.uniform(0, WIDTH * cell)
                self._add_particle(x, (y + 0.5) * cell,
                                   random.uniform(-160, 160), random.uniform(-220, 60),
                                   random.uniform(0.45, 0.85), random.choice(colors),
                                   random.uniform(2, 4.5), 520)

    def burst_center(self, cell, n, colors, speed=420, life=1.0, gravity=300):
        cx, cy = WIDTH * cell / 2, HEIGHT * cell / 2
        for _ in range(n):
            a = random.uniform(0, 2 * math.pi)
            sp = random.uniform(speed * 0.3, speed)
            self._add_particle(cx, cy, math.cos(a) * sp, math.sin(a) * sp,
                               random.uniform(life * 0.6, life), random.choice(colors),
                               random.uniform(2.5, 5.5), gravity)

    def banner(self, text, color, size, dur, y_frac=0.32, pulse=True, rainbow=False):
        self.texts.append({"text": text, "color": color, "size": size, "dur": dur,
                           "age": 0.0, "y": y_frac, "pulse": pulse, "rainbow": rainbow})
        if len(self.texts) > 6:
            self.texts.pop(0)

    def toast(self, text, sub=""):
        self.toasts.append((text, sub))

    def combo(self, n, cell, th):
        """콤보 숫자: 높을수록 크고 화려해짐"""
        if not self.combo_on:
            return
        size = cell * (0.75 + 0.07 * min(n, 14))
        if n < 3:
            color, rainbow = th["C_TEXT"], False
        elif n < 6:
            color, rainbow = th["C_CYAN"], False
        elif n < 10:
            color, rainbow = th["C_PINK"], False
        else:
            color, rainbow = "#FFEA00", True
        self.banner(f"{n} COMBO", color, size, 0.8 + min(n, 12) * 0.03,
                    y_frac=0.40, rainbow=rainbow)
        if n >= 5 and self.particles_on:
            self.burst_center(cell, min(60, 8 + n * 3), RAINBOW if n >= 10 else th["COLORS"],
                              speed=260 + n * 15, life=0.8)

    def tetris(self, cell, th):
        self.banner("TETRIS!", "#FFFFFF", cell * 1.5, 1.2, y_frac=0.28, rainbow=True)
        self.flash = 0.45
        self.flash_color = th["C_CYAN"]
        if self.particles_on:
            self.burst_center(cell, 70, RAINBOW, speed=520, life=1.0)
            self.rings.append([WIDTH * cell / 2, HEIGHT * cell / 2, 10, 520, 0.7, 0.7,
                               th["C_CYAN"], 4])

    def tspin(self, text, cell, th):
        self.banner(text, th["C_CYAN"], cell * 0.9, 1.0, y_frac=0.22)
        self.flash = 0.3
        self.flash_color = th["C_PINK"]
        if self.particles_on:
            self.burst_center(cell, 30, [th["C_CYAN"], th["C_PINK"], "#FFFFFF"],
                              speed=360, life=0.7)

    def perfect(self, cell, th):
        """퍼펙트 클리어: 화면 전체에 퍼지는 링 + 색종이 + 큰 글자"""
        if not self.perfect_on:
            return
        w, h = WIDTH * cell, HEIGHT * cell
        self.banner("PERFECT CLEAR", "#FFFFFF", cell * 1.15, 2.4, y_frac=0.45, rainbow=True)
        self.flash = 0.8
        self.flash_color = "#FFEA00"
        for i in range(4):
            self.rings.append([w / 2, h / 2, 5, 420 + i * 120, 1.4 + i * 0.2, 1.4 + i * 0.2,
                               RAINBOW[(i * 2) % 7], 5])
        if self.particles_on:
            for _ in range(70):                      # 위에서 떨어지는 색종이
                self._add_particle(random.uniform(0, w), random.uniform(-h * 0.3, 0),
                                   random.uniform(-40, 40), random.uniform(60, 220),
                                   random.uniform(1.6, 2.6), random.choice(RAINBOW),
                                   random.uniform(3, 6), 90)
            self.burst_center(cell, 60, RAINBOW, speed=600, life=1.4)

    def record(self, cell, th):
        """스프린트 신기록 축하"""
        w, h = WIDTH * cell, HEIGHT * cell
        self.banner("NEW RECORD!", "#FFEA00", cell * 1.2, 3.2, y_frac=0.36, rainbow=True)
        self.flash = 1.0
        self.flash_color = "#FFEA00"
        self.rings.append([w / 2, h / 2, 5, 380, 1.6, 1.6, "#FFEA00", 5])
        for _ in range(90):
            self._add_particle(random.uniform(0, w), random.uniform(-h * 0.4, 0),
                               random.uniform(-50, 50), random.uniform(80, 260),
                               random.uniform(2.0, 3.2), random.choice(RAINBOW),
                               random.uniform(3, 6), 100)

    def on_outcome(self, o, cell, th):
        """줄 삭제/고정 결과(outcome)에 맞는 연출을 켠다"""
        if o["cleared"]:
            self.burst_rows(o["rows"], cell, th)
            if o["tspin"]:
                if self.combo_on:
                    names = ("", " SINGLE", " DOUBLE", " TRIPLE")
                    mini = "T-SPIN MINI" if o["tspin"] == 1 else "T-SPIN"
                    self.tspin(mini + names[min(o["cleared"], 3)] if o["tspin"] == 2
                               or o["cleared"] < 3 else mini, cell, th)
            elif o["cleared"] == 4 and self.combo_on:
                self.tetris(cell, th)
            if o["b2b"] and self.combo_on:
                self.banner("BACK-TO-BACK", th["C_PINK"], cell * 0.6, 1.0, y_frac=0.55,
                            pulse=False)
            if o["combo"] >= 1:
                self.combo(o["combo"], cell, th)
            if o["pc"]:
                self.perfect(cell, th)
        elif o["tspin"] and self.combo_on:
            self.tspin("T-SPIN" if o["tspin"] == 2 else "T-SPIN MINI", cell, th)

    # ---------------- 갱신 / 그리기 ----------------
    def tick(self, dt):
        dt = min(dt, 0.1)
        alive = []
        for p in self.particles:
            p[4] -= dt
            if p[4] > 0:
                p[3] += p[8] * dt
                p[0] += p[2] * dt
                p[1] += p[3] * dt
                alive.append(p)
        self.particles = alive
        for t in self.texts:
            t["age"] += dt
        self.texts = [t for t in self.texts if t["age"] < t["dur"]]
        for r in self.rings:
            r[4] -= dt
            r[2] += r[3] * dt
        self.rings = [r for r in self.rings if r[4] > 0]
        self.flash = max(0.0, self.flash - dt)
        if self.toast_cur is None and self.toasts:
            text, sub = self.toasts.pop(0)
            self.toast_cur = [text, sub, 0.0]
        if self.toast_cur is not None:
            self.toast_cur[2] += dt
            if self.toast_cur[2] > 3.2:
                self.toast_cur = None

    def draw(self, cv, cell, th):
        """연출 레이어만 지우고 다시 그림 (보드 전체를 다시 그리지 않음)"""
        cv.delete("fx")
        w, h = WIDTH * cell, HEIGHT * cell
        for r in self.rings:
            frac = max(0.0, r[4] / r[5])
            cv.create_oval(r[0] - r[2], r[1] - r[2], r[0] + r[2], r[1] + r[2],
                           outline=r[6], width=max(1, int(r[7] * frac)), tags="fx")
        for p in self.particles:
            s = p[7] * min(1.0, p[4] / p[5] * 1.5)
            cv.create_oval(p[0] - s, p[1] - s, p[0] + s, p[1] + s,
                           fill=p[6], outline="", tags="fx")
        if self.flash > 0:
            cv.create_rectangle(2, 2, w - 2, h - 2, outline=self.flash_color,
                                width=max(2, int(6 * min(1.0, self.flash * 2))), tags="fx")
        for t in self.texts:
            age = t["age"]
            size = t["size"]
            if t["pulse"]:
                size *= 1 + 0.35 * max(0.0, 1 - age / 0.25)
            if t["rainbow"]:
                color = RAINBOW[int(age * 12) % 7]
            else:
                color = t["color"]
            fade = t["dur"] - age
            if fade < 0.25:                          # 끝날 때 배경색과 섞어 사라지듯
                color = mix(color, th["C_BG"], round(1 - fade / 0.25, 2))
            y = h * t["y"] - min(age, 1.0) * cell * 0.4
            font = ("Arial", -max(8, int(size)), "bold")
            cv.create_text(w / 2 + 2, y + 2, text=t["text"], fill=th["C_BG"],
                           font=font, tags="fx")
            cv.create_text(w / 2, y, text=t["text"], fill=color, font=font, tags="fx")
        if self.toast_cur is not None:                # 업적 알림 (화면 위쪽)
            text, sub, age = self.toast_cur
            slide = min(1.0, age / 0.25) * min(1.0, (3.2 - age) / 0.25)
            y0 = -50 + 56 * max(0.0, slide)
            cv.create_rectangle(8, y0, w - 8, y0 + 46, fill=th["C_PANEL"],
                                outline=th["C_PINK"], width=2, tags="fx")
            cv.create_text(w / 2, y0 + 15, text="🏆 " + text, fill=th["C_CYAN"],
                           font=(FONT, max(9, int(cell * 0.38)), "bold"), tags="fx")
            cv.create_text(w / 2, y0 + 33, text=sub, fill=th["C_TEXT"],
                           font=(FONT, max(8, int(cell * 0.28))), tags="fx")


# ==========================================================
# 12. 도우미 위젯
# ==========================================================
class ScrollFrame(tk.Frame):
    """세로 스크롤이 되는 프레임 (목록이 길어도 화면이 깨지지 않게)"""

    def __init__(self, parent, bg):
        super().__init__(parent, bg=bg)
        self.canvas = tk.Canvas(self, bg=bg, highlightthickness=0)
        self.sb = tk.Scrollbar(self, orient="vertical", command=self.canvas.yview)
        self.inner = tk.Frame(self.canvas, bg=bg)
        self.inner.bind("<Configure>",
                        lambda e: self.canvas.configure(scrollregion=self.canvas.bbox("all")))
        self.win = self.canvas.create_window((0, 0), window=self.inner, anchor="nw")
        self.canvas.bind("<Configure>", lambda e: self.canvas.itemconfig(self.win, width=e.width))
        self.canvas.configure(yscrollcommand=self.sb.set)
        self.canvas.pack(side="left", fill="both", expand=True)
        self.sb.pack(side="right", fill="y")

    def _wheel(self, e):
        self.canvas.yview_scroll(-1 if e.delta > 0 else 1, "units")

    def _wheel_x11(self, e):                  # 리눅스(X11) 휠 = Button-4/5
        self.canvas.yview_scroll(-1 if e.num == 4 else 1, "units")

    def finish(self):
        """내용을 다 채운 뒤 호출 → 모든 하위 위젯에서 마우스 휠 스크롤"""
        def bind(w):
            w.bind("<MouseWheel>", self._wheel)
            w.bind("<Button-4>", self._wheel_x11)
            w.bind("<Button-5>", self._wheel_x11)
            for ch in w.winfo_children():
                bind(ch)
        bind(self)


# ==========================================================
# 13. 메인 게임 (UI / 타이머 / 입력)
# ==========================================================

# ==========================================================
# 유틸: Windows 작업표시줄 깜빡임 (대전 시작 알림)
# ==========================================================
def flash_window(root):
    """창이 비활성일 때 Windows 작업표시줄을 깜빡여 대전 시작을 알림 (비-Windows는 무시)."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        class FLASHWINFO(ctypes.Structure):
            _fields_ = [
                ("cbSize", ctypes.c_uint),
                ("hwnd", ctypes.c_void_p),
                ("dwFlags", ctypes.c_uint),
                ("uCount", ctypes.c_uint),
                ("dwTimeout", ctypes.c_uint),
            ]
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id()) or root.winfo_id()
        info = FLASHWINFO(ctypes.sizeof(FLASHWINFO), hwnd, 0x00000003 | 0x0000000C, 5, 0)
        ctypes.windll.user32.FlashWindowEx(ctypes.byref(info))
    except Exception:
        pass


# ==========================================================
# AI 대전: TetrisAI (순수 Python 휴리스틱) + AIVersusController
#   모바일 core_v5.8.js TetrisAI 와 5단계 난이도·파라미터·알고리즘 동일
#   step_ms ± jitter : 블록 1개당 생각+조작 시간 → PPS ≈ 1000 / step_ms
#   noise            : 평가값 무작위 흔들림 (판단 실수)
#   miss / miss_top  : miss 확률로 최선 대신 2~(miss_top+1)위 수를 고름 (조작 실수)
#   look             : 다음 블록 1개 내다보기 (0/1), look_top = 2수 탐색할 후보 수
#   hold             : 홀드 사용   style: 0 = 바로바로 줄 지우기, 1 = 우물+테트리스/B2B 공격형
#   spin             : T-스핀 (바닥에서 회전 넣기) 탐색
#   챔피언 전용      : style 2 = 아래 "챔피언 (style 2)" 탐색형 AI — beam × depth 빔 탐색,
#                      book = 오프너 북, pc_budget = 퍼펙트 클리어 탐색 노드 수
# 목표 PPS: 초급 0.59 / 중급 0.77 / 상급 1.18 / 마스터 1.92 / 챔피언 4.26 (챔피언 기존 유지: 1:1 APM ≈ 145, TSD ≈ 11/분)
# ==========================================================
TETRIS_AI_LEVELS = {
    "초급": {"step_ms": 1700, "jitter": 500, "noise": 1.0, "miss": 0.18, "miss_top": 4, "look": 0, "look_top": 0,
             "hold": 0, "style": 0, "greed": 0.0, "spin": 0},
    "중급": {"step_ms": 1300, "jitter": 320, "noise": 0.5, "miss": 0.14, "miss_top": 3, "look": 0, "look_top": 0,
             "hold": 0, "style": 0, "greed": 0.0, "spin": 0},
    "상급": {"step_ms": 850, "jitter": 160, "noise": 0.8, "miss": 0.06, "miss_top": 3, "look": 0, "look_top": 0,
             "hold": 1, "style": 1, "greed": 0.5, "spin": 0},
    "마스터": {"step_ms": 520, "jitter": 70, "noise": 0.2, "miss": 0.02, "miss_top": 3, "look": 1, "look_top": 8,
              "hold": 1, "style": 1, "greed": 1.0, "spin": 1},
    "챔피언": {"step_ms": 235, "jitter": 30, "noise": 0.0, "miss": 0.0, "miss_top": 0, "look": 1, "look_top": 10,
              "hold": 1, "style": 2, "greed": 1.3, "spin": 1, "beam": 10, "depth": 4, "book": 1, "pc_budget": 60},
}
AI_WELL = WIDTH - 1
AI_LEVEL_NAMES = ("초급", "중급", "상급", "마스터", "챔피언")      # AI 대전 난이도 (선택 화면 순서)


def _ai_rots():
    out = []
    for s in SHAPES:
        rots = [[row[:] for row in s]]
        for _ in range(3):
            rots.append([list(rr) for rr in zip(*rots[-1][::-1])])
        out.append(rots)
    return out


AI_ROTS = _ai_rots()


def _ai_collide(board, x, y, sh):
    for r, row in enumerate(sh):
        for c, v in enumerate(row):
            if v:
                nx, ny = x + c, y + r
                if nx < 0 or nx >= WIDTH or ny >= HEIGHT:
                    return True
                if ny >= 0 and board[ny][nx]:
                    return True
    return False


def _ai_blocked(board, x, y):
    return x < 0 or x >= WIDTH or y >= HEIGHT or (y >= 0 and board[y][x] != 0)


def _ai_tspin(board, x, y, rot, kick):
    """GameCore.detect_tspin 과 같은 규칙 (board = T 가 고정되기 전)"""
    filled = 0
    for cx, cy in ((0, 0), (2, 0), (0, 2), (2, 2)):
        if _ai_blocked(board, x + cx, y + cy):
            filled += 1
    if filled < 3:
        return 0
    fc = FRONT_CORNERS[rot]
    front = _ai_blocked(board, x + fc[0][0], y + fc[0][1]) and _ai_blocked(board, x + fc[1][0], y + fc[1][1])
    return 2 if (front or kick == 4) else 1


def _ai_moves(board, pi, spin):
    """블록 pi 의 모든 즉시낙하 착지 (+ T-스핀 회전 넣기) 목록"""
    res = []
    y0 = -1 if pi == 0 else 0
    nrot = 1 if pi == 3 else 4
    for r in range(nrot):
        sh = AI_ROTS[pi][r]
        for x in range(-2, WIDTH + 2):
            if _ai_collide(board, x, y0, sh):
                continue
            y = y0
            while not _ai_collide(board, x, y + 1, sh):
                y += 1
            res.append({"r": r, "x": x, "y": y, "px": x, "sh": sh, "spin": 0, "ts": 0})
            if spin and pi == 5:
                for dr in (1, -1):
                    nr = (r + dr + 4) % 4
                    sh2 = AI_ROTS[5][nr]
                    kx = ky = 0
                    ki = -1
                    for k, (dx, dy) in enumerate(JLSTZ_KICKS[(r, nr)]):
                        if not _ai_collide(board, x + dx, y - dy, sh2):
                            kx, ky, ki = x + dx, y - dy, k
                            break
                    if ki < 0 or not _ai_collide(board, kx, ky + 1, sh2):
                        continue
                    if _ai_tspin(board, kx, ky, nr, ki) == 2:
                        res.append({"r": r, "x": x, "y": ky, "px": kx, "sh": sh2, "spin": dr, "ts": 2})
    return res


def _ai_place(board, mv, pi):
    """board 사본에 수를 고정 → (새 보드, 지운 줄 수, 퍼펙트) 또는 None(블록 아웃)"""
    nb = [row[:] for row in board]
    for sy, row in enumerate(mv["sh"]):
        for sx, v in enumerate(row):
            if v:
                ny, nx = mv["y"] + sy, mv["px"] + sx
                if ny < 0:
                    return None
                if ny < HEIGHT and 0 <= nx < WIDTH:
                    nb[ny][nx] = pi + 1
    rem = [row for row in nb if not all(row)]
    cleared = HEIGHT - len(rem)
    rem = [[0] * WIDTH for _ in range(cleared)] + rem
    pc = cleared > 0 and not any(rem[HEIGHT - 1])
    return rem, cleared, pc


def _ai_attack(rules, cleared, ts, pc, combo, b2b):
    """GameCore._score 와 같은 공격 계산 → (공격, 콤보, b2b)"""
    if not cleared:
        return 0, -1, b2b
    if ts == 2:
        atk = cleared * rules["tspin_mult"]
    else:
        atk = rules["attack"][min(cleared, 4) - 1]
    difficult = ts > 0 or cleared == 4
    if difficult and b2b:
        atk += rules["b2b"]
    nc = combo + 1
    atk += round(COMBO_ATTACK[min(nc, len(COMBO_ATTACK) - 1)] * rules["combo_pct"] / 100.0)
    if pc:
        atk += rules["pc"]
    return atk, nc, difficult


def _ai_atk_term(cleared, atk, b2b, greed, b2b_w):
    """style 1: 공격 + 공격 없는 줄 지우기 감점 + B2B 유지"""
    v = atk * 1.8 - cleared * 1.0 * greed
    if cleared and atk == 0:
        v -= 1.2 * greed * cleared
    if b2b:
        v += b2b_w
    return v


def _ai_tslot(board, hs):
    """T-스핀 자리(아래를 향한 T 가 들어갈 홈 + 한쪽 지붕) 중 가장 좋은 것: 2줄 완성 1.0 / 1줄 0.4 / 진행도"""
    best = 0
    for x in range(1, WIDTH - 1):
        y = HEIGHT - hs[x] - 2          # T 의 가로 3칸 줄 (그 아래 (x, y+1) 이 홈 바닥)
        if y < 1:
            continue
        if not board[y + 1][x - 1] or not board[y + 1][x + 1] or board[y][x - 1] or board[y][x + 1]:
            continue
        lo = board[y - 1][x - 1] != 0
        ro = board[y - 1][x + 1] != 0
        if lo == ro:                     # 지붕은 정확히 한쪽
            continue
        if (hs[x + 1] if lo else hs[x - 1]) != HEIGHT - y - 1:     # 반대쪽은 열려 있어야
            continue
        f0 = 0
        f1 = 0
        for c in range(WIDTH):
            if board[y][c]:
                f0 += 1
            if board[y + 1][c]:
                f1 += 1
        v = 1.0 if (f0 == WIDTH - 3 and f1 == WIDTH - 1) else (0.4 if f1 == WIDTH - 1 else 0.0)
        v += 0.3 * (f0 + f1) / (2 * WIDTH - 4)
        if v > best:
            best = v
    return best


# ----------------------------------------------------------
# 챔피언 (style 2) — 세계 상위권 플레이 방식을 흉내 낸 탐색형 AI (모바일 core_v5.8.js 와 같은 정수 연산)
#   · 평가식: Cold Clear(MinusKelvin) 기본 가중치 구조 — 높이/요철/행 전환/구멍(덮인 칸)/우물 +
#     T-스핀 자리(가상의 T 를 넣어 지운 뒤 나머지 판을 평가), B2B 유지, 콤보, 퍼펙트 클리어, T 낭비 감점
#   · 빔 탐색: 현재 블록 + 홀드 + NEXT 3개, 폭 beam × 깊이 depth
#   · 오프너 북(harddrop.com wiki): PCO(퍼펙트 클리어 오프너, I 세로/I 홀드), TKI-3(개막 TSD), MKO 쌓기
#   · 낮은 판에서는 퍼펙트 클리어 탐색(PC solver, 하드드롭+T-스핀만)
#   · 방해줄: 대기 중인 줄은 탐색 안에서 실제로 밀어 올려 보고(구멍 = 가장 낮은 열), 상쇄를 계산
# ----------------------------------------------------------
PRO_FULL = (1 << WIDTH) - 1
PRO_POP = [bin(i).count("1") for i in range(4096)]
PRO_W = {
    "b2b": 52, "bump": -24, "bump_sq": -7, "row_tr": -5, "height": -39, "top_half": -150, "top_quarter": -511,
    "jeopardy": -11, "cavity": -173, "cavity_sq": -3, "overhang": -34, "overhang_sq": -1, "covered": -17,
    "covered_sq": -1, "tslot": (8, 148, 192, 407), "well_depth": 57, "max_well": 6,
    "well_col": (20, 23, 20, 50, 59, 21, 59, 10, -10, 24),
    "wasted_t": -152, "b2b_clear": 104, "clear": (0, -200, -150, -100, 390), "tspin": (0, 121, 410, 602),
    "pc": 999, "combo": 150, "atk": 0, "death": -100000,
}


def _pro_piece(sh):
    rows, cols = [], []
    for r, line in enumerate(sh):
        m = 0
        for c, v in enumerate(line):
            if v:
                m |= 1 << c
        if m:
            rows.append((r, m))
    for c in range(len(sh[0])):
        lo = -1
        for r in range(len(sh)):
            if sh[r][c]:
                lo = r
        if lo >= 0:
            cols.append((c, lo))
    minc, maxc = cols[0][0], cols[-1][0]
    # 가능한 x 마다 미리 밀어 둔 줄 마스크: {x: ((dy, mask), ...)}
    sx = {}
    for x in range(-minc, WIDTH - maxc):
        sx[x] = tuple((dy, (m << x) if x >= 0 else (m >> -x)) for dy, m in rows)
    return {"rows": rows, "cols": cols, "minc": minc, "maxc": maxc, "sx": sx}


PRO_P = [[_pro_piece(sh) for sh in rots] for rots in AI_ROTS]
PRO_KICKS = {k: tuple(tuple(v) for v in vv) for k, vv in JLSTZ_KICKS.items()}


PRO_COLS = [tuple(x for x in range(WIDTH) if (m >> x) & 1) for m in range(1 << WIDTH)]


def _pro_bits(board):
    out = []
    for row in board:
        m = 0
        for x in range(WIDTH):
            if row[x]:
                m |= 1 << x
        out.append(m)
    return out


def _pro_tops(b):
    """각 열의 첫 블록 행 (빈 열 = HEIGHT)"""
    t = [HEIGHT] * WIDTH
    seen = 0
    cols = PRO_COLS
    for y in range(HEIGHT):
        n = b[y] & ~seen
        if n:
            for x in cols[n]:
                t[x] = y
            seen |= n
            if seen == PRO_FULL:
                break
    return t


def _pro_collide(b, p, x, y):
    sx = p["sx"].get(x)
    if sx is None:
        return True
    for dy, m in sx:
        yy = y + dy
        if yy >= HEIGHT:
            return True
        if yy >= 0 and b[yy] & m:
            return True
    return False


def _pro_filled(b, x, y):
    return x < 0 or x >= WIDTH or y >= HEIGHT or (y >= 0 and (b[y] >> x) & 1 == 1)


def _pro_tspin(b, x, y, rot, kick):
    filled = ((_pro_filled(b, x, y) + _pro_filled(b, x + 2, y)) + _pro_filled(b, x, y + 2)) + _pro_filled(b, x + 2, y + 2)
    if filled < 3:
        return 0
    fc = FRONT_CORNERS[rot]
    front = _pro_filled(b, x + fc[0][0], y + fc[0][1]) and _pro_filled(b, x + fc[1][0], y + fc[1][1])
    return 2 if (front or kick == 4) else 1


def _pro_drop(tops, p, x, y0):
    """하드 드롭 착지 행 (열 꼭대기 기준), 나올 수 없으면 -99"""
    y = HEIGHT
    for c, lo in p["cols"]:
        v = tops[x + c] - 1 - lo
        if v < y:
            y = v
    return -99 if y < y0 else y


def _pro_moves(b, tops, pi, spin):
    """하드 드롭 착지 (+ T-스핀 회전) 전부 → [(r, x, y, px, nr, spin, ts)]"""
    res = []
    y0 = -1 if pi == 0 else 0
    for r in range(1 if pi == 3 else 4):
        p = PRO_P[pi][r]
        cols = p["cols"]
        for x in range(-p["minc"], WIDTH - p["maxc"]):
            y = HEIGHT
            for c, lo in cols:
                v = tops[x + c] - 1 - lo
                if v < y:
                    y = v
            if y < y0:
                continue
            res.append((r, x, y, x, r, 0, 0))
            if spin and pi == 5:
                for d in (1, -1):
                    nr = (r + d) % 4
                    p2 = PRO_P[5][nr]
                    ki = -1
                    kx = ky = 0
                    for k, (dx, dy) in enumerate(PRO_KICKS[(r, nr)]):
                        if not _pro_collide(b, p2, x + dx, y - dy):
                            kx, ky, ki = x + dx, y - dy, k
                            break
                    if ki < 0 or not _pro_collide(b, p2, kx, ky + 1):
                        continue
                    if _pro_tspin(b, kx, ky, nr, ki) == 2:
                        res.append((r, x, ky, kx, nr, d, 2))
    return res


def _pro_place(b, mv, pi):
    """고정 → (판, 지운 줄, 퍼펙트) 또는 None (lock-out)"""
    nb = b[:]
    y = mv[2]
    for dy, m in PRO_P[pi][mv[4]]["sx"][mv[3]]:
        yy = y + dy
        if yy < 0:
            return None
        nb[yy] |= m
    cleared = nb.count(PRO_FULL)
    if cleared:
        nb = [0] * cleared + [r for r in nb if r != PRO_FULL]
    return nb, cleared, cleared > 0 and nb[HEIGHT - 1] == 0


def _pro_reach_spin(b, tops, nr, px, py):
    """T 가 (하드 드롭 → 회전 1번) 으로 (nr, px, py) 에 들어갈 수 있나 → 킥 번호 또는 -1"""
    p2 = PRO_P[5][nr]
    for d in (1, -1):
        r = (nr - d) % 4
        p = PRO_P[5][r]
        kicks = PRO_KICKS[(r, nr)]
        for k in range(len(kicks)):
            sx = px - kicks[k][0]
            sy = py + kicks[k][1]
            if sx + p["minc"] < 0 or sx + p["maxc"] >= WIDTH:
                continue
            if _pro_drop(tops, p, sx, 0) != sy:
                continue
            ok = True
            for j in range(k):
                if not _pro_collide(b, p2, sx + kicks[j][0], sy - kicks[j][1]):
                    ok = False
                    break
            if ok:
                return k
    return -1


_PRO_REACH = {}


def _pro_find_slot(b, tops):
    """들어갈 수 있는 가장 좋은 T-스핀 자리 (TSD/TST/STSD…) → (줄 수, 가상 T 를 넣고 지운 판) 또는 None"""
    best = None
    for x in range(1, WIDTH - 1):
        tx = tops[x]
        yc = tx - 2                         # T 중심 행 (맨 아래 칸 = (x, yc + 1))
        if yc < 1 or tops[x - 1] >= tx or tops[x + 1] >= tx:   # 양옆이 더 높은 구덩이만
            continue
        px, py = x - 1, yc - 1
        for nr in (1, 2, 3):
            sx = PRO_P[5][nr]["sx"][px]
            okc = True
            for dy, m in sx:
                if b[py + dy] & m:
                    okc = False
                    break
            if not okc:
                continue
            n = 0
            for dy, m in sx:
                if (b[py + dy] | m) == PRO_FULL:
                    n += 1
            if n == 0 or (best is not None and n <= best[0]):
                continue
            r0, r2 = b[py] >> px, b[py + 2] >> px   # 네 모서리 중 3칸 이상 (판 안쪽이라 비트로 바로)
            if (r0 & 1) + ((r0 >> 2) & 1) + (r2 & 1) + ((r2 >> 2) & 1) < 3:
                continue
            rk = (nr, px, py, tuple(tops[max(0, px - 1):px + 4]), tuple(b[max(0, py - 4):py + 7]))
            k = _PRO_REACH.get(rk)               # 결과는 이 주변 칸들로만 정해짐 → 같은 수 계산 안에서 재사용 (속도용)
            if k is None:
                k = _PRO_REACH[rk] = _pro_reach_spin(b, tops, nr, px, py)
            if k < 0 or _pro_tspin(b, px, py, nr, k) != 2:
                continue
            best = (n, nr, px, py)
    if best is None:
        return None
    return best[0], _pro_place(b, (0, 0, best[3], best[2], best[1], 0, 0), 5)[0]


def _pro_eval(b, inc):
    """판 가치 (정수, Cold Clear 방식). inc = 아직 대기 중인 방해줄"""
    W = PRO_W
    v = 0
    tops = _pro_tops(b)
    for _ in range(2):                      # T-스핀 자리: 가상으로 채워 지운 뒤 남은 판을 평가
        s = _pro_find_slot(b, tops)
        if s is None:
            break
        v += W["tslot"][s[0]]
        b = s[1]
        tops = _pro_tops(b)
        if s[0] < 2:
            break
    h = [HEIGHT - t for t in tops]
    top = min(tops)
    max_h = HEIGHT - top
    well = tops.index(max(tops))
    depth = 0
    wm = PRO_FULL ^ (1 << well)
    y = tops[well] - 1
    while y >= 0 and b[y] == wm:
        depth += 1
        y -= 1
    v += W["well_depth"] * min(depth, W["max_well"]) + W["well_col"][well]
    bump = bump_sq = 0
    prev = 1 if well == 0 else 0
    for i in range(1, WIDTH):
        if i == well:
            continue
        d = h[prev] - h[i]
        if d < 0:
            d = -d
        bump += d
        bump_sq += d * d
        prev = i
    v += W["bump"] * bump + W["bump_sq"] * bump_sq
    trans = above = cav = ovh = cov = cov_sq = 0
    pop = PRO_POP
    wall = 1 | (1 << (WIDTH + 1))
    for ry in range(top, HEIGHT):
        row = b[ry]
        e = (row << 1) | wall
        trans += pop[(e ^ (e >> 1)) & 2047]
        holes = above & ~row
        above |= row
        if holes:
            for hx in PRO_COLS[holes]:
                if (hx > 0 and tops[hx - 1] > ry) or (hx < WIDTH - 1 and tops[hx + 1] > ry):
                    ovh += 1
                else:
                    cav += 1
                c = ry - tops[hx]
                if c > 6:
                    c = 6
                cov += c
                cov_sq += c * c
    v += (W["row_tr"] * trans + W["cavity"] * cav + W["cavity_sq"] * cav * cav + W["overhang"] * ovh
          + W["overhang_sq"] * ovh * ovh + W["covered"] * cov + W["covered_sq"] * cov_sq)
    hh = max_h + inc
    v += (W["height"] * hh + W["top_half"] * max(0, hh - 10) + W["top_quarter"] * max(0, hh - 15)
          + W["jeopardy"] * inc)
    return v


def _pro_garbage(b, n):
    """방해줄 n 줄 밀어 올리기 (구멍 = 가장 낮은 열) → 새 판 또는 None (꼭대기 넘침)"""
    tops = _pro_tops(b)
    hole = 0
    for x in range(1, WIDTH):
        if tops[x] > tops[hole]:
            hole = x
    for i in range(n):
        if b[i]:
            return None
    return b[n:] + [PRO_FULL ^ (1 << hole)] * n


def _pro_reward(rules, cleared, pc, ts, pi, b2b, combo, atk):
    """한 수의 보상 (Cold Clear 의 acc 부분)"""
    W = PRO_W
    v = 0
    if pc:
        v += W["pc"]
    elif ts == 2:
        v += W["tspin"][min(cleared, 3)]
    else:
        v += W["clear"][cleared]
    if cleared and b2b and (ts == 2 or cleared == 4):
        v += W["b2b_clear"]
    if cleared:
        v += W["combo"] * round(COMBO_ATTACK[min(combo, len(COMBO_ATTACK) - 1)] * rules["combo_pct"] / 100.0)
    if pi == 5 and ts != 2:
        v += W["wasted_t"]
    return v + W["atk"] * atk


def _pro_opts(cur, hold, qi, queue, can_hold):
    """탐색 노드에서 쓸 블록: [(pi, 새 홀드, 다음 현재 블록, 다음 qi, 홀드했나)]"""
    nq = len(queue)
    o = [(cur, hold, queue[qi] if qi < nq else -1, qi + 1, False)]
    if can_hold:
        if hold == -1:
            if qi < nq:
                o.append((queue[qi], cur, queue[qi + 1] if qi + 1 < nq else -1, qi + 2, True))
        elif hold != cur:
            o.append((hold, cur, queue[qi] if qi < nq else -1, qi + 1, True))
    return o


def _pro_beam(b0, cur, hold, queue, can_hold, combo, b2b, inc, rules, spin, width, depth):
    """현재 + 홀드 + NEXT 빔 탐색 → {"hold","rot","x","spin"} 또는 None"""
    W = PRO_W
    max_g = rules["max_garbage"]
    w_b2b = W["b2b"]
    w_waste = W["wasted_t"] + W["clear"][0]
    # 노드: [v, b, cur, hold, qi, combo, b2b, inc, acc, root]
    level = [[0, b0, cur, hold, 0, combo, b2b, inc, 0, None]]
    memo = {}                               # 같은 판 평가 재사용 (홀드 순서만 다른 수순 등)
    _PRO_REACH.clear()
    for d in range(depth):
        kids = []
        for nd in level:
            if nd[2] < 0:
                kids.append(nd)
                continue
            nb0 = nd[1]
            tops = _pro_tops(nb0)
            ncombo, nb2b, ninc, nacc = nd[5], nd[6], nd[7], nd[8]
            for pi, nhold, ncur, nqi, held in _pro_opts(nd[2], nd[3], nd[4], queue, d > 0 or can_hold):
                for mv in _pro_moves(nb0, tops, pi, spin):
                    pl = _pro_place(nb0, mv, pi)
                    if pl is None:
                        continue
                    nb, cl, pc = pl
                    ts = mv[6]
                    if cl:
                        atk, cmb, bb = _ai_attack(rules, cl, ts, pc, ncombo, nb2b)
                        acc = nacc + _pro_reward(rules, cl, pc, ts, pi, nb2b, cmb, atk)
                        inc2 = ninc - atk
                        if inc2 < 0:
                            inc2 = 0
                    else:                       # 안 지우는 수 (대부분): _ai_attack / _pro_reward 의 빠른 길
                        cmb, bb, inc2 = -1, nb2b, ninc
                        acc = nacc + w_waste if (pi == 5 and ts != 2) else nacc
                    if not cl and inc2 > 0:
                        g = min(inc2, max_g)
                        gb = _pro_garbage(nb, g)
                        inc2 -= g
                        if gb is not None:
                            nb = gb
                        else:
                            acc += W["death"]
                    if mv[2] < 1 and pi != 0:
                        acc += W["death"]
                    root = nd[9] or {"hold": held, "rot": mv[0], "x": mv[1], "spin": mv[5]}
                    tb = tuple(nb)
                    ev = memo.get((tb, inc2))
                    if ev is None:
                        ev = memo[(tb, inc2)] = _pro_eval(nb, inc2)
                    kids.append([acc + ev + (w_b2b if bb else 0), nb, ncur, nhold, nqi, cmb, bb, inc2, acc, root, tb])
        if not kids:
            break
        kids.sort(key=lambda k: -k[0])
        seen = set()
        nxt = []
        for k in kids:
            key = (k[10], k[3], k[2]) if len(k) > 10 else (tuple(k[1]), k[3], k[2])
            if key in seen:
                continue
            seen.add(key)
            nxt.append(k)
            if len(nxt) >= width:
                break
        level = nxt
    return level[0][9] if level and level[0][9] else None


PRO_IKICKS = {k: tuple(tuple(v) for v in vv) for k, vv in I_KICKS.items()}


def _pro_moves_all(b, tops, pi):
    """PC 탐색용: 하드 드롭 + 떨어진 뒤 회전 1번 (S/Z/J/L/I/T 스핀, GameCore 와 같은 킥)"""
    res = _pro_moves(b, tops, pi, False)
    if pi == 3:
        return res
    table = PRO_IKICKS if pi == 0 else PRO_KICKS
    y0 = -1 if pi == 0 else 0
    for m in res[:]:
        r, x, y = m[0], m[1], m[2]
        for d in (1, -1):
            nr = (r + d) % 4
            p2 = PRO_P[pi][nr]
            ki = -1
            kx = ky = 0
            for k, (dx, dy) in enumerate(table[(r, nr)]):
                if not _pro_collide(b, p2, x + dx, y - dy):
                    kx, ky, ki = x + dx, y - dy, k
                    break
            if ki < 0:
                continue
            while not _pro_collide(b, p2, kx, ky + 1):
                ky += 1
            if _pro_drop(tops, p2, kx, y0) == ky:      # 그냥 떨어뜨려도 되는 자리
                continue
            res.append((r, x, ky, kx, nr, d, 0))
    return res


def _pro_covered(b, left):
    """아래 left 줄에서 위가 막힌 빈칸 수"""
    above = n = 0
    for y in range(HEIGHT):
        if y >= HEIGHT - left:
            n += PRO_POP[above & ~b[y] & PRO_FULL]
        above |= b[y]
    return n


def _pro_pc(b, cur, hold, queue, can_hold, spin, budget):
    """낮은 판에서 퍼펙트 클리어 탐색 (하드드롭 + 회전 1번 스핀) → {"hold","rot","x","spin"} 또는 None"""
    filled = sum(PRO_POP[r] for r in b)
    tops0 = _pro_tops(b)
    max_h = HEIGHT - min(tops0)
    if not filled or max_h > 4:
        return None
    rows = -1
    for hgt in range(max(2, max_h), 5):
        need = WIDTH * hgt - filled
        if need % 4 == 0 and need // 4 <= len(queue) + 1 + (1 if hold >= 0 else 0):
            rows = hgt
            break
    if rows < 0:
        return None
    cnt = [0]

    def dfs(bb, cur2, hold2, qi, left, can_h):
        if cur2 < 0 or cnt[0] >= budget:
            return None
        cnt[0] += 1
        tops = _pro_tops(bb)
        lim = HEIGHT - left
        cov0 = _pro_covered(bb, left)
        for pi, nhold, ncur, nqi, held in _pro_opts(cur2, hold2, qi, queue, can_h):
            top_dy = PRO_P[pi]
            for mv in (_pro_moves_all(bb, tops, pi) if spin else _pro_moves(bb, tops, pi, False)):
                if mv[2] + top_dy[mv[4]]["rows"][0][0] < lim:
                    continue
                pl = _pro_place(bb, mv, pi)
                if pl is None:
                    continue
                mine = {"hold": held, "rot": mv[0], "x": mv[1], "spin": mv[5]}
                if pl[2]:
                    return mine
                left2 = left - pl[1]
                nb = pl[0]
                if _pro_covered(nb, left2) > cov0:          # 새 칸을 묻지 않음
                    continue
                if dfs(nb, ncur, nhold, nqi, left2, True):
                    return mine
        return None

    return dfs(b, cur, hold, 0, rows, can_hold)


# ---- 오프너 북 (harddrop.com wiki 그림; 오프너가 말하는 대로 T/I 는 홀드에 보관) ----
PRO_BOOK_SRC = (
    (0, ("LLL.....SS", "LOO....SST", "JOO...ZZTT", "JJJ....ZZT")),       # PCO (I 홀드)
    (-1, ("LLLI....SS", "LOOI...SST", "JOOI..ZZTT", "JJJI...ZZT")),      # PCO (I 세로)
    (5, ("L..ZZ.S...", "L...ZZSSOO", "LL.IIIISOO")),                     # TKI-3 (첫 T 로 TSD)
    (5, ("S.....Z..I", "SS...ZZ..I", "JS...ZLOOI", "JJJ.LLLOOI")),       # MKO 쌓기
)


def _pro_build_book():
    letters = "IJLOSTZ"
    mir = {"I": "I", "J": "L", "L": "J", "O": "O", "S": "Z", "T": "T", "Z": "S"}
    out = []
    for keep, src in PRO_BOOK_SRC:
        for m in range(2):
            rows = ["".join(mir.get(ch, ch) for ch in reversed(r)) for r in src] if m else list(src)
            y0 = HEIGHT - len(rows)
            allm = [0] * HEIGHT
            pcs = []
            for li in range(7):
                cells = [(x, y0 + ry) for ry, r in enumerate(rows) for x in range(WIDTH) if r[x] == letters[li]]
                if not cells:
                    continue
                mask = [0] * HEIGHT
                for cx, cy in cells:
                    mask[cy] |= 1 << cx
                    allm[cy] |= 1 << cx
                found = None
                for r in range(1 if li == 3 else 4):
                    p = PRO_P[li][r]
                    for px in range(-p["minc"], WIDTH - p["maxc"]):
                        for py in range(-1, HEIGHT):
                            ok = True
                            for dy, mm in p["sx"][px]:
                                yy = py + dy
                                if yy < 0 or yy >= HEIGHT or mask[yy] != mm:
                                    ok = False
                                    break
                            if ok and sum(PRO_POP[v] for v in mask) == 4:
                                found = {"pi": li, "r": r, "px": px, "py": py, "mask": mask, "cells": cells}
                                break
                        if found:
                            break
                    if found:
                        break
                if not found:
                    raise ValueError("opener book: piece " + letters[li])
                pcs.append(found)
            out.append({"keep": keep, "all": allm, "pcs": pcs})
    return out


PRO_BOOK = _pro_build_book()


def _pro_book_fit(bk, b, placed, pi):
    """지금 정확히 그 자리에 떨어지고 남은 칸들의 하늘을 막지 않는, 아직 안 놓은 오프너 블록 번호 (없으면 -1)"""
    if pi < 0:
        return -1
    tops = _pro_tops(b)
    pcs = bk["pcs"]
    for i, q in enumerate(pcs):
        if placed[i] or q["pi"] != pi:
            continue
        if _pro_drop(tops, PRO_P[pi][q["r"]], q["px"], -1 if pi == 0 else 0) != q["py"]:
            continue
        ok = True
        for j, q2 in enumerate(pcs):
            if placed[j] or j == i:
                continue
            for cx, cy in q2["cells"]:
                for yy in range(cy):
                    if ((b[yy] | q["mask"][yy]) >> cx) & 1:
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                break
        if ok:
            return i
    return -1


def _pro_book_run(bk, b, placed, cur, hold, qi, queue, can_hold):
    """아는 블록들로 욕심껏 미리 놓아 봄 → 첫 수, 막히면 None"""
    first = None
    nq = len(queue)
    while cur >= 0:
        held = False
        i = _pro_book_fit(bk, b, placed, cur)
        if i >= 0:
            ncur, nhold, nqi = (queue[qi] if qi < nq else -1), hold, qi + 1
        elif can_hold and hold == -1 and qi < nq and _pro_book_fit(bk, b, placed, queue[qi]) >= 0:
            i = _pro_book_fit(bk, b, placed, queue[qi])
            held = True
            ncur, nhold, nqi = (queue[qi + 1] if qi + 1 < nq else -1), cur, qi + 2
        elif can_hold and hold >= 0 and hold != cur and _pro_book_fit(bk, b, placed, hold) >= 0:
            i = _pro_book_fit(bk, b, placed, hold)
            held = True
            ncur, nhold, nqi = (queue[qi] if qi < nq else -1), cur, qi + 1
        else:
            return None
        q = bk["pcs"][i]
        if first is None:
            first = {"hold": held, "rot": q["r"], "x": q["px"], "spin": 0}
        for y in range(HEIGHT):
            b[y] |= q["mask"][y]
        placed[i] = True
        if all(placed):
            return first
        cur, hold, qi, can_hold = ncur, nhold, nqi, True
    return first


def _pro_book(b, cur, hold, queue, can_hold):
    """오프너 북 수 (상태 없음: 판을 보고 어디까지 왔는지 판단) → {"hold","rot","x","spin"} 또는 None"""
    for bk in PRO_BOOK:
        allm = bk["all"]
        if any(b[y] & ~allm[y] for y in range(HEIGHT)):
            continue
        placed = []
        ok = True
        left = 0
        for q in bk["pcs"]:
            n = 0
            for cx, cy in q["cells"]:
                n += (b[cy] >> cx) & 1
            if n != 0 and n != 4:
                ok = False
                break
            placed.append(n == 4)
            if n == 0:
                left += 1
        if not ok or not left:
            continue
        first = _pro_book_run(bk, b[:], placed, cur, hold, 0, queue, can_hold)
        if first:
            return first
    return None


class TetrisAI:
    """5단계 테트리스 AI: 현재(+홀드) 블록의 모든 착지를 평가, 상급↑ 는 다음 블록까지 2수 탐색."""

    def __init__(self, level="중급", seed=None):
        self.level = level if level in TETRIS_AI_LEVELS else "중급"
        # 인스턴스 사본: 수마다 step_ms 를 ± jitter 로 다시 뽑음 (컨트롤러가 cfg["step_ms"] 를 읽음)
        self.cfg = dict(TETRIS_AI_LEVELS[self.level])
        self.base_ms = self.cfg["step_ms"]
        self.rng = random.Random(seed)

    @staticmethod
    def _eval_board(board, cleared):
        """style 0 (초급): PC v5.8 평가식 그대로 — 줄을 보이는 대로 지움"""
        heights = []
        holes = 0
        for x in range(WIDTH):
            top = HEIGHT
            seen = False
            for y in range(HEIGHT):
                if board[y][x]:
                    if not seen:
                        top = y
                        seen = True
                elif seen:
                    holes += 1
            heights.append(HEIGHT - top)
        agg_h = sum(heights)
        bump = sum(abs(heights[i] - heights[i + 1]) for i in range(WIDTH - 1))
        clear_bonus = (0.0, 0.76, 1.8, 3.2, 5.5)[min(4, cleared)]
        return clear_bonus - agg_h * 0.51 - holes * 0.82 - bump * 0.18

    @staticmethod
    def _eval_board2(board, incoming, tslot_w=0):
        """style 1 (중급↑): 오른쪽 우물을 비워 두고 테트리스·T-스핀·B2B 로 공격 (tslot_w > 0: T-스핀 자리 만들기)"""
        hs = []
        holes = 0
        for x in range(WIDTH):
            top = HEIGHT
            for y in range(HEIGHT):
                if board[y][x]:
                    top = y
                    break
            hs.append(HEIGHT - top)
            for y2 in range(top + 1, HEIGHT):
                if not board[y2][x]:
                    holes += 1
        hole_rows = 0
        for ry in range(HEIGHT):
            for rx in range(WIDTH):
                if not board[ry][rx] and hs[rx] > HEIGHT - ry:
                    hole_rows += 1
                    break
        agg_h = 0
        max_h = 0
        bump = 0
        min_o = HEIGHT
        for i in range(WIDTH):
            agg_h += hs[i]
            if hs[i] > max_h:
                max_h = hs[i]
            if i < AI_WELL and hs[i] < min_o:
                min_o = hs[i]
            if i + 1 < AI_WELL:
                bump += abs(hs[i] - hs[i + 1])
        # 우물 칸(AI_WELL) 말고 다른 곳에 깊게 파인 골짜기 (양옆 벽은 높은 것으로 취급)
        wells = 0
        for w in range(AI_WELL):
            lh = hs[w - 1] if w > 0 else HEIGHT
            rh = hs[w + 1] if w + 1 < AI_WELL else HEIGHT
            d = min(lh, rh) - hs[w]
            if d > 1:
                wells += d * (d - 1) / 2
        well_fill = max(0, hs[AI_WELL] - min_o)
        depth = min(4, min_o - hs[AI_WELL])
        danger = max(0, max_h + min(incoming, 10) - 8)
        v = (-agg_h * 0.08 - holes * 1.6 - hole_rows * 1.4 - bump * 0.26 - wells * 0.3 - well_fill * 1.1
             + max(0, depth) * 0.25 - danger * danger * 0.45)
        if tslot_w > 0 and danger == 0:
            v += tslot_w * _ai_tslot(board, hs)
        return v

    def plan(self, core):
        """다음 수 결정 → {"hold", "rot", "x", "spin"} 또는 None"""
        cfg = self.cfg
        if cfg["style"] == 2:
            pro = self._plan_pro(core)
            if cfg["jitter"] > 0:
                self.cfg["step_ms"] = int(math.floor(self.base_ms + self.rng.uniform(-cfg["jitter"], cfg["jitter"]) + 0.5))
            return pro
        rules = getattr(core, "rules", None) or DEFAULT_RULES
        limits = getattr(core, "limits", None) or {}
        spin = bool(cfg["spin"]) and not limits.get("no_tspin")
        incoming = core.incoming or 0
        b2b_w = cfg.get("b2b_w") or 0.6
        tslot_w = cfg.get("tslot") or 0
        inc_w = cfg.get("inc_w") or 0
        opts = [{"hold": False, "pi": core.piece_index, "nxt": core.queue[0]}]
        if cfg["hold"] and not limits.get("no_hold") and not core.hold_used:
            if core.hold_index is None:
                if core.queue[0] != core.piece_index:
                    opts.append({"hold": True, "pi": core.queue[0], "nxt": core.queue[1]})
            elif core.hold_index != core.piece_index:
                opts.append({"hold": True, "pi": core.hold_index, "nxt": core.queue[0]})
        cands = []
        for o in opts:
            for mv in _ai_moves(core.board, o["pi"], spin):
                pl = _ai_place(core.board, mv, o["pi"])
                if pl is None:
                    continue
                a = None
                if cfg["style"] == 0:
                    v = self._eval_board(pl[0], pl[1])
                else:
                    a = _ai_attack(rules, pl[1], mv["ts"], pl[2], core.combo, core.b2b)
                    v = (_ai_atk_term(pl[1], a[0], a[2], cfg["greed"], b2b_w)
                         + self._eval_board2(pl[0], max(0, incoming - a[0]), tslot_w))
                    if not pl[1] and inc_w:
                        v -= min(incoming, rules["max_garbage"]) * inc_w
                if o["hold"]:
                    v -= 0.05
                cands.append({"o": o, "mv": mv, "pl": pl, "a": a, "v": v})
        if not cands:
            return None
        if cfg["look"]:
            cands.sort(key=lambda c: -c["v"])
            cands = cands[:cfg["look_top"]]
            for c in cands:
                pl, a = c["pl"], c["a"]
                inc2 = max(0, incoming - (a[0] if a else 0))
                t1 = 0 if cfg["style"] == 0 else _ai_atk_term(pl[1], a[0], a[2], cfg["greed"], b2b_w)
                best2 = None
                nxt = c["o"]["nxt"]
                for mv2 in _ai_moves(pl[0], nxt, spin):
                    pl2 = _ai_place(pl[0], mv2, nxt)
                    if pl2 is None:
                        continue
                    if cfg["style"] == 0:
                        v2 = self._eval_board(pl2[0], pl2[1])
                    else:
                        a2 = _ai_attack(rules, pl2[1], mv2["ts"], pl2[2], a[1], a[2])
                        v2 = (_ai_atk_term(pl2[1], a2[0], a2[2], cfg["greed"], b2b_w)
                              + self._eval_board2(pl2[0], max(0, inc2 - a2[0]), tslot_w))
                        if not pl2[1] and inc_w:
                            v2 -= min(inc2, rules["max_garbage"]) * inc_w
                    if best2 is None or v2 > best2:
                        best2 = v2
                c["v"] = t1 + (-1000 if best2 is None else best2) - (0.05 if c["o"]["hold"] else 0)
        if cfg["noise"] > 0:
            for c in cands:
                c["v"] += self.rng.uniform(-cfg["noise"], cfg["noise"])
        cands.sort(key=lambda c: -c["v"])
        pick = cands[0]
        if cfg["miss"] > 0 and len(cands) > 1 and self.rng.random() < cfg["miss"]:
            pick = cands[1 + int(self.rng.random() * min(cfg["miss_top"], len(cands) - 1))]
        if cfg["jitter"] > 0:
            self.cfg["step_ms"] = int(math.floor(self.base_ms + self.rng.uniform(-cfg["jitter"], cfg["jitter"]) + 0.5))
        return {"hold": pick["o"]["hold"], "rot": pick["mv"]["r"], "x": pick["mv"]["x"], "spin": pick["mv"]["spin"]}

    def _plan_pro(self, core):
        """챔피언: 오프너 북 → 퍼펙트 클리어 탐색 → 빔 탐색"""
        cfg = self.cfg
        rules = getattr(core, "rules", None) or DEFAULT_RULES
        limits = getattr(core, "limits", None) or {}
        spin = bool(cfg["spin"]) and not limits.get("no_tspin")
        can_hold = bool(cfg["hold"]) and not limits.get("no_hold") and not core.hold_used
        b = _pro_bits(core.board)
        queue = list(core.queue)[:NEXT_COUNT]
        hold = -1 if core.hold_index is None else core.hold_index
        inc = core.incoming or 0
        mv = None
        if cfg.get("book") and not inc:
            mv = _pro_book(b, core.piece_index, hold, queue, can_hold)
        if mv is None and cfg.get("pc_budget") and not inc:
            mv = _pro_pc(b, core.piece_index, hold, queue, can_hold, spin, cfg["pc_budget"])
        if mv is None:
            mv = _pro_beam(b, core.piece_index, hold, queue, can_hold, core.combo, core.b2b, inc, rules, spin,
                           cfg["beam"], cfg["depth"])
        return mv

    def choose_placement(self, core):
        """v5.8 호환: 홀드 없이 현재 블록의 (target_rot, target_x)"""
        if not core.active or core.game_over:
            return core.rot, core.x
        p = self.plan(core)
        return (p["rot"], p["x"]) if p else (core.rot, core.x)

    def step_core(self, core):
        """한 수 두기 (홀드 → 회전 → 이동 → [T-스핀 회전] → 즉시 낙하). 줄 삭제 결과 dict 또는 None"""
        if core is None or not core.active or core.game_over:
            return None
        pick = self.plan(core) or {"hold": False, "rot": core.rot, "x": core.x, "spin": 0}
        if pick["hold"]:
            core.hold()
            if not core.active or core.game_over:
                return None
        for _ in range((pick["rot"] - core.rot) % 4):
            core.rotate(1)
        step_x = 1 if pick["x"] > core.x else -1
        while core.x != pick["x"]:
            if not core.move(step_x, 0):
                break
        if pick["spin"]:
            while core.move(0, 1):
                pass
            core.rotate(pick["spin"])
        info = core.hard_drop()
        if info and info.get("rows"):
            return core.resolve()
        return info.get("outcome") if info else None


class AIVersusController:
    """로컬 AI 대전 컨트롤러 (테트리스/뿌요 모든 4가지 조합 + 5단계 난이도 지원)."""

    def __init__(self, app):
        self.app = app
        self.active = False
        self.last_match = False
        self.my_kind = "t"
        self.ai_kind = "t"
        self.ai_level = "중급"
        self.ai_core = None
        self.ai_bot = None
        self.ai_job = None
        self.attack_carry_ai = 0

    def cleanup(self):
        self.active = False
        if self.ai_job is not None:
            try:
                self.app.root.after_cancel(self.ai_job)
            except Exception:
                pass
            self.ai_job = None

    def open_setup(self):
        self.app.open_page("ai_setup", self.build_setup)

    def build_setup(self, page):
        th = self.app.th
        body = self.app.page_header(page, "🤖 AI 대전 설정")
        self.app.lbl(body, "내 게임, AI 게임, 난이도를 고른 뒤 시작하세요.", 10,
                     fg=th["C_CYAN"], anchor="w").pack(fill="x", pady=(0, 8))

        refs = {}
        def row_choices(title, cur_val, choices, on_pick, width=14):
            self.app.section(body, title)
            f = tk.Frame(body, bg=th["C_PANEL"])
            f.pack(fill="x", pady=2)
            btns = {}
            for val, label in choices:
                b = self.app.make_button(f, label, lambda v=val: on_pick(v), width=width,
                                         font=self.app.F(10, True), pady=5)
                b.pack(side="left", padx=3)
                btns[val] = b
            refs[title] = (btns, cur_val)
            return btns

        def paint_sel():
            for title, cur in (("내 게임", self.my_kind), ("AI 게임", self.ai_kind), ("AI 난이도", self.ai_level)):
                btns, _ = refs[title]
                for v, b in btns.items():
                    b.config(bg=th["C_CYAN"] if v == cur else th["C_BTN"],
                             fg=th["C_BG"] if v == cur else th["C_CYAN"])

        game_opts = [("t", "🧱 테트리스")] + ([("p", "🟢 뿌요뿌요")] if PUYO_OK else [])
        row_choices("내 게임", self.my_kind, game_opts, lambda v: (setattr(self, "my_kind", v), paint_sel()))
        row_choices("AI 게임", self.ai_kind, game_opts, lambda v: (setattr(self, "ai_kind", v), paint_sel()))
        row_choices("AI 난이도", self.ai_level, [(lv, lv) for lv in AI_LEVEL_NAMES],
                    lambda v: (setattr(self, "ai_level", v), paint_sel()), width=10)
        paint_sel()

        self.app.make_button(body, "▶ AI 대전 시작", self.start_ai_match, width=22,
                             font=self.app.F(12, True), pady=8).pack(pady=(18, 6))

    def start_ai_match(self):
        self.cleanup()
        seed = random.getrandbits(32)
        self.active = True
        self.last_match = True
        self.attack_carry_ai = 0
        if self.ai_kind == "p" and PUYO_OK and PuyoCore is not None:
            self.ai_core = PuyoCore(seed=seed, puyo_div=DEFAULT_RULES["puyo_div"],
                                    puyo_max_drop=DEFAULT_RULES["puyo_max_drop"])
            self.ai_bot = PuyoAI(self.ai_level)
        else:
            self.ai_kind = "t"
            self.ai_core = GameCore(seed=seed, level_mode=False, rules=DEFAULT_RULES)
            self.ai_bot = TetrisAI(self.ai_level)

        ai_name = f"AI({self.ai_level})"
        mc = self.app.multi
        mc.begin_multiplayer(
            seed, [self.app.net.nickname, ai_name],
            rules=DEFAULT_RULES, limits={},
            kinds={self.app.net.nickname: self.my_kind, ai_name: self.ai_kind},
        )
        mc.spec_target = ai_name
        self._push_ai_board()
        step_ms = self.ai_bot.cfg["step_ms"]
        self.ai_job = self.app.root.after(step_ms + 800, self._ai_step)

    def _ai_snapshot(self):
        if self.ai_kind == "p":
            return self.ai_core.board_snapshot()
        c = self.ai_core
        b = "".join(str(v) for row in c.board for v in row)
        return (b, c.piece_index if c.active else -1, c.rot, c.x, c.y, c.score, c.lines, c.incoming, "t")

    def _push_ai_board(self):
        if not self.active or self.ai_core is None:
            return
        ai_name = f"AI({self.ai_level})"
        snap = self._ai_snapshot()
        ev = dict(zip(("b", "pi", "r", "x", "y", "sc", "ln", "inc", "k"), snap))
        ev["type"] = "BOARD"
        ev["id"] = ai_name
        self.app.multi.on_net_event(ev)

    def receive_player_attack(self, amount):
        if not self.active or self.ai_core is None or amount <= 0:
            return
        conv, self.attack_carry_ai = convert_attack(
            amount, self.my_kind, self.ai_kind, DEFAULT_RULES, self.attack_carry_ai
        )
        if conv > 0:
            if self.ai_kind == "p":
                self.ai_core.add_incoming(conv)
            else:
                self.ai_core.incoming = min(HEIGHT, self.ai_core.incoming + conv)
            self._push_ai_board()

    def on_player_dead(self):
        if not self.active:
            return
        ai_name = f"AI({self.ai_level})"
        self.cleanup()
        self.app.multi.on_net_event({"type": "RESULT", "winner": ai_name, "ranking": [ai_name, self.app.net.nickname]})

    def _ai_step(self):
        self.ai_job = None
        if not self.active or self.ai_core is None or not self.app.multi.net_in_match:
            return
        pv = self.app.multi.puyo_view
        if self.app.counting or (pv is not None and pv.alive and pv.phase == "countdown"):
            self.ai_job = self.app.root.after(200, self._ai_step)
            return
        ai_name = f"AI({self.ai_level})"
        atk = 0
        if self.ai_kind == "p":
            tx, td = self.ai_bot.choose_placement(self.ai_core)
            if self.ai_core._pair_fits(tx, PUYO_DEAD_ROW, td):
                self.ai_core.px, self.ai_core.py, self.ai_core.pdir = tx, PUYO_DEAD_ROW, td
            while self.ai_core.gravity_step():
                pass
            self.ai_core.lock_pair()
            while True:
                gr = self.ai_core.find_groups()
                if not gr:
                    break
                r = self.ai_core.clear_groups(gr)
                if r:
                    atk += r.get("attack", 0)
                self.ai_core.apply_gravity()
            fin = self.ai_core.finish_chain_cycle()
            atk += fin.get("ac_attack", 0)
        else:
            out = self.ai_bot.step_core(self.ai_core)
            if out and out.get("attack", 0) > 0:
                atk += int(out["attack"])

        self._push_ai_board()
        if atk > 0:
            self.app.multi.on_net_event({"type": "ATTACK", "from": ai_name, "lines": atk})
        if self.ai_core.game_over:
            self.cleanup()
            self.app.multi.on_net_event({"type": "RESULT", "winner": self.app.net.nickname,
                                         "ranking": [self.app.net.nickname, ai_name]})
            return
        if self.active and self.app.multi.net_in_match:
            self.ai_job = self.app.root.after(self.ai_bot.cfg["step_ms"], self._ai_step)


# ==========================================================
# 컨트롤러: MenuPages (화면 빌더 모음)
# ==========================================================
class MenuPages:
    def __init__(self, app):
        self.app = app

    def cleanup(self):
        pass

    def lbl(self, parent, text, size=10, bold=False, fg=None, bg=None, **kw):
        return tk.Label(parent, text=text, bg=bg or self.app.th["C_PANEL"],
                        fg=fg or self.app.th["C_TEXT"], font=self.app.F(size, bold), **kw)

    def page_header(self, page, title, back=None, back_text="← 메뉴"):
        th = self.app.th
        head = tk.Frame(page, bg=th["C_PANEL"])
        head.pack(fill="x", padx=12, pady=(10, 4))
        self.lbl(head, title, 18, True, fg=th["C_CYAN"]).pack(side="left")
        self.app.make_button(head, back_text, back or self.app.show_menu, width=9,
                         font=self.app.F(9, True)).pack(side="right")
        tk.Frame(page, bg=th["C_CYAN"], height=2).pack(fill="x", padx=12)
        body = tk.Frame(page, bg=th["C_PANEL"])
        body.pack(fill="both", expand=True, padx=12, pady=8)
        return body

    def kv_rows(self, parent, rows, size=10):
        """(항목, 값) 목록을 두 칸 표로 표시"""
        th = self.app.th
        grid = tk.Frame(parent, bg=th["C_PANEL"])
        grid.pack(fill="x", pady=2)
        grid.columnconfigure(0, weight=1)
        for i, (k, v) in enumerate(rows):
            self.lbl(grid, k, size, anchor="w").grid(row=i, column=0, sticky="w", pady=1)
            self.lbl(grid, str(v), size, True, fg=th["C_CYAN"], anchor="e").grid(
                row=i, column=1, sticky="e", pady=1, padx=(12, 0))
        return grid

    def section(self, parent, text):
        self.lbl(parent, text, 12, True, fg=self.app.th["C_PINK"], anchor="w").pack(
            fill="x", pady=(10, 2))
        tk.Frame(parent, bg=self.app.th["C_GRID"], height=1).pack(fill="x", pady=(0, 4))

    def build_menu(self, page):
        th = self.app.th
        s = self.app.scale
        self.lbl(page, "NEON", 38, True, fg=th["C_CYAN"]).pack(pady=(int(14 * s), 0))
        self.lbl(page, "TETRIS", 38, True, fg=th["C_PINK"]).pack()
        best = self.app.sprint.best_ms()
        self.lbl(page, f"BEST {self.app.best_score():,}   |   SPRINT {fmt_time(best) if best else '--'}"
                 f"   |   🏆 {len(self.app.ach.unlocked)}/{len(ACHIEVEMENTS)}",
                 9).pack(pady=(4, int(10 * s)))

        def resume_text(base, mode):
            return base + (" (이어하기)" if self.app.mode == mode and self.app.started
                           and not self.app.game_over else "")

        items = [
            (resume_text("일반 모드", "classic"), lambda: self.app.start_mode("classic")),
            (resume_text("스프린트 모드 (40줄)", "sprint"), lambda: self.app.start_mode("sprint")),
            (resume_text("🧀 치즈 레이스 (18줄)", "cheese"), lambda: self.app.start_mode("cheese")),
            (resume_text("⏱ 2분 울트라", "ultra"), lambda: self.app.start_mode("ultra")),
            ("뿌요뿌요 (싱글)" if PUYO_OK else "뿌요뿌요 (모듈 없음)",
             lambda: self.app.open_page("puyo", self.build_puyo)),
            ("기록 및 통계", lambda: self.app.open_page("stats", self.build_stats, "classic")),
            ("🤖 AI 대전 (테트리스/뿌요)", self.app.ai_vs.open_setup),
            ("멀티플레이 (로컬/온라인)" if NET_OK else "멀티플레이 (통신 모듈 없음)", self.app.open_lobby),
            ("리플레이", lambda: self.app.open_page("replays", self.build_replays)),
            ("업적", lambda: self.app.open_page("achievements", self.build_achievements)),
            ("스킨 및 테마", lambda: self.app.open_page("themes", self.build_themes, None)),
            ("설정", lambda: self.app.open_page("settings", self.build_settings)),
        ]
        items.append(("📖 게임 가이드 [F2]", lambda: self.open_guide_modal()))
        if PATCH_NOTES:
            items.append(("📜 패치 노트", lambda: self.app.open_page("patch_notes", self.build_patch_notes)))
        for text, cmd in items:
            b = tk.Button(page, text=text, command=cmd, width=26, bg=th["C_BTN"],
                          fg=th["C_CYAN"], activebackground=th["C_CYAN"],
                          activeforeground=th["C_BG"], relief="flat", bd=0,
                          font=self.app.F(12, True), pady=int(5 * s), takefocus=0,
                          cursor="hand2")
            b.pack(pady=int(3 * s))
            b.bind("<Enter>", lambda e, w=b: w.config(bg=mix(th["C_BTN"], th["C_CYAN"], 0.25)))
            b.bind("<Leave>", lambda e, w=b: w.config(bg=th["C_BTN"]))
        self.lbl(page, f"v{VERSION}   ·   F11 전체화면  ·  Esc 뒤로", 8,
                 fg=mix(th["C_TEXT"], th["C_PANEL"], 0.45)).pack(side="bottom", pady=8)

    # ---------------- 패치 노트 ----------------
    PATCH_TAG_COLORS = {"신규": "C_CYAN", "변경": "#FFEA00", "수정": "#39FF14", "밸런스": "C_PINK"}

    def _patch_tag_color(self, name):
        c = self.PATCH_TAG_COLORS.get(name)
        if c is None:
            return mix(self.app.th["C_TEXT"], self.app.th["C_PANEL"], 0.25)
        return self.app.th.get(c, c) if c.startswith("C_") else c

    def _patch_sections(self, parent, note, bg, wrap, limit=None):
        """한 버전의 섹션(태그 + • 항목)을 parent 에 채움. limit 개를 넘으면 '… 외 N개'"""
        th = self.app.th
        shown = total = 0
        for sec in note.get("sections") or []:
            items = [str(i) for i in (sec.get("items") or [])]
            if not items:
                continue
            total += len(items)
            if limit is not None and shown >= limit:
                continue
            tag_row = tk.Frame(parent, bg=bg)
            tag_row.pack(fill="x", padx=10, pady=(6, 1))
            tk.Label(tag_row, text=f" {sec.get('name', '')} ", bg=self._patch_tag_color(sec.get("name")),
                     fg=th["C_BG"], font=self.app.F(8, True)).pack(side="left")
            for it in items:
                if limit is not None and shown >= limit:
                    break
                shown += 1
                self.lbl(parent, "•  " + it, 9, bg=bg, anchor="w", justify="left",
                         wraplength=wrap).pack(fill="x", padx=(18, 10), pady=1)
        if total > shown:
            self.lbl(parent, f"… 외 {total - shown}개 (전체 보기에서 확인)", 8, bg=bg, anchor="w",
                     fg=mix(th["C_TEXT"], bg, 0.45)).pack(fill="x", padx=18, pady=(2, 0))

    def build_patch_notes(self, page):
        th = self.app.th
        body = self.page_header(page, "📜 패치 노트")
        dim = mix(th["C_TEXT"], th["C_PANEL"], 0.45)
        self.lbl(body, f"현재 게임 v{VERSION}  ·  마우스 휠 / ↑ ↓ / PgUp PgDn 으로 스크롤", 9,
                 fg=dim, anchor="w").pack(fill="x")
        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True, pady=4)
        wrap = max(260, self.app.page_size()[0] - 120)
        for i, note in enumerate(PATCH_NOTES):
            try:
                latest = i == 0
                bg = th["C_BTN"] if latest else th["C_PANEL"]
                card = tk.Frame(sf.inner, bg=bg, highlightthickness=2 if latest else 1,
                                highlightbackground=th["C_CYAN"] if latest else th["C_GRID"])
                card.pack(fill="x", pady=4, padx=2)
                head = tk.Frame(card, bg=bg)
                head.pack(fill="x", padx=10, pady=(8, 0))
                self.lbl(head, f"v{note['version']}", 15, True,
                         fg=th["C_CYAN"] if latest else th["C_PINK"], bg=bg).pack(side="left")
                if latest:
                    tk.Label(head, text=" 최신 ", bg=th["C_PINK"], fg=th["C_BG"],
                             font=self.app.F(8, True)).pack(side="left", padx=8)
                if note.get("date"):
                    self.lbl(head, str(note["date"]), 9, fg=mix(th["C_TEXT"], bg, 0.4),
                             bg=bg).pack(side="right")
                self.lbl(card, str(note.get("title", "")), 11, True, bg=bg, anchor="w",
                         justify="left", wraplength=wrap).pack(fill="x", padx=10, pady=(2, 0))
                self._patch_sections(card, note, bg, wrap)
                tk.Frame(card, bg=bg, height=8).pack(fill="x")
            except Exception as e:                     # 데이터 한 칸이 잘못돼도 나머지는 표시
                print(f"[경고] 패치 노트 표시 실패: {e}")
        sf.finish()

        def on_key(key):
            step = {"up": (-1, "units"), "down": (1, "units"), "prior": (-1, "pages"),
                    "next": (1, "pages")}.get(key)
            if step:
                sf.canvas.yview_scroll(step[0], step[1])
            elif key == "home":
                sf.canvas.yview_moveto(0)
            elif key == "end":
                sf.canvas.yview_moveto(1)
        self.app.page_key = on_key

    def check_patch_notes(self):
        """업데이트 후 처음 실행이면 '새 버전 패치 노트' 팝업을 한 번만 보여 줌 (settings.json 에 기억)"""
        app = self.app
        try:
            latest = str(PATCH_NOTES[0]["version"]) if PATCH_NOTES else ""
        except Exception:
            return
        if not latest or app.patch_seen == latest:
            return
        fresh = not app.raw_settings          # settings.json 이 없으면 첫 설치 → 팝업 없이 기록만
        app.patch_seen = latest
        app.save_settings()
        if not fresh and app.screen == "menu" and app.page is not None:
            self.show_patch_popup(app.page, PATCH_NOTES[0])

    def show_patch_popup(self, page, note):
        th = self.app.th
        bg = th["C_BG"]
        w = self.app.page_size()[0]
        ov = tk.Frame(page, bg=bg, highlightthickness=2, highlightbackground=th["C_PINK"])
        ov.place(relx=0.5, rely=0.5, anchor="center", width=min(w - 30, int(520 * self.app.scale)))
        self.lbl(ov, "✨ 업데이트 완료", 10, True, fg=th["C_PINK"], bg=bg).pack(pady=(12, 0))
        self.lbl(ov, f"새 버전 v{note.get('version', '')} 패치 노트", 17, True,
                 fg=th["C_CYAN"], bg=bg).pack()
        wrap = min(w - 80, int(470 * self.app.scale))
        self.lbl(ov, str(note.get("title", "")), 10, True, bg=bg, wraplength=wrap).pack(pady=(2, 2))
        tk.Frame(ov, bg=th["C_CYAN"], height=2).pack(fill="x", padx=12, pady=(2, 2))
        try:
            self._patch_sections(ov, note, bg, wrap - 20, limit=8)
        except Exception:
            pass
        btns = tk.Frame(ov, bg=bg)
        btns.pack(pady=12)

        def close():
            if self.app.page_key is on_key:
                self.app.page_key = None
            ov.destroy()

        def full():
            close()
            self.app.open_page("patch_notes", self.build_patch_notes)

        def on_key(key):
            if key in ("return", "space"):
                close()
        self.app.make_button(btns, "📜 전체 보기", full, width=14,
                             font=self.app.F(10, True), pady=4).pack(side="left", padx=4)
        self.app.make_button(btns, "닫기", close, width=10,
                             font=self.app.F(10, True), pady=4).pack(side="left", padx=4)
        self.app.page_key = on_key
        ov.lift()

    def open_guide_modal(self):
        """게임·대기실·메뉴 어디서든 현재 상태를 유지한 채 4탭 게임 가이드 모달 열기/닫기 (F2)"""
        app = self.app
        existing = getattr(self, "_guide_modal", None)
        if existing is not None:
            try:
                existing.destroy()
            except Exception:
                pass
            self._guide_modal = None
            try:
                app.root.focus_set()
            except Exception:
                pass
            return
        pm = getattr(self, "_patch_modal", None)
        if pm is not None:
            try:
                pm.destroy()
            except Exception:
                pass
            self._patch_modal = None
        if app.screen == "game" and app.mode != "multi" and app.started and not app.paused and not app.game_over:
            app.pause()
        elif app.screen == "puyo":
            pv = getattr(self, "_puyo_solo_view", None)
            if pv is not None and getattr(pv, "alive", False) and not getattr(pv, "paused", False):
                try:
                    pv.toggle_pause()
                except Exception:
                    pass
        th = app.th
        bg = th["C_BG"]
        w = max(480, min(app.root.winfo_width() - 40, int(650 * app.scale)))
        h = max(380, min(app.root.winfo_height() - 40, int(560 * app.scale)))
        ov = tk.Frame(app.root, bg=bg, highlightthickness=2, highlightbackground=th["C_CYAN"])
        ov.place(relx=0.5, rely=0.5, anchor="center", width=w, height=h)
        self._guide_modal = ov

        hdr = tk.Frame(ov, bg=th["C_PANEL"])
        hdr.pack(fill="x", padx=2, pady=(2, 0))
        self.lbl(hdr, "📖 게임 가이드", 13, True, fg=th["C_CYAN"], bg=th["C_PANEL"]).pack(side="left", padx=10, pady=6)

        def close():
            if getattr(self, "_guide_modal", None) is ov:
                self._guide_modal = None
            try:
                ov.destroy()
            except Exception:
                pass
            try:
                app.root.focus_set()
            except Exception:
                pass

        self.app.make_button(hdr, "✕ 닫기 [ESC]", close, width=12,
                             font=app.F(9, True), pady=2).pack(side="right", padx=8, pady=4)

        tabs = [
            ("controls", "🎮 조작법", [
                ("PC 기본 조작키", [
                    "A / D : 왼쪽 · 오른쪽 이동 (길게 누르면 DAS/ARR 반복)",
                    "S : 소프트 드롭 (빠르게 내리기)  ·  Space : 하드 드롭 (즉시 낙하)",
                    "W : 시계 회전  ·  Q : 반시계 회전  ·  C / Shift : 홀드",
                    "P : 일시정지  ·  R : 솔로 재시작  ·  M : 음소거  ·  F11 : 전체화면",
                    "F1 : 인게임 패치 노트  ·  F2 : 게임 가이드",
                ]),
                ("모바일 터치 조작", [
                    "보드 좌우 드래그 = 이동 · 아래 스와이프 = 즉시 낙하 · 보드 탭 = 회전",
                    "설정에서 DAS/ARR 프리셋, 버튼 크기, 왼손잡이 배치, 진동 조절 가능",
                ]),
            ]),
            ("rules", "🧱 규칙·점수", [
                ("테트리스 핵심 시스템", [
                    "7-Bag: 7종 블록이 한 세트씩 무작위로 나와 특정 블록 가뭄 방지",
                    "SRS 벽차기 & T-스핀: T 블록을 틈새에 회전해 넣으면 고득점 + 강력한 공격",
                    "Back-to-Back (B2B): 테트리스(4줄)나 T-스핀을 연속 성공하면 보너스",
                    "콤보 & 퍼펙트 클리어(PC): 연속 줄 제거로 콤보 누적, 보드를 완전히 비우면 PC",
                ]),
                ("뿌요뿌요 기본 규칙", [
                    "같은 색 뿌요 4개 이상 상하좌우 연결 시 제거 · 연쇄가 커질수록 방해뿌요 폭증",
                    "3열(X 표시) 맨 위가 막히면 패배 · 방해뿌요는 내 연쇄로 상쇄 가능",
                ]),
            ]),
            ("attack", "⚔️ 공격·환산", [
                ("테트리스 기본 공격표 (DEFAULT_RULES)", [
                    "싱글 0줄 · 더블 1줄 · 트리플 2줄 · 테트리스(4줄) 4줄",
                    "T-스핀: 줄 수 × 2배 (싱글 2 / 더블 4 / 트리플 6줄) · B2B +1줄",
                    "퍼펙트 클리어(PC): +10줄 · 콤보 보너스 누적 (1회 상한 기본 8줄)",
                ]),
                ("테트리스 ↔ 뿌요 크로스 대전 환산", [
                    "테트리스 1줄 = 뿌요 방해뿌요 6개 (1줄), 뿌요 6개 = 테트리스 1줄",
                    "남은 소수점(예: 3개)은 버리지 않고 캐리되어 다음 공격에 합산",
                ]),
            ]),
            ("spectate", "👀 관전·이모지", [
                ("TETR.IO 스타일 관전 단축키", [
                    "G : 화면 모드 전환 (다인전 그리드 ↔ 포커스 + 미니 스트립)",
                    "A : AUTO-CAM 토글 (콤보·위기·B2B 플레이어 자동 추적, 4초 쿨다운)",
                    "← / → : 포커스 관전 대상 전환  ·  카드 클릭 : 해당 플레이어 집중 관전",
                    "1 ~ 5 : 플로팅 이모지 전송 (🔥 👏 😱 😂 💀)",
                ]),
                ("관전 사이드 채팅 (띄어쓰기 포함 100자)", [
                    "우측 채팅창에 응원·도발 메시지 입력 후 Enter로 즉시 전송",
                    "전송 직후 또는 ESC 입력 시 포커스가 자동 해제되어 단축키 충돌 없음",
                ]),
            ]),
        ]
        cur_tab = ["controls"]
        tbar = tk.Frame(ov, bg=bg)
        tbar.pack(fill="x", padx=10, pady=(6, 2))
        holder = tk.Frame(ov, bg=th["C_PANEL"])
        holder.pack(fill="both", expand=True, padx=10, pady=(2, 10))
        tbtns = {}

        def render_tab():
            for ch in holder.winfo_children():
                ch.destroy()
            sf = ScrollFrame(holder, th["C_PANEL"])
            sf.pack(fill="both", expand=True)
            wrap = max(260, w - 80)
            for tid, _tlbl, secs in tabs:
                if tid != cur_tab[0]:
                    continue
                for stitle, bullets in secs:
                    card = tk.Frame(sf.inner, bg=th["C_BTN"], highlightthickness=1,
                                    highlightbackground=th["C_GRID"])
                    card.pack(fill="x", pady=5, padx=4)
                    self.lbl(card, stitle, 11, True, fg=th["C_CYAN"], bg=th["C_BTN"],
                             anchor="w").pack(fill="x", padx=10, pady=(8, 4))
                    for btxt in bullets:
                        tk.Label(card, text=f"• {btxt}", bg=th["C_BTN"], fg=th["C_TEXT"],
                                 font=app.F(9), anchor="w", justify="left",
                                 wraplength=wrap).pack(fill="x", padx=12, pady=2)
                    tk.Frame(card, bg=th["C_BTN"], height=6).pack()
            sf.finish()
            for tid, b in tbtns.items():
                sel = (tid == cur_tab[0])
                b.config(bg=th["C_CYAN"] if sel else th["C_BTN"],
                         fg=th["C_BG"] if sel else th["C_TEXT"])

        def pick_tab(tid):
            cur_tab[0] = tid
            render_tab()

        for tid, tlbl, _secs in tabs:
            b = tk.Button(tbar, text=tlbl, command=lambda k=tid: pick_tab(k),
                          bg=th["C_BTN"], fg=th["C_TEXT"], relief="flat", bd=0,
                          font=app.F(9, True), padx=8, pady=4, takefocus=0, cursor="hand2")
            b.pack(side="left", padx=2)
            tbtns[tid] = b
        render_tab()

    def open_patch_modal(self):
        """게임·대기실·메뉴 어디서든 현재 상태를 유지한 채 패치 노트 모달 열기/닫기"""
        app = self.app
        gm = getattr(self, "_guide_modal", None)
        if gm is not None:
            try:
                gm.destroy()
            except Exception:
                pass
            self._guide_modal = None
        existing = getattr(self, "_patch_modal", None)
        if existing is not None:
            try:
                existing.destroy()
            except Exception:
                pass
            self._patch_modal = None
            return
        if app.screen == "game" and app.mode != "multi" and app.started and not app.paused and not app.game_over:
            app.pause()
        elif app.screen == "puyo":
            pv = getattr(self, "_puyo_solo_view", None)
            if pv is not None and getattr(pv, "alive", False) and not getattr(pv, "paused", False):
                try:
                    pv.toggle_pause()
                except Exception:
                    pass
        th = app.th
        bg = th["C_BG"]
        dim = mix(th["C_TEXT"], th["C_PANEL"], 0.45)
        w = max(460, min(app.root.winfo_width() - 40, int(620 * app.scale)))
        h = max(360, min(app.root.winfo_height() - 40, int(560 * app.scale)))
        ov = tk.Frame(app.root, bg=bg, highlightthickness=2, highlightbackground=th["C_CYAN"])
        ov.place(relx=0.5, rely=0.5, anchor="center", width=w, height=h)
        self._patch_modal = ov

        hdr = tk.Frame(ov, bg=th["C_PANEL"])
        hdr.pack(fill="x", padx=2, pady=(2, 0))
        self.lbl(hdr, f"📜 패치 노트 (v{VERSION})", 13, True, fg=th["C_CYAN"], bg=th["C_PANEL"]).pack(side="left", padx=10, pady=6)

        def close():
            if getattr(self, "_patch_modal", None) is ov:
                self._patch_modal = None
            try:
                ov.destroy()
            except Exception:
                pass
            try:
                app.root.focus_set()
            except Exception:
                pass

        self.app.make_button(hdr, "✕ 닫기 [ESC]", close, width=12,
                             font=app.F(9, True), pady=2).pack(side="right", padx=8, pady=4)

        cur_cat = ["전체"]
        fbar = tk.Frame(ov, bg=bg)
        fbar.pack(fill="x", padx=10, pady=(6, 2))
        sf_holder = tk.Frame(ov, bg=th["C_PANEL"])
        sf_holder.pack(fill="both", expand=True, padx=10, pady=(2, 10))
        fbtns = {}

        def render_list():
            for ch in sf_holder.winfo_children():
                ch.destroy()
            sf = ScrollFrame(sf_holder, th["C_PANEL"])
            sf.pack(fill="both", expand=True)
            wrap = max(240, w - 90)
            shown = 0
            for i, note in enumerate(PATCH_NOTES):
                secs = [s for s in note.get("sections", []) if cur_cat[0] == "전체" or s.get("name") == cur_cat[0]]
                if not secs:
                    continue
                shown += 1
                latest = (i == 0)
                cbg = th["C_BTN"] if latest else th["C_PANEL"]
                card = tk.Frame(sf.inner, bg=cbg, highlightthickness=2 if latest else 1,
                                highlightbackground=th["C_CYAN"] if latest else th["C_GRID"])
                card.pack(fill="x", pady=4, padx=2)
                head = tk.Frame(card, bg=cbg)
                head.pack(fill="x", padx=8, pady=(6, 0))
                self.lbl(head, f"v{note['version']}", 13, True,
                         fg=th["C_CYAN"] if latest else th["C_PINK"], bg=cbg).pack(side="left")
                if note.get("date"):
                    self.lbl(head, str(note["date"]), 9, fg=mix(th["C_TEXT"], cbg, 0.4), bg=cbg).pack(side="right")
                if note.get("title"):
                    self.lbl(card, str(note["title"]), 10, True, bg=cbg, anchor="w",
                             justify="left", wraplength=wrap).pack(fill="x", padx=8, pady=(2, 0))
                self._patch_sections(card, {"sections": secs}, cbg, wrap)
                tk.Frame(card, bg=cbg, height=6).pack(fill="x")
            if shown == 0:
                self.lbl(sf.inner, "해당 분류의 패치 노트가 없어요.", 10, fg=dim, bg=th["C_PANEL"]).pack(pady=20)
            sf.finish()

        def set_cat(cat):
            cur_cat[0] = cat
            for name, btn in fbtns.items():
                on = (name == cat)
                btn.config(bg=th["C_CYAN"] if on else th["C_BTN"], fg=th["C_BG"] if on else th["C_TEXT"])
            render_list()

        for cat in ("전체", "신규", "밸런스", "변경", "수정"):
            b = self.app.make_button(fbar, cat, lambda c=cat: set_cat(c), width=6, font=app.F(9, True), pady=2)
            b.pack(side="left", padx=2)
            fbtns[cat] = b
        set_cat("전체")
        ov.lift()
        return ov

    def build_stats(self, page, tab="classic"):
        th = self.app.th
        body = self.page_header(page, "기록 및 통계")
        tabs = tk.Frame(body, bg=th["C_PANEL"])
        tabs.pack(fill="x")
        for key, text in (("classic", "일반"), ("sprint", "스프린트"), ("cheese", "치즈18L"),
                          ("ultra", "울트라"), ("multi", "멀티"), ("records", "기록"), ("recent", "최근")):
            b = self.app.make_button(tabs, text, lambda k=key: self.app.open_page(
                "stats", self.build_stats, k), width=10, font=self.app.F(9, True))
            if key == tab:
                b.config(bg=th["C_CYAN"], fg=th["C_BG"])
            b.pack(side="left", padx=2, pady=4)

        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True)
        inner = sf.inner
        if tab in ("classic", "sprint", "cheese", "ultra", "multi"):
            self.fill_mode_stats(inner, tab)
        elif tab == "records":
            self.fill_records(inner)
        else:
            self.fill_recent(inner)
        sf.finish()

    def fill_mode_stats(self, inner, mode):
        t = self.app.stats.totals(mode)
        mins = t["play_time_ms"] / 60000.0
        apm = t["actions"] / mins if mins > 0 else 0
        ppm = t["lines"] / mins if mins > 0 else 0
        self.section(inner, "요약")
        rows = [("플레이한 판 수", f"{t['games']:,}")]
        if mode == "sprint":
            rows += [("완주 / 실패 / 중단", f"{t['finished']} / {t['fails']} / {t['aborted']}"),
                     ("최고 기록", fmt_time(t["best_time_ms"]) if t["best_time_ms"] else "--"),
                     ("기록 갱신 횟수", t["records_broken"])]
        elif mode == "cheese":
            rows += [("완주 / 실패 / 중단", f"{t['finished']} / {t['fails']} / {t['aborted']}"),
                     ("최고 완주 시간", fmt_time(t["best_time_ms"]) if t["best_time_ms"] else "--")]
        elif mode == "ultra":
            rows += [("완주 / 실패 / 중단", f"{t['finished']} / {t['fails']} / {t['aborted']}"),
                     ("최고 점수", f"{t['best_score']:,}")]
        elif mode == "multi":
            rows += [("승리 / 탈락 / 중단", f"{t['wins']} / {t['fails']} / {t['aborted']}"),
                     ("누적 공격 (줄)", f"{t['attack']:,}")]
        else:
            rows += [("게임 오버 / 중단", f"{t['fails']} / {t['aborted']}"),
                     ("최고 점수", f"{t['best_score']:,}")]
        rows += [("총 플레이 시간", fmt_dur(t["play_time_ms"])),
                 ("누적 점수", f"{t['score_total']:,}"),
                 ("삭제한 줄 수", f"{t['lines']:,}"),
                 ("평균 APM (분당 행동)", f"{apm:.1f}"),
                 ("평균 PPM (분당 삭제 줄)", f"{ppm:.1f}")]
        self.kv_rows(inner, rows)
        self.section(inner, "줄 삭제")
        self.kv_rows(inner, [("싱글", t["singles"]), ("더블", t["doubles"]),
                             ("트리플", t["triples"]), ("테트리스", t["tetrises"]),
                             ("퍼펙트 클리어", t["pcs"]), ("최고 콤보", t["max_combo"]),
                             ("최고 Back-to-Back 연속", t["max_b2b"])])
        self.section(inner, "T-스핀")
        self.kv_rows(inner, [("T-스핀 (정식)", t["tspin"]),
                             ("  └ 싱글 / 더블 / 트리플",
                              f"{t['tspin_single']} / {t['tspin_double']} / {t['tspin_triple']}"),
                             ("  └ 0줄", t["tspin_zero"]),
                             ("T-스핀 미니", t["tspin_mini"])])
        self.section(inner, "드롭")
        self.kv_rows(inner, [("총 드롭 거리 (칸)", f"{t['drop_dist']:,}"),
                             ("소프트 드롭 (칸)", f"{t['soft_drops']:,}"),
                             ("하드 드롭 (회)", f"{t['hard_drops']:,}")])
        self.section(inner, "블록별 사용 횟수")
        self.piece_bars(inner, t["pieces"])

    def piece_bars(self, parent, counts):
        th = self.app.th
        top = max(counts) if counts and max(counts) > 0 else 1
        for i, n in enumerate(counts):
            row = tk.Frame(parent, bg=th["C_PANEL"])
            row.pack(fill="x", pady=1)
            self.lbl(row, PIECE_NAMES[i], 10, True, fg=th["COLORS"][i], width=2).pack(side="left")
            bar = tk.Frame(row, bg=th["C_BTN"], height=10)
            bar.pack(side="left", fill="x", expand=True, padx=6)
            fill = tk.Frame(bar, bg=th["COLORS"][i])
            fill.place(relx=0, rely=0, relwidth=n / top, relheight=1)
            self.lbl(row, f"{n:,}", 10, width=7, anchor="e").pack(side="right")

    def fill_records(self, inner):
        th = self.app.th
        self.section(inner, "일반 모드 TOP 5")
        if self.app.scores:
            self.kv_rows(inner, [(f"{i + 1}위   {e['date']}", f"{e['score']:,}점")
                                 for i, e in enumerate(self.app.scores)])
        else:
            self.lbl(inner, "아직 기록이 없어요.", 10, anchor="w").pack(fill="x")
        self.section(inner, "스프린트 최고 기록 (빠른 순)")
        if self.app.sprint.best:
            self.kv_rows(inner, [(f"{i + 1}위   {e.get('date', '')[:16]}   APM {e.get('apm', 0)}",
                                  fmt_time(e["time_ms"]))
                                 for i, e in enumerate(self.app.sprint.best)])
        else:
            self.lbl(inner, "아직 완주 기록이 없어요.", 10, anchor="w").pack(fill="x")
        self.section(inner, "스프린트 최근 기록 (시간순)")
        if self.app.sprint.recent:
            self.kv_rows(inner, [(e.get("date", "")[:16], fmt_time(e["time_ms"]))
                                 for e in self.app.sprint.recent])
        else:
            self.lbl(inner, "-", 10, anchor="w").pack(fill="x")

    def fill_recent(self, inner):
        self.section(inner, f"최근 플레이 (최대 {MAX_HISTORY}판 보관)")
        hist = list(reversed(self.app.stats.data["history"]))[:40]
        if not hist:
            self.lbl(inner, "아직 플레이 기록이 없어요.", 10, anchor="w").pack(fill="x")
            return
        names = {"cleared": "완주", "win": "승리", "gameover": "게임오버", "aborted": "중단"}
        mode_names = {"classic": "일반", "sprint": "스프린트", "cheese": "치즈 18L", "ultra": "2분 울트라", "multi": "멀티"}
        rows = []
        for h in hist:
            m = h.get("mode")
            out = h.get("outcome")
            mode = mode_names.get(m, "일반")
            out_txt = "탈락" if (m == "multi" and out == "gameover") else names.get(out, "")
            if m == "sprint" and out == "cleared":
                val = fmt_time(h.get("time_ms"))
            else:
                val = f"{h.get('score', 0):,}점 · {h.get('lines', 0)}줄"
            rows.append((f"{str(h.get('date', ''))[:16]}  {mode}  {out_txt}", val))
        self.kv_rows(inner, rows, 9)

    def build_results(self, page, s):
        th = self.app.th
        sprint = s["mode"] == "sprint"
        if s["mode"] == "multi":
            title = "VICTORY!" if s["outcome"] == "win" else "ELIMINATED"
        elif s["outcome"] == "cleared":
            title = "CHEESE CLEAR!" if s["mode"] == "cheese" else ("ULTRA FINISH!" if s["mode"] == "ultra" else "SPRINT CLEAR!")
        elif s["outcome"] == "gameover":
            title = "SPRINT FAILED" if sprint else ("CHEESE FAILED" if s["mode"] == "cheese" else ("ULTRA OVER" if s["mode"] == "ultra" else "GAME OVER"))
        else:
            title = "PLAY RESULT"
        body = self.page_header(page, title, back=self.app.goto_game, back_text="← 게임")

        bar = tk.Frame(body, bg=th["C_PANEL"])
        bar.pack(side="bottom", fill="x", pady=(6, 0))
        if s.get("replay"):
            self.app.make_button(bar, "🎬 리플레이", lambda: self.app.open_page(
                "replay_view", self.build_replay_view, s["replay"]), width=12,
                font=self.app.F(10, True)).pack(side="left", padx=3)
        self.app.make_button(bar, "▶ 다시 시작", self.app.play_again, width=12,
                         font=self.app.F(10, True)).pack(side="left", padx=3)
        self.app.make_button(bar, "☰ 메뉴", self.app.exit_results_to_menu, width=8,
                         font=self.app.F(10, True)).pack(side="right", padx=3)

        if s.get("record"):
            txt = "🎉 NEW RECORD!" if s["record"] == "broken" else "🎉 첫 완주 기록!"
            self.lbl(body, txt, 16, True, fg="#FFEA00").pack(pady=(0, 4))
        if (sprint or s["mode"] == "cheese") and s["outcome"] == "cleared":
            self.lbl(body, fmt_time(s["time_ms"]), 30, True, fg=th["C_CYAN"]).pack()
        elif sprint:
            self.lbl(body, f"{min(s['lines'], SPRINT_LINES)} / {SPRINT_LINES} 줄", 24, True,
                     fg=th["C_PINK"]).pack()
        elif s["mode"] == "cheese":
            self.lbl(body, f"🧀 {s.get('cheese_cleared', 0)} / {CHEESE_LINES} 줄", 24, True,
                     fg=th["C_PINK"]).pack()
        elif s["mode"] == "ultra":
            self.lbl(body, f"⏱ {s['score']:,} 점", 30, True, fg=th["C_CYAN"]).pack()
        elif s["mode"] == "multi":
            rank = s.get("rank")
            total = len(s.get("ranking") or [])
            self.lbl(body, f"{rank}위 / {total}명" if rank else "결과 집계 중", 26, True,
                     fg=th["C_CYAN"] if s["outcome"] == "win" else th["C_PINK"]).pack()
        else:
            self.lbl(body, f"{s['score']:,}", 30, True, fg=th["C_CYAN"]).pack()
            if self.app.last_rank is not None and self.app.last_rank == 0 and s["outcome"] == "gameover":
                self.lbl(body, "🎉 TOP 5 신기록!", 11, True, fg=th["C_PINK"]).pack()

        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True)
        inner = sf.inner
        st = s["stats"]
        self.section(inner, "요약")
        self.kv_rows(inner, [("총 플레이 시간", fmt_time(s["time_ms"])),
                             ("총 점수", f"{s['score']:,}"),
                             ("삭제한 줄 수", f"{s['lines']}"),
                             ("평균 APM (분당 행동)", f"{s['apm']:.1f}"),
                             ("PPM (분당 삭제 줄)", f"{s['ppm']:.1f}")])
        self.section(inner, "줄 삭제")
        self.kv_rows(inner, [("싱글", st["singles"]), ("더블", st["doubles"]),
                             ("트리플", st["triples"]), ("테트리스", st["tetrises"]),
                             ("퍼펙트 클리어", st["pcs"]), ("최고 콤보", st["max_combo"]),
                             ("최고 Back-to-Back 연속", st["max_b2b"])])
        self.section(inner, "T-스핀")
        self.kv_rows(inner, [("T-스핀 (정식)", st["tspin"]),
                             ("  └ 싱글 / 더블 / 트리플",
                              f"{st['tspin_single']} / {st['tspin_double']} / {st['tspin_triple']}"),
                             ("  └ 0줄", st["tspin_zero"]),
                             ("T-스핀 미니", st["tspin_mini"])])
        self.section(inner, "드롭")
        self.kv_rows(inner, [("총 드롭 거리 (칸)", f"{st['drop_dist']:,}"),
                             ("소프트 드롭 (칸)", f"{st['soft_drops']:,}"),
                             ("하드 드롭 (회)", f"{st['hard_drops']:,}")])
        self.section(inner, "블록별 사용 횟수")
        self.piece_bars(inner, st["pieces"])
        if s.get("new_ach"):
            self.section(inner, "🏆 새로 달성한 업적")
            for n in s["new_ach"]:
                self.lbl(inner, "• " + n, 10, True, fg=th["C_CYAN"], anchor="w").pack(fill="x")
        if s["mode"] == "multi":
            self.section(inner, "대전")
            self.kv_rows(inner, [("누적 공격 (줄)", st["attack"])])
            if s.get("ranking"):
                self.section(inner, "순위")
                self.kv_rows(inner, [(f"{i + 1}위", n) for i, n in enumerate(s["ranking"])])
        if sprint and self.app.sprint.best:
            self.section(inner, "스프린트 순위")
            self.kv_rows(inner, [(f"{i + 1}위   {e.get('date', '')[:16]}", fmt_time(e["time_ms"]))
                                 for i, e in enumerate(self.app.sprint.best[:5])])
        elif s["mode"] == "classic" and self.app.scores:
            self.section(inner, "TOP 5")
            self.kv_rows(inner, [(f"{i + 1}위   {e['date']}", f"{e['score']:,}점")
                                 for i, e in enumerate(self.app.scores)])
        sf.finish()

    @staticmethod
    def replay_title(meta):
        mode = {"sprint": "스프린트", "cheese": "치즈 18L", "ultra": "2분 울트라", "multi": "멀티"}.get(meta.get("mode"), "일반")
        outcome = meta.get("outcome")
        if meta.get("mode") == "sprint":
            res = (f"완주 {fmt_time(meta.get('time_ms'))}" if outcome == "cleared"
                   else f"{'실패' if outcome == 'gameover' else '중단'} {meta.get('lines', 0)}/{SPRINT_LINES}줄")
        elif meta.get("mode") == "cheese":
            res = (f"치즈 클리어 {fmt_time(meta.get('time_ms'))}" if outcome == "cleared"
                   else f"{'실패' if outcome == 'gameover' else '중단'} · {meta.get('lines', 0)}줄")
        else:
            res = f"{meta.get('score', 0):,}점 · {meta.get('lines', 0)}줄" + \
                  (" (중단)" if outcome == "aborted" else "")
        return f"{str(meta.get('date', ''))[:16]}   {mode}   {res}   [{fmt_dur(meta.get('duration_ms', 0))}]"

    def build_replays(self, page):
        th = self.app.th
        body = self.page_header(page, "리플레이")
        items = self.app.replays.listing()
        self.lbl(body, f"저장된 리플레이 {len(items)}개 (최대 {MAX_REPLAYS}개, 오래된 것부터 자동 삭제)",
                 9).pack(anchor="w")
        frame = tk.Frame(body, bg=th["C_PANEL"])
        bar = tk.Frame(body, bg=th["C_PANEL"])
        bar.pack(side="bottom", fill="x", pady=(6, 0))
        frame.pack(fill="both", expand=True, pady=4)
        sb = tk.Scrollbar(frame, orient="vertical")
        lb = tk.Listbox(frame, bg=th["C_BG"], fg=th["C_TEXT"], selectbackground=th["C_CYAN"],
                        selectforeground=th["C_BG"], highlightthickness=1,
                        highlightbackground=th["C_CYAN"], activestyle="none",
                        font=self.app.F(10), yscrollcommand=sb.set, exportselection=False)
        sb.config(command=lb.yview)
        sb.pack(side="right", fill="y")
        lb.pack(side="left", fill="both", expand=True)
        for name, meta in items:
            lb.insert("end", self.replay_title(meta))
        if not items:
            lb.insert("end", "  아직 리플레이가 없어요. 게임을 한 판 해 보세요!")

        def selected():
            sel = lb.curselection()
            if not sel or not items:
                return None
            return items[sel[0]][0]

        def play():
            n = selected()
            if n:
                self.app.open_page("replay_view", self.build_replay_view, n)

        def delete():
            n = selected()
            if n and messagebox.askyesno("리플레이 삭제", "선택한 리플레이를 삭제할까요?"):
                self.app.replays.delete(n)
                self.app.open_page("replays", self.build_replays)

        self.app.make_button(bar, "▶ 재생", play, width=10, font=self.app.F(10, True)).pack(side="left", padx=3)
        self.app.make_button(bar, "🗑 삭제", delete, width=10, font=self.app.F(10, True)).pack(side="left", padx=3)
        lb.bind("<Double-Button-1>", lambda e: play())

    def build_calib(self, page):
        view = CalibView(self.app, page)
        self.app.page_closer = view.close
        self.app.page_key = view.on_key

    def build_puyo(self, page):
        if not PUYO_OK or PuyoView is None:
            body = self.page_header(page, "NEON PUYO")
            self.lbl(body, "puyo.py 파일을 찾을 수 없어 뿌요뿌요를 실행할 수 없어요.", 11).pack(pady=24)
            return
        view = PuyoView(self.app, page)
        self._puyo_solo_view = view
        def _close_puyo():
            if getattr(self, "_puyo_solo_view", None) is view:
                self._puyo_solo_view = None
            view.close()
        self.app.page_closer = _close_puyo
        self.app.page_key = view.on_key

    def build_replay_view(self, page, name):
        data = self.app.replays.load(name)
        if data is None:
            body = self.page_header(page, "리플레이", back=lambda: self.app.open_page(
                "replays", self.build_replays), back_text="← 목록")
            self.lbl(body, "리플레이 파일을 읽을 수 없어요.", 11).pack(pady=20)
            return
        view = ReplayView(self.app, page, name, data)
        self.app.page_closer = view.close
        self.app.page_key = view.on_key
        self.app.page_builder = ("replay_view", self.build_replay_view, (name,))

    def build_achievements(self, page):
        th = self.app.th
        body = self.page_header(page, "업적")
        metrics = metrics_from_stats(self.app.stats)
        done = sum(1 for a in ACHIEVEMENTS if a[0] in self.app.ach.unlocked)
        self.lbl(body, f"달성 {done} / {len(ACHIEVEMENTS)}", 11, True, fg=th["C_PINK"]).pack(anchor="w")
        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True, pady=4)
        dim = mix(th["C_TEXT"], th["C_PANEL"], 0.55)
        order = sorted(ACHIEVEMENTS, key=lambda a: a[0] not in self.app.ach.unlocked)  # 달성한 것 먼저
        for ach in order:
            got = ach[0] in self.app.ach.unlocked
            ratio, text = self.app.ach.progress(ach, metrics)
            row = tk.Frame(sf.inner, bg=th["C_BTN"] if got else th["C_PANEL"],
                           highlightthickness=1,
                           highlightbackground=th["C_CYAN"] if got else th["C_GRID"])
            row.pack(fill="x", pady=3, padx=2)
            self.lbl(row, "🏆" if got else "🔒", 16, bg=row["bg"]).pack(side="left", padx=8)
            mid = tk.Frame(row, bg=row["bg"])
            mid.pack(side="left", fill="x", expand=True, pady=4)
            self.lbl(mid, ach[1], 11, True, fg=th["C_CYAN"] if got else dim,
                     bg=row["bg"], anchor="w").pack(fill="x")
            self.lbl(mid, ach[2], 9, fg=th["C_TEXT"] if got else dim,
                     bg=row["bg"], anchor="w").pack(fill="x")
            trough = tk.Frame(mid, bg=th["C_BG"], height=6)
            trough.pack(fill="x", pady=(3, 0), padx=(0, 8))
            fill = tk.Frame(trough, bg=th["C_CYAN"] if got else th["C_PINK"])
            fill.place(relx=0, rely=0, relwidth=ratio, relheight=1)
            right = f"{self.app.ach.unlocked[ach[0]]}\n달성" if got else f"{int(ratio * 100)}%\n{text}"
            self.lbl(row, right, 8, fg=th["C_TEXT"] if got else dim, bg=row["bg"],
                     justify="right").pack(side="right", padx=8)
        sf.finish()

    PREVIEW_ROWS = ["..........", "...JJJ....", ".....J.ZZ.", "TT..OOSSZZ",
                    "TTTLOOSS.I", "ZZTLLLJJJI", "OOZZLIJSSI", "OOIIIISSTI"]

    def draw_theme_preview(self, cv, th, cell=22):
        cv.delete("all")
        gcol = th["C_GRID"]
        for i in range(1, WIDTH):
            cv.create_line(i * cell, 0, i * cell, 10 * cell, fill=gcol)
        for j in range(1, 10):
            cv.create_line(0, j * cell, WIDTH * cell, j * cell, fill=gcol)
        for r, row in enumerate(self.PREVIEW_ROWS):
            y = r + 2
            for x, ch in enumerate(row):
                if ch != "." and ch in PIECE_NAMES:
                    v = PIECE_NAMES.index(ch) + 1
                    draw_cell(cv, x * cell + 1, y * cell + 1, (x + 1) * cell - 1,
                              (y + 1) * cell - 1, cell_color(th, v), th)
        # 고스트 + 내려오는 T 블록
        tcolor = th["COLORS"][5]
        for (cx, cy) in ((4, 0), (3, 1), (4, 1), (5, 1)):
            draw_cell(cv, cx * cell + 1, cy * cell + 1, (cx + 1) * cell - 1,
                      (cy + 1) * cell - 1, tcolor, th)
        for (cx, cy) in ((4, 8), (3, 9), (4, 9), (5, 9)):
            if cy < 10:
                cv.create_rectangle(cx * cell + 2, cy * cell + 2, (cx + 1) * cell - 2,
                                    (cy + 1) * cell - 2, outline=tcolor, width=2, dash=(3, 3))

    def build_themes(self, page, sel=None):
        th = self.app.th
        sel = sel or self.app.theme_name
        names = THEME_ORDER + [CUSTOM_NAME]
        pth = build_theme(sel, self.app.custom_theme)
        body = self.page_header(page, "스킨 및 테마")

        left = tk.Frame(body, bg=th["C_PANEL"])
        left.pack(side="left", fill="y", padx=(0, 10))
        for n in names:
            mark = "✔ " if n == self.app.theme_name else "   "
            b = self.app.make_button(left, mark + n, lambda x=n: self.app.open_page(
                "themes", self.build_themes, x), width=16, font=self.app.F(10, True), pady=5)
            if n == sel:
                b.config(bg=th["C_CYAN"], fg=th["C_BG"])
            b.pack(pady=2)

        right = tk.Frame(body, bg=th["C_PANEL"])
        right.pack(side="left", fill="both", expand=True)
        cell = max(16, int(22 * self.app.scale))
        self.lbl(right, f"미리보기 - {sel}", 11, True, fg=th["C_PINK"]).pack(anchor="w")
        cv = tk.Canvas(right, width=WIDTH * cell, height=10 * cell, bg=pth["C_BG"],
                       highlightthickness=2, highlightbackground=pth["C_CYAN"])
        cv.pack(pady=4)
        self.draw_theme_preview(cv, pth, cell)

        ui = tk.Frame(right, bg=pth["C_PANEL"], highlightthickness=1,
                      highlightbackground=pth["C_GRID"])
        ui.pack(fill="x", pady=4)
        tk.Label(ui, text="SCORE 12,340", bg=pth["C_PANEL"], fg=pth["C_TEXT"],
                 font=self.app.F(10, True)).pack(side="left", padx=8, pady=4)
        tk.Label(ui, text="BEST", bg=pth["C_PANEL"], fg=pth["C_PINK"],
                 font=self.app.F(10, True)).pack(side="left", padx=4)
        tk.Label(ui, text="NEXT", bg=pth["C_PANEL"], fg=pth["C_CYAN"],
                 font=self.app.F(10, True)).pack(side="left", padx=4)
        tk.Label(ui, text=f"스타일: {pth['style']}", bg=pth["C_PANEL"], fg=pth["C_TEXT"],
                 font=self.app.F(8)).pack(side="right", padx=8)

        if sel == CUSTOM_NAME:
            self.build_custom_editor(right, pth)
        applied = sel == self.app.theme_name
        apply_btn = self.app.make_button(right, "✔ 사용 중" if applied else "이 테마 적용",
                                     lambda: self.apply_theme(sel),
                                     width=16, font=self.app.F(11, True), pady=5)
        apply_btn.pack(pady=8)
        if applied:
            apply_btn.config(state="disabled")

    def build_custom_editor(self, parent, pth):
        th = self.app.th
        self.lbl(parent, "블록 색 직접 지정 (눌러서 색 선택)", 9, True, fg=th["C_PINK"]).pack(anchor="w")
        row = tk.Frame(parent, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        for i in range(7):
            col = pth["COLORS"][i]
            fg = "#000000" if sum(int(col[j:j + 2], 16) for j in (1, 3, 5)) > 380 else "#FFFFFF"
            tk.Button(row, text=PIECE_NAMES[i], width=3, bg=col, fg=fg, relief="flat",
                      font=self.app.F(10, True), takefocus=0, cursor="hand2",
                      command=lambda k=i: self.pick_custom_color(k)).pack(side="left", padx=2)
        base_row = tk.Frame(parent, bg=th["C_PANEL"])
        base_row.pack(fill="x", pady=3)
        self.lbl(base_row, "배경/UI/블록 스타일 기준:", 9).pack(side="left")
        var = tk.StringVar(value=self.app.custom_theme["base"])

        def changed(*_):
            self.app.custom_theme["base"] = var.get()
            self.app.custom_theme = sanitize_custom(self.app.custom_theme)
            self.app.save_settings()
            self.app.open_page("themes", self.build_themes, CUSTOM_NAME)

        om = tk.OptionMenu(base_row, var, *THEME_ORDER, command=changed)
        om.config(bg=th["C_BTN"], fg=th["C_CYAN"], relief="flat", highlightthickness=0,
                  font=self.app.F(9), takefocus=0)
        om.pack(side="left", padx=4)
        self.app.make_button(parent, "색 기본값으로", self.reset_custom_colors, width=14,
                         font=self.app.F(9, True)).pack(anchor="w", pady=2)

    def pick_custom_color(self, i):
        cur = self.app.custom_theme["colors"][i]
        res = colorchooser.askcolor(color=cur, title=f"{PIECE_NAMES[i]} 블록 색")
        if res and res[1]:
            self.app.custom_theme["colors"][i] = norm_color(res[1], cur)
            self.app.save_settings()
            if self.app.theme_name == CUSTOM_NAME:
                self.app.th = build_theme(CUSTOM_NAME, self.app.custom_theme)
                self.app.rebuild_game_ui()
            self.app.open_page("themes", self.build_themes, CUSTOM_NAME)

    def reset_custom_colors(self):
        base = self.app.custom_theme["base"]
        self.app.custom_theme["colors"] = list(THEMES[base]["COLORS"])
        self.app.save_settings()
        if self.app.theme_name == CUSTOM_NAME:
            self.app.th = build_theme(CUSTOM_NAME, self.app.custom_theme)
            self.app.rebuild_game_ui()
        self.app.open_page("themes", self.build_themes, CUSTOM_NAME)

    def apply_theme(self, name):
        self.app.theme_name = name
        self.app.th = build_theme(name, self.app.custom_theme)
        self.app.root.configure(bg=self.app.th["C_PANEL"])
        self.app.rebuild_game_ui()
        self.app.save_settings()
        self.app.refresh_page()

    def toggle_row(self, parent, label, get, set_cb, enabled=True):
        th = self.app.th
        row = tk.Frame(parent, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, label, 10, anchor="w").pack(side="left")
        btn = self.app.make_button(row, "", lambda: None, width=8, font=self.app.F(10, True))

        def paint():
            on = get()
            btn.config(text="ON" if on else "OFF",
                       bg=th["C_CYAN"] if on else th["C_BTN"],
                       fg=th["C_BG"] if on else th["C_CYAN"])

        def click():
            set_cb(not get())
            paint()

        btn.config(command=click, state="normal" if enabled else "disabled")
        btn.pack(side="right")
        paint()
        return btn

    def slider_row(self, parent, label, value, on_release, enabled=True, lo=0, hi=100):
        th = self.app.th
        row = tk.Frame(parent, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, label, 10, anchor="w").pack(side="left")
        sc = tk.Scale(row, from_=lo, to=hi, orient="horizontal", length=int(200 * self.app.scale),
                      bg=th["C_PANEL"], fg=th["C_TEXT"], troughcolor=th["C_BTN"],
                      activebackground=th["C_CYAN"], highlightthickness=0, bd=0,
                      font=self.app.F(8), takefocus=0, state="normal" if enabled else "disabled")
        sc.set(value)
        sc.pack(side="right")
        sc.bind("<ButtonRelease-1>", lambda e: on_release(int(sc.get())))
        return sc

    def build_settings(self, page):
        th = self.app.th
        body = self.page_header(page, "설정")
        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True)
        inner = sf.inner

        self.section(inner, "🔊 소리")
        if not (SOUND_OK or WINMM):
            self.lbl(inner, "이 환경에서는 소리를 지원하지 않아요 (Windows 전용). 게임은 소리 없이 정상 동작합니다.",
                     8, fg=th["C_PINK"], wraplength=int(420 * self.app.scale), justify="left",
                     anchor="w").pack(fill="x")
        self.toggle_row(inner, "배경 음악", lambda: self.app.bgm_on, self.app.set_bgm_on,
                        enabled=WINMM is not None)

        def bgm_vol(v):
            self.app.bgm_vol = v
            self.app.audio.set_bgm_volume(v)
            self.app.save_settings()
        self.slider_row(inner, "배경 음악 볼륨", self.app.bgm_vol, bgm_vol, enabled=WINMM is not None)
        self.toggle_row(inner, "효과음", lambda: self.app.sound_on, self.app.set_sfx_on, enabled=SOUND_OK)

        def sfx_vol(v):
            self.app.sfx_vol = v
            self.app.audio.set_sfx_volume(v)
            self.app.save_settings()
            self.app.audio._until = 0.0
            self.app.audio.play("clear")          # 바뀐 볼륨 들어보기
        self.slider_row(inner, "효과음 볼륨", self.app.sfx_vol, sfx_vol, enabled=SOUND_OK)
        self.lbl(inner, "볼륨은 슬라이더에서 손을 뗄 때 적용돼요. music 폴더에 menu.wav / game.wav 를 넣으면 "
                 "내 음악으로 바꿀 수 있어요.", 8, fg=mix(th["C_TEXT"], th["C_PANEL"], 0.4),
                 wraplength=int(420 * self.app.scale), justify="left", anchor="w").pack(fill="x")

        self.section(inner, "✨ 연출 효과")

        def setter(attr):
            def f(v):
                setattr(self.app, attr, v)
                self.app.sync_fx_flags()
                self.app.save_settings()
            return f
        self.toggle_row(inner, "줄 삭제 파티클", lambda: self.app.fx_particles, setter("fx_particles"))
        self.toggle_row(inner, "콤보 / 테트리스 / T-스핀 연출", lambda: self.app.fx_combo, setter("fx_combo"))
        self.toggle_row(inner, "퍼펙트 클리어 연출", lambda: self.app.fx_perfect, setter("fx_perfect"))

        self.section(inner, "🎚 감도 조절 (단위 ms, 작을수록 빠름)")
        for key, label in (("das", "좌우 반복 시작 (DAS)"), ("arr", "좌우 반복 간격 (ARR)"),
                           ("soft_delay", "아래키 반복 시작"), ("soft_arr", "아래키 반복 간격")):
            lo, hi = SENS_RANGE[key]
            self.slider_row(inner, label, self.app.sens[key],
                            lambda v, k=key: self.app.set_sens(k, v), lo=lo, hi=hi)
        row = tk.Frame(inner, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, "내게 맞는 감도 찾기 (테스트)", 10, anchor="w").pack(side="left")
        self.app.make_button(row, "🎯 감도 찾기", lambda: self.app.open_page("calib", self.build_calib),
                         width=12, font=self.app.F(10, True)).pack(side="right")
        row = tk.Frame(inner, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, "감도 기본값으로", 10, anchor="w").pack(side="left")
        self.app.make_button(row, "초기화", self.app.reset_sens, width=8,
                         font=self.app.F(10, True)).pack(side="right")

        self.section(inner, "🖥 창")
        self.lbl(inner, "창 가장자리를 끌어 크기를 바꿀 수 있어요. 크기·위치는 종료할 때 저장되고 다음 실행 때 복원돼요.",
                 8, fg=mix(th["C_TEXT"], th["C_PANEL"], 0.4), wraplength=int(420 * self.app.scale),
                 justify="left", anchor="w").pack(fill="x")
        row = tk.Frame(inner, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, "창 크기·위치 초기화", 10, anchor="w").pack(side="left")
        self.app.make_button(row, "초기화", self.app.reset_window, width=8,
                         font=self.app.F(10, True)).pack(side="right")

        self.section(inner, "🖼 배경화면")
        row = tk.Frame(inner, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, "배경 위치·확대·전체화면·상대 배경 공유", 10, anchor="w").pack(side="left")
        self.app.make_button(
            row, "🖼 배경 꾸미기",
            lambda: self.app.open_page("bg_editor", self.build_bg_editor, False),
            width=12, font=self.app.F(10, True),
        ).pack(side="right")

        self.section(inner, "🎮 게임")
        self.toggle_row(inner, "레벨업 모드 (일반 모드)", lambda: self.app.level_mode, self.app.set_level_mode)
        row = tk.Frame(inner, bg=th["C_PANEL"])
        row.pack(fill="x", pady=3)
        self.lbl(row, "조작키", 10, anchor="w").pack(side="left")
        self.app.make_button(row, "조작키 변경", self.app.open_key_settings, width=12,
                         font=self.app.F(10, True)).pack(side="right")

    def build_bg_editor(self, page, from_game=False):
        """커스텀 배경 편집기 (미리보기 드래그·줌·채우기/전체맞춤·보드/전체화면·공유·상대 배경 보기)."""
        th = self.app.th
        win = self.app.window
        draft = dict(win.bg_opts)
        state = {
            "src": win.bg_src,
            "path": win.bg_path,
            "preview_src": None,
            "photo": None,
            "drag": None,
            "changed_img": False,
        }

        def make_preview_src(img):
            if img is None or not PIL_OK:
                return None
            im = img.copy()
            im.thumbnail((640, 640), getattr(Image, "BILINEAR", RESAMPLE))
            return im

        state["preview_src"] = make_preview_src(state["src"])

        def go_back():
            if from_game:
                self.app.goto_game()
            else:
                self.app.open_page("settings", self.build_settings)

        body = self.page_header(page, "🖼 배경 꾸미기", back=go_back)
        sf = ScrollFrame(body, th["C_PANEL"])
        sf.pack(fill="both", expand=True)
        inner = sf.inner

        # 미리보기 영역
        pv_box = tk.Frame(inner, bg=th["C_PANEL"])
        pv_box.pack(pady=(4, 6))
        pv_cv = tk.Canvas(pv_box, width=180, height=360, bg=th["C_BG"],
                          highlightthickness=2, highlightbackground=th["C_CYAN"], cursor="fleur")
        pv_cv.pack()
        pv_hint = self.lbl(inner, "미리보기를 드래그해 초점을 이동하고, 마우스 휠로 확대/축소할 수 있어요.",
                           8, fg=mix(th["C_TEXT"], th["C_PANEL"], 0.35))
        pv_hint.pack(pady=(0, 6))

        def preview_dims():
            return (320, 200) if draft["scope"] == "screen" else (180, 360)

        def render_preview():
            tw, th_h = preview_dims()
            pv_cv.config(width=tw, height=th_h)
            pv_cv.delete("all")
            psrc = state["preview_src"]
            if psrc is None or not PIL_OK:
                msg = "Pillow가 없어 배경을 쓸 수 없어요." if not PIL_OK else "배경 사진이 아직 없어요.\n아래 [🖼 사진 고르기]를 눌러 선택하세요."
                pv_cv.create_text(tw / 2, th_h / 2, text=msg, fill=th["C_CYAN"],
                                  font=self.app.F(9, True), justify="center")
                state["photo"] = None
                return
            bilin = getattr(Image, "BILINEAR", RESAMPLE)
            img = render_bg_pil(psrc, tw, th_h, draft, bg_hex=th["C_BG"], resample=bilin)
            photo = ImageTk.PhotoImage(img)
            state["photo"] = photo
            pv_cv.create_image(0, 0, image=photo, anchor="nw")
            if draft["scope"] == "screen":
                # 보드 영역 가이드 점선 (화면 전체 배경에서 보드가 놓일 위치)
                bh = int(th_h * 0.82)
                bw = max(40, bh // 2)
                bx = (tw - bw) // 2 - int(tw * 0.12)
                by = (th_h - bh) // 2
                pv_cv.create_rectangle(bx, by, bx + bw, by + bh,
                                       outline=th["C_CYAN"], dash=(4, 3), width=2)
                pv_cv.create_text(bx + bw / 2, by + 12, text="BOARD", fill=th["C_CYAN"], font=(FONT, 8, "bold"))

        def on_drag_start(e):
            state["drag"] = (e.x, e.y)

        def on_drag_move(e):
            if state["drag"] is None or state["preview_src"] is None:
                return
            lx, ly = state["drag"]
            state["drag"] = (e.x, e.y)
            tw, th_h = preview_dims()
            psrc = state["preview_src"]
            apply_bg_drag(draft, psrc.width, psrc.height, tw, th_h, e.x - lx, e.y - ly)
            render_preview()

        def on_drag_end(_e):
            state["drag"] = None

        def on_wheel(delta_steps):
            if state["preview_src"] is None:
                return
            nz = max(1.0, min(3.0, round(draft["zoom"] + delta_steps * 0.1, 2)))
            draft["zoom"] = nz
            zoom_sc.set(int(round(nz * 100)))
            render_preview()

        pv_cv.bind("<ButtonPress-1>", on_drag_start)
        pv_cv.bind("<B1-Motion>", on_drag_move)
        pv_cv.bind("<ButtonRelease-1>", on_drag_end)
        pv_cv.bind("<MouseWheel>", lambda e: on_wheel(1 if e.delta > 0 else -1))
        pv_cv.bind("<Button-4>", lambda _e: on_wheel(1))
        pv_cv.bind("<Button-5>", lambda _e: on_wheel(-1))

        # 사진 선택 / 초기화 버튼
        fbar = tk.Frame(inner, bg=th["C_PANEL"])
        fbar.pack(fill="x", pady=(2, 6))

        def pick_photo():
            if not PIL_OK:
                messagebox.showwarning("배경 사용 불가", "Pillow가 설치돼 있지 않아 배경을 쓸 수 없어요.")
                return
            path = filedialog.askopenfilename(
                title="배경 이미지 선택",
                filetypes=[("이미지 파일", "*.png *.jpg *.jpeg *.bmp *.gif *.webp"),
                           ("모든 파일", "*.*")])
            if not path:
                return
            try:
                img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
            except Exception:
                messagebox.showwarning("불러오기 실패", "이미지를 불러올 수 없어요.")
                return
            state["src"] = img
            state["path"] = path
            state["preview_src"] = make_preview_src(img)
            state["changed_img"] = True
            render_preview()

        def clear_photo():
            state["src"] = None
            state["path"] = None
            state["preview_src"] = None
            state["changed_img"] = True
            render_preview()

        def reset_focus():
            draft["pos_x"] = 0.5
            draft["pos_y"] = 0.5
            draft["zoom"] = 1.0
            zoom_sc.set(100)
            render_preview()

        self.app.make_button(fbar, "🖼 사진 고르기", pick_photo, width=13, font=self.app.F(9, True)).pack(side="left", padx=3)
        self.app.make_button(fbar, "↺ 중앙 초기화", reset_focus, width=12, font=self.app.F(9, True)).pack(side="left", padx=3)
        self.app.make_button(fbar, "배경 초기화", clear_photo, width=11, font=self.app.F(9, True)).pack(side="left", padx=3)

        # 채우기 방식 & 적용 범위 토글
        def seg_row(label, key, choices):
            r = tk.Frame(inner, bg=th["C_PANEL"])
            r.pack(fill="x", pady=3)
            self.lbl(r, label, 10, anchor="w").pack(side="left")
            btns = {}

            def paint():
                for val, b in btns.items():
                    on = (draft[key] == val)
                    b.config(bg=th["C_CYAN"] if on else th["C_BTN"],
                             fg=th["C_BG"] if on else th["C_CYAN"])

            for val, txt in reversed(choices):
                def _pick(v=val):
                    draft[key] = v
                    paint()
                    render_preview()
                b = self.app.make_button(r, txt, _pick, width=10, font=self.app.F(9, True))
                b.pack(side="right", padx=2)
                btns[val] = b
            paint()

        seg_row("맞춤 방식", "fit", [("cover", "채우기"), ("contain", "전체 맞춤")])
        seg_row("적용 범위", "scope", [("board", "보드만"), ("screen", "화면 전체")])

        # 확대 / 어두움 슬라이더 (실시간 미리보기)
        def make_live_slider(label, lo, hi, init_val, on_val):
            r = tk.Frame(inner, bg=th["C_PANEL"])
            r.pack(fill="x", pady=3)
            self.lbl(r, label, 10, anchor="w").pack(side="left")
            sc = tk.Scale(r, from_=lo, to=hi, orient="horizontal", length=int(200 * self.app.scale),
                          bg=th["C_PANEL"], fg=th["C_TEXT"], troughcolor=th["C_BTN"],
                          activebackground=th["C_CYAN"], highlightthickness=0, bd=0,
                          font=self.app.F(8), takefocus=0,
                          command=lambda v: on_val(int(float(v))))
            sc.set(init_val)
            sc.pack(side="right")
            return sc

        zoom_sc = make_live_slider("확대 (%)", 100, 300, int(round(draft["zoom"] * 100)),
                                   lambda v: (draft.__setitem__("zoom", v / 100.0), render_preview()))
        make_live_slider("어두움 (%)", 0, 80, int(draft["dim"]),
                         lambda v: (draft.__setitem__("dim", v), render_preview()))

        # 프라이버시 옵트인 공유/수신 토글 (항상 활성)
        self.section(inner, "🌐 멀티플레이 배경 공유 (선택)")
        self.toggle_row(inner, "내 배경 상대에게 공유", lambda: draft["share_bg"],
                        lambda v: draft.__setitem__("share_bg", bool(v)))
        self.toggle_row(inner, "👁 관전 시 상대 배경 보기", lambda: draft["show_opp_bg"],
                        lambda v: draft.__setitem__("show_opp_bg", bool(v)))
        self.lbl(inner, "기본값은 모두 OFF예요. 서로 켠 경우에만 120×240 썸네일을 관전 중에만 일시 표시합니다.",
                 8, fg=mix(th["C_TEXT"], th["C_PANEL"], 0.4),
                 wraplength=int(420 * self.app.scale), justify="left", anchor="w").pack(fill="x", pady=(2, 8))

        def apply_and_exit():
            win.bg_opts = sanitize_bg_opts(draft)
            if state["changed_img"]:
                win.bg_src = state["src"]
                win.bg_path = state["path"]
            win.rebuild_background()
            self.app.save_settings()
            go_back()
            if from_game:
                self.app.status.config(text="배경 설정을 적용했어요.")
                self.app.draw()

        abar = tk.Frame(inner, bg=th["C_PANEL"])
        abar.pack(pady=(6, 10))
        self.app.make_button(abar, "✔ 적용", apply_and_exit, width=12, font=self.app.F(10, True), pady=5).pack(side="left", padx=6)
        self.app.make_button(abar, "취소", go_back, width=10, font=self.app.F(10, True), pady=5).pack(side="left", padx=6)

        render_preview()
        sf.finish()


# ==========================================================
# 컨트롤러: WindowController (창 크기·위치 / 전체화면 / 배경화면)
# ==========================================================
class WindowController:
    def __init__(self, app):
        self.app = app
        self.win_geom = None                 # 저장된 창 크기·위치 {w,h,x,y,zoomed}
        self.normal_geom = None              # 창 모드일 때 마지막 (w,h,x,y)
        self.is_zoomed = False
        self.cfg_job = None
        self.geom_lock_until = 0.0
        self.fullscreen = False
        self.bg_src = None
        self.bg_photo = None
        self.bg_path = None
        self.bg_opts = dict(DEFAULT_BG_OPTS)
        self.bg_full_photo = None
        self.bg_full_lbl = None
        self._bg_sync_job = None

    def cleanup(self):
        for attr in ("cfg_job", "_bg_sync_job"):
            job = getattr(self, attr, None)
            if job is not None:
                try:
                    self.app.root.after_cancel(job)
                except Exception:
                    pass
                setattr(self, attr, None)

    def point_on_screen(self, px, py):
        """이 좌표가 실제 모니터 안에 있나 (다중 모니터에서 저장된 위치가 화면 밖인지 확인)"""
        if sys.platform == "win32":
            try:
                import ctypes
                from ctypes import wintypes
                fn = ctypes.windll.user32.MonitorFromPoint
                fn.argtypes = [wintypes.POINT, wintypes.DWORD]
                fn.restype = wintypes.HANDLE
                return bool(fn(wintypes.POINT(int(px), int(py)), 0))
            except Exception:
                pass
        r = self.app.root
        try:
            vx, vy = r.winfo_vrootx(), r.winfo_vrooty()
            vw, vh = r.winfo_vrootwidth(), r.winfo_vrootheight()
        except tk.TclError:
            vx = vy = 0
            vw, vh = r.winfo_screenwidth(), r.winfo_screenheight()
        return vx <= px < vx + max(vw, r.winfo_screenwidth()) and vy <= py < vy + max(vh, r.winfo_screenheight())

    def restore_window(self):
        """시작할 때 저장된 크기·위치로 복원 (화면 밖이면 가운데로)"""
        r = self.app.root
        sw, sh = r.winfo_screenwidth(), r.winfo_screenheight()
        g = self.win_geom
        w, h = self.app.min_w, self.app.min_h
        x = y = None
        zoomed = False
        if g:
            w = max(self.app.min_w, min(g["w"], sw))
            h = max(self.app.min_h, min(g["h"], sh))
            if "x" in g and "y" in g:
                x, y = g["x"], g["y"]
            zoomed = bool(g.get("zoomed"))
        if x is None or not self.point_on_screen(x + w // 2, y + 12):
            x, y = max(0, (sw - w) // 2), max(0, (sh - h) // 2 - 20)
        r.minsize(self.app.min_w, self.app.min_h)
        r.geometry(f"{w}x{h}+{x}+{y}")
        self.normal_geom = (w, h, x, y)
        if zoomed:
            try:
                r.state("zoomed")
                self.is_zoomed = True
            except tk.TclError:
                pass

    def record_geometry(self):
        """창 모드(최대화/전체화면 아님)일 때 현재 크기·위치를 기억"""
        if self.fullscreen or time.perf_counter() < self.geom_lock_until:
            return
        try:
            state = self.app.root.state()
            self.is_zoomed = (state == "zoomed")
            if state != "normal":
                return
            m = re.match(r"(\d+)x(\d+)([+-]+-?\d+)([+-]+-?\d+)", self.app.root.geometry())
            if m:
                self.normal_geom = (int(m.group(1)), int(m.group(2)),
                                    int(m.group(3).replace("+", "")), int(m.group(4).replace("+", "")))
        except tk.TclError:
            pass

    def window_setting(self):
        g = self.normal_geom
        if g is None:
            return self.win_geom
        return {"w": g[0], "h": g[1], "x": g[2], "y": g[3], "zoomed": bool(self.is_zoomed)}

    def on_root_configure(self, event):
        if event.widget is not self.app.root:
            return
        if self.cfg_job is not None:
            self.app.root.after_cancel(self.cfg_job)
        self.cfg_job = self.app.root.after(150, self.apply_resize)

    def apply_resize(self):
        self.cfg_job = None
        self.record_geometry()
        self.fit_cell()
        if self.bg_src is not None and self.bg_opts.get("scope") == "screen":
            self.rebuild_background()
            if self.app.screen == "game":
                self.app.draw()
        elif self.app.screen == "game" and self.app.multi.spec_stage_active():
            self.app.multi.draw_spec_stage()

    def calc_cell(self):
        """창 크기에 맞는 블록 크기 (보드 비율은 유지하고 남는 부분은 여백)"""
        w, h = self.app.root.winfo_width(), self.app.root.winfo_height()
        if w < 200 or h < 200:
            return self.app.cell
        multi = self.app.mode == "multi" and self.app.screen == "game"
        cell_h = (h - 60) // HEIGHT
        extra = self.app.board_extra_w + (SPEC_EXTRA if multi else 0)
        cell_w = (w - extra) // (WIDTH + (5 if multi else 0))
        return max(BASE_CELL, min(MAX_CELL, cell_h, cell_w))

    def fit_cell(self, force=False):
        cell = self.calc_cell()
        if cell == self.app.cell and not force:
            return
        self.app.apply_layout(cell)
        if self.app.screen != "game" and self.app.page is not None:
            if self.app.screen in self.app.STATEFUL_PAGES:          # 입력/재생 상태가 있는 화면은 다시 만들지 않음
                w, h = self.app.page_size()
                self.app.page.config(width=w, height=h)
            else:
                self.app.refresh_page()

    def update_minsize(self):
        """대전 화면은 오른쪽 패널이 있어 더 넓은 최소 크기가 필요"""
        multi = self.app.mode == "multi" and self.app.screen == "game"
        mw = self.app.min_w + (5 * BASE_CELL + SPEC_EXTRA if multi else 0)
        try:
            self.app.root.minsize(mw, self.app.min_h)
            if not self.fullscreen and self.app.root.state() == "normal":
                w, h = self.app.root.winfo_width(), self.app.root.winfo_height()
                if w > 200 and (w < mw or h < self.app.min_h):
                    self.app.root.geometry(f"{max(w, mw)}x{max(h, self.app.min_h)}")
        except tk.TclError:
            pass

    def reset_window(self):
        """설정 > 창 크기·위치 초기화"""
        try:
            self.app.root.state("normal")
        except tk.TclError:
            pass
        if self.fullscreen:
            self.toggle_fullscreen()
        sw, sh = self.app.root.winfo_screenwidth(), self.app.root.winfo_screenheight()
        w, h = self.app.min_w, self.app.min_h
        self.app.root.geometry(f"{w}x{h}+{max(0, (sw - w) // 2)}+{max(0, (sh - h) // 2 - 20)}")
        self.is_zoomed = False
        self.app.root.after(200, self.record_geometry)
        self.app.root.after(250, self.app.save_settings)

    def toggle_fullscreen(self):
        self.fullscreen = not self.fullscreen
        self.geom_lock_until = time.perf_counter() + 0.6      # 전환 중의 임시 크기는 기억하지 않음
        self.app.root.attributes("-fullscreen", self.fullscreen)
        if not self.fullscreen:
            g = self.normal_geom
            if g:
                self.app.root.geometry(f"{g[0]}x{g[1]}+{g[2]}+{g[3]}")
            else:
                self.app.root.geometry(f"{self.app.min_w}x{self.app.min_h}")
        self.update_full_button()
        # 블록 크기는 창 크기가 바뀐 뒤 on_root_configure 에서 자동 계산됨 (안전하게 한 번 더)
        self.app.root.after(250, lambda: self.fit_cell(force=True))

    def update_full_button(self):
        self.app.btn_full.config(
            text="창 모드" if self.fullscreen else "⛶ 전체화면")

    def _ensure_full_lbl(self):
        if self.bg_full_lbl is None or not self.bg_full_lbl.winfo_exists():
            self.bg_full_lbl = tk.Label(self.app.root, bd=0, highlightthickness=0, takefocus=0)
        return self.bg_full_lbl

    def _hide_full_bg(self):
        self.bg_full_photo = None
        if self.bg_full_lbl is not None:
            try:
                self.bg_full_lbl.place_forget()
            except Exception:
                pass

    def schedule_bg_sync(self):
        if self._bg_sync_job is not None:
            try:
                self.app.root.after_cancel(self._bg_sync_job)
            except Exception:
                pass
        self._bg_sync_job = self.app.root.after(50, self._run_bg_sync)

    def _run_bg_sync(self):
        self._bg_sync_job = None
        if self.bg_src is not None and self.bg_opts.get("scope") == "screen":
            self.rebuild_background()
            if self.app.screen == "game":
                self.app.draw()

    def sync_share_bg(self):
        if PIL_OK and self.bg_src is not None and self.bg_opts.get("share_bg"):
            b64 = encode_bg_thumb(self.bg_src, self.bg_opts, self.app.th["C_BG"])
            self.app.net.set_share_bg(b64)
        else:
            self.app.net.set_share_bg("")

    def load_background(self, path, silent=False):
        if not PIL_OK:
            if not silent:
                self.app.status.config(text="Pillow 설치 실패로 배경을 쓸 수 없어요.")
            return False
        try:
            self.bg_src = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        except Exception:
            self.bg_src = None
            self.bg_photo = None
            self._hide_full_bg()
            self.app.net.set_share_bg("")
            if not silent:
                self.app.status.config(text="이미지를 불러올 수 없어요.")
            return False
        self.bg_path = path
        self.rebuild_background()
        return True

    def rebuild_background(self):
        """원본 이미지를 현재 캔버스/창 크기와 bg_opts 에 맞춰 다시 생성"""
        if self.bg_src is None or not PIL_OK:
            self.bg_photo = None
            self._hide_full_bg()
            self.app.net.set_share_bg("")
            return
        opts = sanitize_bg_opts(self.bg_opts)
        self.bg_opts = opts
        bg_hex = self.app.th["C_BG"]
        bw, bh = WIDTH * self.app.cell, HEIGHT * self.app.cell
        if opts["scope"] == "screen":
            rw = max(self.app.min_w, self.app.root.winfo_width())
            rh = max(self.app.min_h, self.app.root.winfo_height())
            full_img = render_bg_pil(self.bg_src, rw, rh, opts, bg_hex=bg_hex)
            lbl = self._ensure_full_lbl()
            self.bg_full_photo = ImageTk.PhotoImage(full_img)
            lbl.config(image=self.bg_full_photo)
            lbl.place(x=0, y=0, relwidth=1, relheight=1)
            lbl.lower()
            if self.app.screen == "game" and self.app.canvas.winfo_ismapped():
                try:
                    bx = self.app.canvas.winfo_rootx() - self.app.root.winfo_rootx()
                    by = self.app.canvas.winfo_rooty() - self.app.root.winfo_rooty()
                    x1 = max(0, min(rw - 1, bx))
                    y1 = max(0, min(rh - 1, by))
                    x2 = max(x1 + 1, min(rw, bx + bw))
                    y2 = max(y1 + 1, min(rh, by + bh))
                    cropped = full_img.crop((x1, y1, x2, y2))
                    if cropped.size != (bw, bh):
                        base_b = Image.new("RGB", (bw, bh), _hex_to_rgb(bg_hex))
                        base_b.paste(cropped, (max(0, x1 - bx), max(0, y1 - by)))
                        cropped = base_b
                    self.bg_photo = ImageTk.PhotoImage(cropped)
                except Exception:
                    self.bg_photo = ImageTk.PhotoImage(render_bg_pil(self.bg_src, bw, bh, opts, bg_hex=bg_hex))
            else:
                self.bg_photo = ImageTk.PhotoImage(render_bg_pil(self.bg_src, bw, bh, opts, bg_hex=bg_hex))
        else:
            self._hide_full_bg()
            self.bg_photo = ImageTk.PhotoImage(render_bg_pil(self.bg_src, bw, bh, opts, bg_hex=bg_hex))
        self.sync_share_bg()

    def change_background(self):
        if not PIL_OK:
            self.app.status.config(text="Pillow 설치 실패로 배경을 쓸 수 없어요.")
            return
        if self.app.started and not self.app.paused and not self.app.game_over \
                and not self.app.counting:
            self.app.pause()

        path = filedialog.askopenfilename(
            title="배경 이미지 선택",
            filetypes=[("이미지 파일", "*.png *.jpg *.jpeg *.bmp *.gif *.webp"),
                       ("모든 파일", "*.*")])
        if not path:
            return
        if self.load_background(path):
            self.app.status.config(text="배경화면을 적용했어요.")
            self.app.save_settings()
            self.app.draw()
            if not self.app.in_match():
                self.app.open_page("bg_editor", self.app.menu.build_bg_editor, True)

    def reset_background(self):
        self.bg_src = None
        self.bg_photo = None
        self.bg_path = None
        self._hide_full_bg()
        self.app.net.set_share_bg("")
        self.app.save_settings()
        self.app.status.config(text="기본 배경으로 되돌렸어요.")
        self.app.draw()


# ==========================================================
# 컨트롤러: MultiplayerController (로비 / 대기실 / 대전 / 관전)
# ==========================================================
class MultiplayerController:
    def __init__(self, app):
        self.app = app
        self.rules = sanitize_rules(None)
        self.custom_rules = None
        self.limits = {}                      # 방장이 설정한 개별 제약 {닉네임: {제약: True}}
        self.room_rules = sanitize_rules(None)   # 참가자가 받은 방장 규칙
        self.room_limits = {}
        self.room_rules_set = False
        self.match_limits = {}
        self.match_rules = sanitize_rules(None)
        self.net_job = None
        self.net_in_match = False       # 대전 진행 중 (결과 신호를 받기 전까지)
        self.target_mode = "RANDOM"
        self.last_attacker = None
        self.match_ids = []
        self.dead_ids = set()
        self.alive_now = 0
        self.match_result = None
        self.players = []
        self.lobby_refs = {}
        self.lobby_rooms = []
        self.spec_target = None         # 지금 보고 있는 상대
        self.spec_data = None
        self.board_job = None
        self.last_snap = None
        self.spectator = False          # 이번 대전을 관전자로 보는 중
        self.spec_view = "auto"         # 관전 화면: auto(1v1듀얼/그리드 자동) / grid / focus
        self.spec_page = 0
        self.spec_boards = {}           # {닉네임: 마지막으로 받은 보드}
        self.elim_rank = {}             # {닉네임: 최종 순위}
        self.hdr_rects = []
        self.grid_rects = []
        self.spec_draw_job = None
        # TETR.IO 스타일 관전 스테이지 상태
        self.spec_stage_frame = None
        self.spec_chat_panel = None
        self.spec_chat_list = None
        self.spec_chat_var = None
        self.spec_chat_cnt = None
        self.spec_chat_entry = None
        self.spec_chat_open = True
        self.spec_stage_cv = None
        self.spec_beam_job = None
        self.spec_auto_cam = False
        self.spec_auto_cam_ts = 0.0
        self.spec_match_start = 0.0
        self.spec_kill_feed = []        # [(text, ts), ...]
        self.spec_beams = []            # [(src, dst, lines, t0), ...]
        self.spec_float_emotes = []     # [(nick, emote, t0, xfrac), ...]
        self.spec_last_atk_seq = {}     # {nick: seq}
        self.spec_last_attacker = {}    # {victim: (attacker, ts)}
        self.spec_hit_flash = {}        # {nick: until_ts}
        self.spec_board_boxes = {}      # {nick: (ox, oy, bw, bh)}
        self.spec_stage_rects = []      # [(x1, y1, x2, y2, act, val), ...]
        self.puyo_sent_total = 0
        self.last_evt_text = ""
        self.last_evt_ts = 0.0
        self.atk_seq = 0
        self.last_atk_to = ""
        self.last_atk_ts = 0.0
        self.last_join = None           # 마지막으로 접속한 방 ("ip"/"online", 값)
        self._rank_shown = False
        self.match_kinds = {}           # 이번 대전 {닉네임: "t" | "p"}
        self.my_kind = "t"              # 대기실/현재 대전 내 게임 종류 ("t" | "p")
        self.attack_carry = 0           # 뿌요→테트리스 공격 변환 이월
        self.atk_mult_carry = 0.0
        self.series_scores = {}
        self.session_wins = {}
        self.series_next_job = None
        self.puyo_view = None           # 활성 PuyoVersusView 참조
        self.puyo_last_score = 0
        self.puyo_last_chain = 0
        self.chat_log = []              # [(nick, text, emote), ...] 최근 40줄
        self.spec_bg_pil = {}           # {nick: PIL.Image} RAM 전용 상대 배경 캐시
        self.spec_bg_photos = {}        # {(nick, bw, bh, dim): PhotoImage} GC 방지 강참조 캐시
        self.spec_bg_requested = set()  # 이번 판 BG_REQ 발송 완료한 닉네임

    def clear_spec_bg(self):
        self.spec_bg_pil.clear()
        self.spec_bg_photos.clear()
        self.spec_bg_requested.clear()

    def _get_spec_bg_photo(self, nick, bw, bh, dim=False):
        if not (PIL_OK and nick and self.app.window.bg_opts.get("show_opp_bg")):
            return None
        pil = self.spec_bg_pil.get(nick)
        if pil is None:
            return None
        bw = max(1, int(bw))
        bh = max(1, int(bh))
        key = (nick, bw, bh, bool(dim))
        photo = self.spec_bg_photos.get(key)
        if photo is None:
            img = pil.resize((bw, bh), RESAMPLE)
            if dim:
                dark = Image.new("RGB", (bw, bh), (8, 8, 20))
                img = Image.blend(img, dark, 0.55)
            photo = ImageTk.PhotoImage(img)
            self.spec_bg_photos[key] = photo
        return photo

    def on_bg_event(self, ev):
        """상대 배경 썸네일 수신 (RAM 전용, 256x512 이하 JPEG 검증)."""
        if not (PIL_OK and self.net_in_match and self.app.window.bg_opts.get("show_opp_bg")):
            return
        nick = str(ev.get("id", ""))[:20]
        if not nick or nick == self.app.net.nickname or nick in self.spec_bg_pil:
            return
        b64 = ev.get("img", "")
        if not isinstance(b64, str) or not (4 <= len(b64) <= 24576):
            return
        try:
            raw = base64.b64decode(b64, validate=True)
            if len(raw) < 4 or raw[0] != 0xFF or raw[1] != 0xD8:
                return
            img = Image.open(io.BytesIO(raw))
            if img.size[0] > 256 or img.size[1] > 512:
                return
            self.spec_bg_pil[nick] = img.convert("RGB")
        except Exception:
            return
        if self.spec_stage_active():
            self.request_spec_draw()
        elif nick == self.spec_target:
            if self.spec_active():
                self.request_spec_draw()
            elif self.puyo_view is not None and self.puyo_view.alive and self.app.screen == "puyo_versus":
                self.puyo_view.refresh_opponent()
            else:
                self.draw_spec()

    def cleanup(self):
        for attr in ("net_job", "board_job", "spec_draw_job", "spec_beam_job"):
            job = getattr(self, attr, None)
            if job is not None:
                try:
                    self.app.root.after_cancel(job)
                except Exception:
                    pass
                setattr(self, attr, None)

    def in_match(self):
        """내가 대전 중인가 (살아 있는 참가자이거나, 관전 중)"""
        if not (self.app.mode == "multi" and self.net_in_match):
            return False
        if self.spectator:
            return True
        if self.my_kind == "p" and self.puyo_view is not None and self.puyo_view.alive:
            return not self.app.game_over
        return self.app.core is not None and not self.app.game_over

    def spec_active(self):
        """관전 화면(격자/크게 보기)을 보여줘야 하나: 관전자이거나 탈락한 참가자"""
        return (self.app.mode == "multi" and bool(self.match_ids)
                and (self.spectator or self.app.game_over))

    def spec_stage_active(self):
        """네트워크 멀티플레이어 관전 시 TETR.IO 전용 풀-스테이지 활성 여부 (로컬 AI 대전 제외)."""
        return (self.spec_active()
                and not self.app.ai_vs.active
                and not (self.app.ai_vs.last_match and not self.app.net.connected))

    def _reset_spec_fx(self):
        self.spec_kill_feed.clear()
        self.spec_beams.clear()
        self.spec_float_emotes.clear()
        self.spec_last_atk_seq.clear()
        self.spec_last_attacker.clear()
        self.spec_hit_flash.clear()
        self.spec_board_boxes.clear()
        self.spec_stage_rects.clear()
        self.spec_auto_cam_ts = 0.0
        self.spec_match_start = time.perf_counter()
        self.puyo_sent_total = 0
        self.last_evt_text = ""
        self.last_evt_ts = 0.0
        self.atk_seq = 0
        self.last_atk_to = ""
        self.last_atk_ts = 0.0
        if self.spec_beam_job is not None:
            try:
                self.app.root.after_cancel(self.spec_beam_job)
            except Exception:
                pass
            self.spec_beam_job = None

    def start_net_poll(self):
        if self.net_job is None:
            self.net_job = self.app.root.after(50, self.net_tick)

    def net_tick(self):
        self.net_job = None
        try:
            while True:
                try:
                    ev = self.app.net.events.get_nowait()
                except queue.Empty:
                    break
                try:
                    self.on_net_event(ev)
                except Exception as e:
                    print(f"[경고] 네트워크 이벤트 처리 오류({ev.get('type')}): {e}")
        finally:
            if self.app.net.connected or self.app.screen in ("lobby", "waiting"):
                try:
                    self.net_job = self.app.root.after(50, self.net_tick)
                except tk.TclError:
                    pass

    def on_net_event(self, ev):
        k = ev.get("type")
        me = self.app.net.nickname
        if k == "ROOMS":
            self.fill_rooms(ev.get("rooms", []))
        elif k == "STATUS":
            txt = ev.get("text", "")
            self.set_net_status(txt)
            if self.app.mode == "multi" and txt:
                if self.app.screen == "game":
                    self.app.status.config(text=txt)
                elif self.puyo_view is not None and self.puyo_view.alive:
                    self.puyo_view.set_status(txt)
        elif k == "CONNECTED":
            if self.app.screen == "lobby":
                self.app.open_page("waiting", self.build_waiting)
        elif k == "JOIN_FAIL":
            reason = str(ev.get("reason", ""))
            was_spec, lj = self.app.net.want_spec, self.last_join
            self.app.net.leave()
            if ev.get("code") == "IN_GAME" and lj and not was_spec:
                if messagebox.askyesno("대전 진행 중", "지금 대전이 진행 중이에요.\n관전으로 입장할까요?"):
                    self.join_again(lj, True)
                    return
            self.set_net_status("입장 실패: " + reason)
        elif k == "ROLE_FAIL":
            self.set_net_status(str(ev.get("reason", "")))
        elif k == "PLAYER_LIST":
            self.players = ev.get("list", [])
            if self.app.screen == "waiting":
                self.refresh_waiting()
        elif k == "RULES":
            self.room_rules = sanitize_rules(ev.get("rules"))
            self.room_limits = sanitize_limits(ev.get("limits"))
            self.room_rules_set = True
            if self.app.screen == "waiting":
                self.refresh_waiting()
        elif k == "CHAT":
            self.on_chat_event(ev)
        elif k == "BG":
            self.on_bg_event(ev)
        elif k == "START":
            flash_window(self.app.root)
            self.app.play("levelup")
            ids = ev.get("players", [])
            kinds = ev.get("kinds") if isinstance(ev.get("kinds"), dict) else {}
            if me in ids:
                self.begin_multiplayer(ev["seed"], ids, ev.get("rules"), ev.get("limits"), kinds=kinds)
            else:                                   # 관전자(방장 포함)는 구경만
                self.begin_spectating(ids, [], kinds=kinds)
        elif k == "SPEC_START":                     # 대전 도중에 관전자로 입장
            kinds = ev.get("kinds") if isinstance(ev.get("kinds"), dict) else {}
            self.begin_spectating(ev.get("players", []), ev.get("dead", []), kinds=kinds)
        elif k == "ATTACK":
            if self.in_match() and not self.spectator:
                raw_n = int(ev.get("lines", 0))
                sender = ev.get("from")
                src_k = self.match_kinds.get(sender, "t")
                dst_k = self.my_kind
                conv, self.attack_carry = convert_attack(raw_n, src_k, dst_k, self.match_rules, self.attack_carry)
                self.last_attacker = sender
                if conv > 0:
                    if dst_k == "p" and self.puyo_view is not None and self.puyo_view.alive:
                        self.puyo_view.receive_attack(sender, conv)
                    elif dst_k == "t" and self.app.core is not None:
                        self.app.core.incoming = min(HEIGHT, self.app.core.incoming + conv)
                        self.app.status.config(text=f"⚠️ {self.last_attacker} 에게 {conv}줄 공격 받음!")
                        self.app.draw()
        elif k == "ELIMINATED":
            pid = ev.get("id")
            self.dead_ids.add(pid)
            self.alive_now = int(ev.get("left", self.alive_now))
            rank_num = self.alive_now + 1
            self.elim_rank[pid] = rank_num
            now = time.perf_counter()
            killer_info = self.spec_last_attacker.get(pid)
            killer = killer_info[0] if (killer_info and now - killer_info[1] <= 10.0) else None
            feed_txt = f"⚔️ {killer} → 💀 {pid} #{rank_num}" if killer else f"💀 {pid} #{rank_num}"
            self.spec_kill_feed.append((now, feed_txt))
            if len(self.spec_kill_feed) > 6:
                self.spec_kill_feed = self.spec_kill_feed[-6:]
            if self.target_mode == pid:
                self.target_mode = "RANDOM"
                self.update_target_button()
            if self.spec_active():
                if self._effective_spec_view() == "focus" and self.spec_target == pid:
                    self.spec_pick_best()           # 보던 사람이 탈락 → 가장 앞선 생존자로
                else:
                    self.update_watch()
                self.request_spec_draw()
                if self.spec_stage_active():
                    self._ensure_spec_beam_loop()
            elif self.spec_target == pid or self.spec_target is None:
                self.spec_pick_best()
            if self.app.screen == "game" and self.app.mode == "multi" and pid != me:
                self.app.status.config(text=f"💀 {pid} 탈락! (남은 {self.alive_now}명)")
                self.app.draw()
        elif k == "BOARD":
            if self.app.mode == "multi":
                d = self.parse_board(ev)
                if d:
                    nick = ev.get("id")
                    self.spec_boards[nick] = d
                    self._on_board_telemetry(nick, d)
                    if self.spec_active():
                        self.request_spec_draw()
                    elif nick == self.spec_target:
                        self.spec_data = d
                        if self.puyo_view is not None and self.puyo_view.alive and self.app.screen == "puyo_versus":
                            self.puyo_view.refresh_opponent()
                        else:
                            self.draw_spec()
        elif k == "HOST_CHANGED":
            host_nick = ev.get("host", "")
            is_me = bool(ev.get("is_me"))
            reason = ev.get("reason", "")
            if is_me and self.room_rules_set:
                self.rules = sanitize_rules(self.room_rules)
                self.limits = sanitize_limits(self.room_limits)
            if is_me:
                msg = "👑 내가 새 방장이 되었어요!"
            elif reason == "manual":
                msg = f"👑 방장이 {host_nick} 님에게 넘어갔어요."
            else:
                msg = f"👑 방장이 {host_nick} 님으로 자동 승계되었어요."
            if self.app.screen == "waiting":
                self.app.open_page("waiting", self.build_waiting)
                self.set_net_status(msg)
            elif self.app.screen == "game" and self.app.mode == "multi":
                self.app.status.config(text=msg)
        elif k == "RECONNECTING":
            grace = int(ev.get("grace", 12))
            msg = f"⚠ 연결이 끊어졌어요! {grace}초 내 자동 재접속 시도 중..."
            self.set_net_status(msg)
            if self.app.screen == "game" and self.app.mode == "multi":
                self.app.status.config(text=msg)
        elif k == "RECONNECTED":
            msg = "✅ 재접속에 성공했어요!"
            self.set_net_status(msg)
            if self.app.mode == "multi":
                if self.app.screen == "game":
                    self.app.status.config(text=msg)
                elif self.puyo_view is not None and self.puyo_view.alive:
                    self.puyo_view.set_status(msg)
                if not self.spectator and not self.app.game_over:
                    self.send_board_now()
                self.update_watch()
        elif k == "PLAYER_OFFLINE":
            pid = ev.get("id", "")
            grace = int(ev.get("grace", 12))
            msg = f"⚠ {pid} 연결 불안정 ({grace}초 재접속 대기 중)"
            self.set_net_status(msg)
            if self.app.screen == "game" and self.app.mode == "multi" and pid != me:
                self.app.status.config(text=msg)
        elif k == "PLAYER_RECONNECTED":
            pid = ev.get("id", "")
            msg = f"✅ {pid} 재접속 완료!"
            self.set_net_status(msg)
            if self.app.screen == "game" and self.app.mode == "multi" and pid != me:
                self.app.status.config(text=msg)
        elif k == "MATCH_SYNC":
            if self.app.mode == "multi" and self.net_in_match:
                dead = ev.get("dead", [])
                self.dead_ids = set(dead)
                self.alive_now = max(0, len(self.match_ids) - len(self.dead_ids))
                self.elim_rank = {n: len(self.match_ids) - i for i, n in enumerate(dead)}
                if self.target_mode in self.dead_ids:
                    self.target_mode = "RANDOM"
                    self.update_target_button()
                self.spec_ensure()
                if self.app.screen == "game":
                    self.app.draw()
        elif k == "RESULT":
            self.handle_match_result(ev)
        elif k in ("ROOM_CLOSED", "DISCONNECTED"):
            self.on_net_lost(k)

    def on_net_lost(self, kind):
        """방이 닫혔거나 연결이 끊김"""
        if self.app.mode == "multi" and self.net_in_match:
            self.net_in_match = False
            self.clear_spec_bg()
            self._reset_spec_fx()
            if self.spectator:
                self.spectator = False
                self.sync_spec_stage()
                self.open_lobby("방이 닫혔거나 연결이 끊어졌어요.")
                return
            self.sync_spec_stage()
            if self.my_kind == "p" and self.puyo_view is not None and self.puyo_view.alive:
                self.app.game_over = True
                self.puyo_view.stop_for_result("연결이 끊어졌어요. 대전이 종료됐어요.")
                self.puyo_view = None
                self.open_lobby("방이 닫혔거나 연결이 끊어졌어요.")
                return
            if not self.app.game_over:
                self.app.end_game()
            self.app.status.config(text="연결이 끊어졌어요. 대전이 종료됐어요.")
            self.app.schedule_results(1500)
            return
        if self.app.screen == "waiting":
            self.open_lobby("방이 닫혔거나 연결이 끊어졌어요.")

    def open_lobby(self, notice=""):
        if not NET_OK:
            messagebox.showwarning(
                "멀티플레이 사용 불가",
                "tetris_net.py 통신 모듈을 찾을 수 없어 멀티플레이를 열 수 없어요.\n"
                "같은 폴더에 tetris_net.py 를 두고 다시 실행해 주세요."
            )
            return
        self.chat_log = []
        self.app.net.flush()
        self.app.open_page("lobby", self.build_lobby)
        self.start_net_poll()
        if notice:
            self.set_net_status(notice)
        else:
            self.refresh_rooms()

    def set_net_status(self, text):
        lab = self.lobby_refs.get("status")
        if lab is not None and self.app.screen in ("lobby", "waiting"):
            try:
                lab.config(text=text)
            except Exception:
                pass

    def make_entry(self, parent, text, width=18):
        th = self.app.th
        e = tk.Entry(parent, width=width, bg=th["C_BG"], fg=th["C_TEXT"],
                     insertbackground=th["C_CYAN"], relief="flat", font=self.app.F(10))
        e.insert(0, text)
        return e

    def build_lobby(self, page):
        th = self.app.th
        body = self.app.page_header(page, "멀티플레이 로비")
        refs = {}
        self.lobby_refs = refs
        self.app.lbl(body, "같은 공유기(와이파이)에 연결된 PC끼리 대전해요. 방화벽에서 UDP 9998 / TCP 9999 를 허용해야 해요.",
                 8, fg=mix(th["C_TEXT"], th["C_PANEL"], 0.35), wraplength=int(560 * self.app.scale),
                 justify="left", anchor="w").pack(fill="x")

        self.app.section(body, "내 닉네임")
        row = tk.Frame(body, bg=th["C_PANEL"])
        row.pack(fill="x")
        refs["nick"] = self.make_entry(row, self.app.net.nickname)
        refs["nick"].pack(side="left", padx=(0, 6))
        self.app.make_button(row, "저장", self.save_nickname, width=6, font=self.app.F(9, True)).pack(side="left")

        self.app.section(body, "🌐 온라인 대전 (와이파이 달라도 OK)")
        row = tk.Frame(body, bg=th["C_PANEL"])
        row.pack(fill="x")
        self.app.make_button(row, "온라인 방 만들기", self.make_online_room, width=16,
                         font=self.app.F(9, True)).pack(side="left", padx=(0, 10))
        refs["code"] = self.make_entry(row, "", 9)
        refs["code"].pack(side="left", padx=(0, 4))
        self.app.make_button(row, "코드로 접속", self.join_online, width=10,
                         font=self.app.F(9, True)).pack(side="left")
        self.app.make_button(row, "👁 코드 관전", lambda: self.join_online(True), width=10,
                         font=self.app.F(9, True)).pack(side="left", padx=(4, 0))

        self.app.section(body, "방 만들기 (방장, 같은 와이파이)")
        row = tk.Frame(body, bg=th["C_PANEL"])
        row.pack(fill="x")
        refs["rname"] = self.make_entry(row, f"{self.app.net.nickname}의 방", 14)
        refs["rname"].pack(side="left", padx=(0, 4))
        self.app.lbl(row, "🔒비번:", 9).pack(side="left")
        refs["pw"] = self.make_entry(row, "", 8)
        refs["pw"].pack(side="left", padx=(2, 6))
        self.app.make_button(row, "방 만들기", self.make_room, width=10, font=self.app.F(9, True)).pack(side="left")

        self.app.section(body, "방 찾기")
        bar = tk.Frame(body, bg=th["C_PANEL"])
        bar.pack(side="bottom", fill="x", pady=(6, 0))
        refs["ip"] = self.make_entry(bar, "", 16)
        refs["ip"].pack(side="left", padx=(0, 4))
        self.app.make_button(bar, "IP 접속", self.join_by_ip, width=7, font=self.app.F(9, True)).pack(side="left")
        self.app.make_button(bar, "👁 IP 관전", lambda: self.join_by_ip(True), width=8,
                         font=self.app.F(9, True)).pack(side="left", padx=(4, 0))
        self.app.make_button(bar, "새로고침", self.refresh_rooms, width=7, font=self.app.F(9, True)).pack(side="right")
        self.app.make_button(bar, "👁 방 관전", lambda: self.join_selected(True), width=9,
                         font=self.app.F(9, True)).pack(side="right", padx=2)
        self.app.make_button(bar, "방 접속", self.join_selected, width=8,
                         font=self.app.F(9, True)).pack(side="right", padx=2)
        self.build_chat_panel(body, refs)
        refs["status"] = self.app.lbl(body, "", 9, fg=th["C_PINK"], anchor="w")
        refs["status"].pack(side="bottom", fill="x")
        frame = tk.Frame(body, bg=th["C_PANEL"])
        frame.pack(fill="both", expand=True)
        sb = tk.Scrollbar(frame, orient="vertical")
        lb = tk.Listbox(frame, bg=th["C_BG"], fg=th["C_TEXT"], selectbackground=th["C_CYAN"],
                        selectforeground=th["C_BG"], highlightthickness=1,
                        highlightbackground=th["C_CYAN"], activestyle="none",
                        font=self.app.F(10), yscrollcommand=sb.set, exportselection=False)
        sb.config(command=lb.yview)
        sb.pack(side="right", fill="y")
        lb.pack(side="left", fill="both", expand=True)
        lb.bind("<Double-Button-1>", lambda e: self.join_selected())
        refs["rooms"] = lb
        self.lobby_rooms = []

    def read_nickname(self):
        """닉네임 칸의 값을 저장하고 돌려줌 (비어 있으면 None)"""
        e = self.lobby_refs.get("nick")
        nick = e.get().strip()[:20] if e is not None else self.app.net.nickname
        if not nick:
            self.set_net_status("닉네임을 입력해 주세요.")
            return None
        if nick != self.app.net.nickname:
            self.app.net.nickname = nick
            self.app.nickname = nick
            self.app.save_settings()
        return nick

    def save_nickname(self):
        if self.read_nickname():
            self.set_net_status(f"닉네임: {self.app.net.nickname}")

    def refresh_rooms(self):
        lb = self.lobby_refs.get("rooms")
        if lb is None:
            return
        lb.delete(0, "end")
        lb.insert("end", "  검색 중...")
        self.lobby_rooms = []
        self.app.net.search_rooms()

    def fill_rooms(self, rooms):
        lb = self.lobby_refs.get("rooms")
        if lb is None or self.app.screen != "lobby":
            return
        lb.delete(0, "end")
        self.lobby_rooms = list(rooms)
        if not rooms:
            lb.insert("end", "  방을 찾지 못했어요. (새로고침 / 아래에 방장 IP 직접 입력)")
        for r in rooms:
            state = " [진행 중]" if r.get("playing") else ""
            sp = f", 👁{r['specs']}" if r.get("specs") else ""
            lk = "🔒 " if r.get("locked") else ""
            lb.insert("end", f"  {lk}{r.get('room', '?')}   ({r.get('count', 1)}/{r.get('max', MAX_PLAYERS)}명{sp})   {r.get('ip', '')}   v{r.get('ver', '?')}{state}")

    def make_room(self):
        nick = self.read_nickname()
        if not nick:
            return
        name = self.lobby_refs["rname"].get().strip()[:30] or f"{nick}의 방"
        pw = self.lobby_refs["pw"].get().strip()[:24] if "pw" in self.lobby_refs else ""
        ok, msg = self.app.net.start_host(name, password=pw)
        if not ok:
            self.set_net_status(msg)
            return
        self.app.open_page("waiting", self.build_waiting)

    def make_online_room(self):
        nick = self.read_nickname()
        if not nick:
            return
        name = self.lobby_refs["rname"].get().strip()[:30] or f"{nick}의 방"
        pw = self.lobby_refs["pw"].get().strip()[:24] if "pw" in self.lobby_refs else ""
        ok, msg = self.app.net.start_online_host(name, password=pw)
        if not ok:
            self.set_net_status(msg)
            return
        self.app.open_page("waiting", self.build_waiting)

    def join_online(self, spectator=False):
        code = self.lobby_refs["code"].get().strip()
        if not code:
            self.set_net_status("방장이 알려준 방 코드를 입력해 주세요.")
            return
        self.join_online_code(code, spectator)

    def join_online_code(self, code, spectator=False):
        if not self.read_nickname():
            return
        self.room_rules_set = False
        self.last_join = ("online", code)
        self.set_net_status(f"방 {code.upper()} " + ("관전으로 " if spectator else "") + "접속 중...")
        pw = self.lobby_refs["pw"].get().strip()[:24] if "pw" in self.lobby_refs else ""
        self.app.net.connect_online(code, spectator, password=pw)

    def join_selected(self, spectator=False):
        lb = self.lobby_refs.get("rooms")
        sel = lb.curselection() if lb is not None else ()
        if not sel or sel[0] >= len(self.lobby_rooms):
            self.set_net_status("목록에서 방을 선택해 주세요.")
            return
        room = self.lobby_rooms[sel[0]]
        if not spectator and room.get("playing"):     # 대전 중인 방 → 관전으로 입장할지 물어봄
            if not messagebox.askyesno("대전 진행 중", "지금 대전이 진행 중이에요.\n관전으로 입장할까요?"):
                return
            spectator = True
        self.connect_to(room.get("ip", ""), spectator)

    def join_by_ip(self, spectator=False):
        ip = self.lobby_refs["ip"].get().strip()
        if not ip:
            self.set_net_status("방장의 IP 주소를 입력해 주세요. (같은 PC 테스트: 127.0.0.1)")
            return
        self.connect_to(ip, spectator)

    def connect_to(self, ip, spectator=False):
        if not self.read_nickname():
            return
        self.room_rules_set = False
        self.last_join = ("ip", ip)
        self.set_net_status(f"{ip} 에 " + ("관전으로 " if spectator else "") + "접속 중...")
        pw = self.lobby_refs["pw"].get().strip()[:24] if "pw" in self.lobby_refs else ""
        self.app.net.connect(ip, spectator, password=pw)

    def join_again(self, last, spectator):
        """입장 실패 후 같은 방에 다시 접속 (대전 중 → 관전으로)"""
        kind, val = last
        if kind == "ip":
            self.connect_to(val, spectator)
        else:
            self.join_online_code(val, spectator)

    def build_waiting(self, page):
        th = self.app.th
        host = self.app.net.is_host
        lk = "🔒 " if self.app.net.room_pw_hash else ""
        title = f"대기실 - {lk}{self.app.net.room_name}" if self.app.net.room_name else "대기실"
        body = self.app.page_header(page, title, back=self.leave_waiting, back_text="← 나가기")
        refs = {}
        self.lobby_refs = refs
        if self.app.net.online:
            info = (f"방 코드:  {self.app.net.code}   (온라인 P2P · 방장 이탈 시 입장 순으로 자동 승계)"
                    if host else f"방 코드:  {self.app.net.code}   · 방장이 시작할 때까지 '준비 완료'를 눌러 주세요.")
        else:
            info = (f"방장 IP: {self.app.net.local_ip()}   (다른 PC에서 '새로고침'하면 이 방이 보여요)"
                    if host else "방장이 시작할 때까지 '준비 완료'를 눌러 주세요.")
        self.app.lbl(body, info, 9, fg=th["C_CYAN"], anchor="w").pack(fill="x")
        refs["count"] = self.app.lbl(body, "", 10, True, fg=th["C_PINK"], anchor="w")
        refs["count"].pack(fill="x", pady=(4, 2))
        if host:
            self.build_rules_panel(body, refs)
            self.build_limits_panel(body, refs)
            self.push_rules_info()
        else:
            refs["rules_sum"] = self.app.lbl(body, "", 8, fg=th["C_CYAN"], anchor="w",
                                         wraplength=int(560 * self.app.scale), justify="left")
            refs["rules_sum"].pack(fill="x")
        bar = tk.Frame(body, bg=th["C_PANEL"])
        bar.pack(side="bottom", fill="x", pady=(6, 0))
        if host:
            refs["btn"] = self.app.make_button(bar, "▶ 게임 시작", self.host_start, width=14,
                                           font=self.app.F(11, True), pady=5)
        else:
            refs["btn"] = self.app.make_button(bar, "준비 완료", self.toggle_ready, width=14,
                                           font=self.app.F(11, True), pady=5)
        refs["btn"].pack(side="left", padx=3)
        self.app.make_button(bar, "📜 패치", lambda: self.app.pages.open_patch_modal(), width=8,
                             font=self.app.F(10, True), pady=5).pack(side="right", padx=3)
        self.app.make_button(bar, "📖 가이드", lambda: self.app.pages.open_guide_modal(), width=9,
                             font=self.app.F(10, True), pady=5).pack(side="right", padx=3)
        refs["role"] = self.app.make_button(bar, "👁 관전으로 전환", self.toggle_role, width=16,
                                        font=self.app.F(10, True), pady=5)
        refs["role"].pack(side="left", padx=3)
        if PUYO_OK:
            refs["kind"] = self.app.make_button(bar, "🧱 내 게임: 테트리스", self.toggle_my_kind, width=18,
                                                font=self.app.F(10, True), pady=5)
            refs["kind"].pack(side="left", padx=3)
        if self.app.net.online and self.app.net.code:
            self.app.make_button(bar, "📋 코드 복사", self.copy_room_code, width=12,
                                 font=self.app.F(9, True), pady=5).pack(side="left", padx=3)
        if host and self.app.net.online:
            refs["transfer"] = self.app.make_button(bar, "👑 방장 넘기기", self.transfer_host, width=14,
                                                font=self.app.F(10, True), pady=5)
            refs["transfer"].pack(side="left", padx=3)
        refs["status"] = self.app.lbl(body, "", 9, fg=th["C_PINK"], anchor="w")
        refs["status"].pack(side="bottom", fill="x")
        frame = tk.Frame(body, bg=th["C_PANEL"])
        frame.pack(fill="both", expand=True)
        sb = tk.Scrollbar(frame, orient="vertical")
        lb = tk.Listbox(frame, bg=th["C_BG"], fg=th["C_TEXT"],
                        selectbackground=mix(th["C_BG"], th["C_CYAN"], 0.25),
                        selectforeground=th["C_TEXT"], highlightthickness=1,
                        highlightbackground=th["C_CYAN"], activestyle="none",
                        font=self.app.F(11), yscrollcommand=sb.set, exportselection=False)
        sb.config(command=lb.yview)
        sb.pack(side="right", fill="y")
        lb.pack(side="left", fill="both", expand=True)
        refs["players"] = lb
        if host:
            lb.bind("<<ListboxSelect>>", self.on_player_select)
        self.refresh_waiting()
        self.start_net_poll()

    def refresh_waiting(self):
        refs = self.lobby_refs
        lb = refs.get("players")
        if lb is None or self.app.screen != "waiting":
            return
        lb.delete(0, "end")
        plist = self.players or self.app.net.players
        limits = self.limits if self.app.net.is_host else self.room_limits
        refs["plist_ids"] = [p.get("id") for p in plist]
        for p in plist:
            me = "  (나)" if p.get("id") == self.app.net.nickname else ""
            off = "  ⚠ 재접속 중" if p.get("offline") else ""
            lim = limits.get(p.get("id"), {})
            ltxt = format_limit_tags(lim)
            tags = ("   🚫 " + ltxt) if ltxt else ""
            sw = self.session_wins.get(p.get("id"), 0)
            if sw > 0:
                tags += f"   🏆{sw}승"
            gk = p.get("kind", "t")
            ktag = " [🟢뿌요]" if gk == "p" else " [🧱테트리스]"
            if p.get("id") == self.app.net.nickname and gk in ("t", "p"):
                self.my_kind = gk
            if p.get("is_host"):
                role = " (관전)" if p.get("spec") else ktag
                lb.insert("end", f"  👑 {p['id']}  - 방장{role}{me}{off}{tags}")
            elif p.get("spec"):
                lb.insert("end", f"  👁 {p['id']}  - 관전{me}{off}")
            else:
                lb.insert("end", f"  {'✅' if p.get('ready') else '⏳'} {p['id']}{ktag}  - "
                                 f"{'준비 완료' if p.get('ready') else '대기 중'}{me}{off}{tags}")
        sel = refs.get("sel_nick")
        if sel in refs["plist_ids"]:
            lb.selection_set(refs["plist_ids"].index(sel))
        elif refs.get("limit_vars") is not None:
            refs["sel_nick"] = None
        self.sync_limit_vars()
        if refs.get("rules_sum") is not None:
            if self.room_rules_set:
                mine = self.room_limits.get(self.app.net.nickname, {})
                txt = "⚔ 방장 규칙: " + rules_text(self.room_rules)
                ft = int(self.room_rules.get("series_target", 1) or 1)
                if ft > 1:
                    txt += f" · 🏆 {ft}선승(FT{ft})"
                mtxt = format_limit_tags(mine)
                if mtxt:
                    txt += "\n🚫 내 제약/핸디캡: " + mtxt
            else:
                txt = "⚔ 공격 규칙은 방장이 정해요 (설정하면 여기에 바로 표시돼요)"
            refs["rules_sum"].config(text=txt)
        n_spec = sum(1 for p in plist if p.get("spec"))
        refs["count"].config(text=f"참가자 {len(plist) - n_spec} / {MAX_PLAYERS}명   ·   👁 관전 {n_spec}명")
        mine = next((p for p in plist if p.get("id") == self.app.net.nickname), None)
        my_spec = bool(mine and mine.get("spec"))
        if refs.get("role") is not None:
            refs["role"].config(text="🎮 참가자로 전환" if my_spec else "👁 관전으로 전환")
        if refs.get("kind") is not None:
            refs["kind"].config(text="🟢 내 게임: 뿌요" if self.my_kind == "p" else "🧱 내 게임: 테트리스")
        self.update_transfer_button()
        if not self.app.net.is_host:
            ready = bool(mine and mine.get("ready"))
            self.app.net.is_ready = ready
            refs["btn"].config(text="준비 취소" if ready else "준비 완료",
                               state="disabled" if my_spec else "normal")

    def toggle_ready(self):
        self.app.net.toggle_ready()
        self.refresh_waiting()

    QUICK_EMOTES = ("👍", "🔥", "😱", "😂", "👏")

    def copy_room_code(self):
        code = self.app.net.code
        if not code:
            return
        try:
            self.app.root.clipboard_clear()
            self.app.root.clipboard_append(code)
            self.set_net_status(f"방 코드 {code} 을(를) 클립보드에 복사했어요!")
        except Exception:
            self.set_net_status(f"방 코드: {code}")

    def build_chat_panel(self, parent, refs):
        th = self.app.th
        cbox = tk.Frame(parent, bg=th["C_PANEL"], highlightthickness=1, highlightbackground=th["C_GRID"])
        cbox.pack(side="bottom", fill="x", pady=(4, 2))
        clb = tk.Listbox(cbox, height=3, bg=th["C_BG"], fg=th["C_TEXT"],
                         font=self.app.F(8), relief="flat", bd=0, highlightthickness=0)
        clb.pack(fill="x", padx=4, pady=(3, 2))
        refs["chat_list"] = clb
        for nick, txt, _ in self.chat_log[-20:]:
            clb.insert("end", f"  {nick}: {txt}")
        if self.chat_log:
            clb.see("end")
        crow = tk.Frame(cbox, bg=th["C_PANEL"])
        crow.pack(fill="x", padx=4, pady=(0, 3))
        ent = self.make_entry(crow, "", 24)
        ent.pack(side="left", padx=(0, 4))
        ent.bind("<Return>", lambda _e: self.send_chat_input())
        refs["chat_in"] = ent
        self.app.make_button(crow, "전송", self.send_chat_input, width=6,
                             font=self.app.F(8, True), pady=2).pack(side="left", padx=3)
        for em in self.QUICK_EMOTES:
            self.app.make_button(crow, em, lambda e=em: self.send_emote(e), width=3,
                                 font=self.app.F(9), pady=1).pack(side="left", padx=1)

    def send_chat_input(self):
        ent = self.lobby_refs.get("chat_in")
        if ent is None:
            return
        txt = ent.get().strip()[:120]
        if not txt:
            return
        ent.delete(0, "end")
        self.app.net.send_chat(txt, emote=False)

    def send_emote(self, em):
        self.app.net.send_chat(em, emote=True)

    def on_chat_event(self, ev):
        nick = str(ev.get("id", "?"))[:20]
        txt = str(ev.get("text", ""))[:100]
        em = bool(ev.get("emote"))
        if not txt:
            return
        self.chat_log.append((nick, txt, em))
        if len(self.chat_log) > 60:
            self.chat_log = self.chat_log[-60:]
        clb = self.lobby_refs.get("chat_list")
        if clb is not None and self.app.screen == "waiting":
            try:
                clb.insert("end", f"  {nick}: {txt}")
                clb.see("end")
            except Exception:
                pass
        if self.spec_chat_list is not None:
            try:
                self.spec_chat_list.insert("end", f"{nick}: {txt}")
                if self.spec_chat_list.size() > 60:
                    self.spec_chat_list.delete(0)
                self.spec_chat_list.see("end")
            except Exception:
                pass
        if self.app.screen == "game" and self.spec_active():
            self.app.status.config(text=f"💬 {nick}: {txt}")
            if self.spec_stage_active():
                self.spec_float_emotes.append((time.perf_counter(), nick, txt, em))
                if len(self.spec_float_emotes) > 8:
                    self.spec_float_emotes = self.spec_float_emotes[-8:]
                self._ensure_spec_beam_loop()

    def toggle_my_kind(self):
        if not PUYO_OK:
            self.set_net_status("puyo.py 모듈이 없어 뿌요 모드를 선택할 수 없어요.")
            return
        nxt = "p" if self.my_kind == "t" else "t"
        ok, msg = self.app.net.set_my_kind(nxt)
        if not ok:
            if msg:
                self.set_net_status(msg)
            return
        self.my_kind = nxt
        self.refresh_waiting()
        self.set_net_status("내 게임: 뿌요뿌요" if nxt == "p" else "내 게임: 테트리스")

    def toggle_role(self):
        """대기실: 참가자 <-> 관전자 전환 (방장도 가능, 방장 권한은 그대로)"""
        ok, msg = self.app.net.toggle_role()
        if not ok and msg:
            self.set_net_status(msg)
        self.refresh_waiting()

    RULE_FIELDS = [("싱글", "a1"), ("더블", "a2"), ("트리플", "a3"), ("테트리스", "a4"),
                   ("T-스핀 ×줄", "tspin_mult"), ("B2B +", "b2b"), ("콤보 %", "combo_pct"),
                   ("퍼펙트 +", "pc"), ("방해줄 상한", "max_garbage"),
                   ("뿌요기준점", "puyo_div"), ("테→뿌 ×", "t2p"), ("뿌→테 ÷", "p2t"), ("뿌요낙하상한", "puyo_max_drop")]

    def build_rules_panel(self, parent, refs):
        """방장 전용 공격 규칙 설정 (프리셋 + 직접 입력)"""
        th = self.app.th
        box = tk.Frame(parent, bg=th["C_PANEL"], highlightthickness=1,
                       highlightbackground=th["C_GRID"])
        box.pack(fill="x", pady=4)
        self.app.lbl(box, "⚔ 공격 규칙 (방장 설정 · 모두에게 똑같이 적용)", 9, True,
                 fg=th["C_PINK"], anchor="w").pack(fill="x", padx=6, pady=(4, 2))
        pr = tk.Frame(box, bg=th["C_PANEL"])
        pr.pack(fill="x", padx=6)
        pnames = list(RULE_PRESETS.keys())
        for idx, name in enumerate(pnames):
            r_i, c_i = divmod(idx, 4)
            self.app.make_button(pr, name, lambda n=name: self.apply_rule_preset(n), width=11,
                             font=self.app.F(9, True)).grid(row=r_i, column=c_i, padx=2, pady=2, sticky="ew")
        r_i, c_i = divmod(len(pnames), 4)
        self.app.make_button(pr, "⭐ 내 프리셋", self.apply_custom_preset, width=11,
                         font=self.app.F(9, True)).grid(row=r_i, column=c_i, padx=2, pady=2, sticky="ew")
        r_j, c_j = divmod(len(pnames) + 1, 4)
        self.app.make_button(pr, "🎲 랜덤 룰렛", self.roll_random_rule, width=11,
                         font=self.app.F(9, True)).grid(row=r_j, column=c_j, padx=2, pady=2, sticky="ew")
        ft_row = tk.Frame(box, bg=th["C_PANEL"])
        ft_row.pack(fill="x", padx=6, pady=(2, 2))
        self.app.lbl(ft_row, "🏆 매치 포맷:", 9, True, fg=th["C_CYAN"]).pack(side="left", padx=(0, 6))
        for ft_v, ft_lbl in ((1, "단판"), (2, "3판 2선승(FT2)"), (3, "5판 3선승(FT3)")):
            self.app.make_button(ft_row, ft_lbl, lambda v=ft_v: self.set_series_target(v), width=13,
                                 font=self.app.F(8, True), pady=2).pack(side="left", padx=2)
        hc_row = tk.Frame(box, bg=th["C_PANEL"])
        hc_row.pack(fill="x", padx=6, pady=(2, 2))
        self.app.lbl(hc_row, "⚖ 선택 핸디캡:", 9, True, fg=th["C_PINK"]).pack(side="left", padx=(0, 4))
        for mv in (0.5, 0.75, 1.0, 1.25, 1.5):
            self.app.make_button(hc_row, f"×{mv:g}", lambda v=mv: self.set_player_handicap(atk_mult=v), width=5,
                                 font=self.app.F(8, True), pady=1).pack(side="left", padx=1)
        for sgv in (0, 2, 4, 6):
            self.app.make_button(hc_row, f"+{sgv}줄", lambda v=sgv: self.set_player_handicap(start_garbage=v), width=5,
                                 font=self.app.F(8, True), pady=1).pack(side="left", padx=1)
        grid = tk.Frame(box, bg=th["C_PANEL"])
        grid.pack(fill="x", padx=6, pady=2)
        ents = {}
        for i, (label, key) in enumerate(self.RULE_FIELDS):
            r, c = divmod(i, 3)
            cell = tk.Frame(grid, bg=th["C_PANEL"])
            cell.grid(row=r, column=c, sticky="w", padx=4, pady=1)
            self.app.lbl(cell, label, 9).pack(side="left")
            e = self.make_entry(cell, "", 4)
            e.pack(side="left", padx=3)
            ents[key] = e
        refs["rule_entries"] = ents
        brow = tk.Frame(box, bg=th["C_PANEL"])
        brow.pack(fill="x", padx=6, pady=(2, 4))
        self.app.make_button(brow, "적용", self.apply_rules_entries, width=8,
                         font=self.app.F(9, True)).pack(side="right", padx=2)
        self.app.make_button(brow, "💾 내 프리셋으로 저장", self.save_custom_preset, width=18,
                         font=self.app.F(9, True)).pack(side="right", padx=2)
        self.fill_rule_entries()

    def fill_rule_entries(self):
        ents = self.lobby_refs.get("rule_entries")
        if not ents:
            return
        vals = {"a1": self.rules["attack"][0], "a2": self.rules["attack"][1],
                "a3": self.rules["attack"][2], "a4": self.rules["attack"][3]}
        for k in ("tspin_mult", "b2b", "combo_pct", "pc", "max_garbage",
                  "puyo_div", "t2p", "p2t", "puyo_max_drop"):
            vals[k] = self.rules[k]
        for k, e in ents.items():
            e.delete(0, "end")
            e.insert(0, str(vals[k]))

    def apply_rule_preset(self, name):
        ft = int(self.rules.get("series_target", 1) or 1)
        r = sanitize_rules(RULE_PRESETS[name])
        r["series_target"] = ft
        self.rules = r
        self.app.save_settings()
        self.push_rules_info()
        self.fill_rule_entries()
        self.set_net_status(f"공격 규칙: {name}")

    def set_series_target(self, target):
        t = max(1, min(5, int(target or 1)))
        self.rules["series_target"] = t
        self.series_scores.clear()
        self.app.save_settings()
        self.push_rules_info()
        self.refresh_waiting()
        lbl = "단판" if t == 1 else f"FT{t} ({t}선승)"
        self.set_net_status(f"매치 포맷: {lbl}")

    def set_player_handicap(self, atk_mult=None, start_garbage=None):
        nick = self.lobby_refs.get("sel_nick")
        if not nick:
            self.set_net_status("아래 목록에서 핸디캡을 설정할 플레이어를 먼저 선택해 주세요.")
            return
        d = self.limits.setdefault(nick, {})
        if atk_mult is not None:
            v = round(max(0.5, min(1.5, float(atk_mult))), 2)
            if abs(v - 1.0) < 0.01:
                d.pop("atk_mult", None)
            else:
                d["atk_mult"] = v
        if start_garbage is not None:
            v = max(0, min(6, int(start_garbage)))
            if v <= 0:
                d.pop("start_garbage", None)
            else:
                d["start_garbage"] = v
        if not d:
            self.limits.pop(nick, None)
        self.push_rules_info()
        self.refresh_waiting()
        self.set_net_status(f"핸디캡 적용 ({nick}): {format_limit_tags(self.limits.get(nick, {})) or '기본'}")

    def roll_random_rule(self):
        name = random.choice(list(RULE_PRESETS.keys()))
        self.apply_rule_preset(name)
        msg = f"🎲 랜덤 규칙 룰렛 결과: [{name}]!"
        self.set_net_status(msg)
        if self.app.net.connected:
            self.app.net.send_chat(msg, emote=False)

    def push_rules_info(self):
        if self.app.net.is_host and self.app.net.connected:
            self.app.net.set_rules_info(self.rules, self.limits)

    def toggle_limit(self, key):
        refs = self.lobby_refs
        nick = refs.get("sel_nick")
        var = refs["limit_vars"][key]
        if not nick:
            var.set(False)
            self.set_net_status("아래 목록에서 제약을 걸 플레이어를 먼저 선택해 주세요.")
            return
        d = self.limits.setdefault(nick, {})
        if var.get():
            d[key] = True
        else:
            d.pop(key, None)
        if not d:
            self.limits.pop(nick, None)
        self.push_rules_info()
        self.refresh_waiting()

    def sync_limit_vars(self):
        refs = self.lobby_refs
        vars_ = refs.get("limit_vars")
        if not vars_:
            return
        cur = self.limits.get(refs.get("sel_nick"), {})
        for k, v in vars_.items():
            v.set(bool(cur.get(k)))

    def update_transfer_button(self):
        refs = self.lobby_refs
        btn = refs.get("transfer")
        if btn is None:
            return
        sel = refs.get("sel_nick")
        plist = self.players or self.app.net.players
        target = next((p for p in plist if p.get("id") == sel), None)
        can = (self.app.net.online and self.app.net.is_host and not self.app.net.in_game
               and target is not None and sel != self.app.net.nickname and not target.get("offline"))
        btn.config(state="normal" if can else "disabled")

    def transfer_host(self):
        """온라인 대기실: 선택한 플레이어에게 방장 권한 넘기기"""
        sel = self.lobby_refs.get("sel_nick")
        if not sel or sel == self.app.net.nickname:
            self.set_net_status("목록에서 방장을 넘길 다른 플레이어를 먼저 선택해 주세요.")
            return
        ok, msg = self.app.net.transfer_host(sel)
        if not ok and msg:
            self.set_net_status(msg)

    def on_player_select(self, event=None):
        refs = self.lobby_refs
        lb, ids = refs.get("players"), refs.get("plist_ids", [])
        sel = lb.curselection() if lb is not None else ()
        if sel and sel[0] < len(ids):
            refs["sel_nick"] = ids[sel[0]]
            self.sync_limit_vars()
            self.update_transfer_button()

    def build_limits_panel(self, parent, refs):
        """방장 전용: 특정 플레이어에게만 거는 제약 (T-스핀 금지 등)"""
        th = self.app.th
        box = tk.Frame(parent, bg=th["C_PANEL"], highlightthickness=1,
                       highlightbackground=th["C_GRID"])
        box.pack(fill="x", pady=2)
        self.app.lbl(box, "🚫 개별 제약 — 아래 목록에서 플레이어를 선택하고 체크", 9, True,
                 fg=th["C_PINK"], anchor="w").pack(fill="x", padx=6, pady=(4, 0))
        row = tk.Frame(box, bg=th["C_PANEL"])
        row.pack(fill="x", padx=6, pady=(0, 4))
        refs["limit_vars"] = {}
        for key, label in LIMIT_KEYS:
            v = tk.BooleanVar(value=False)
            tk.Checkbutton(row, text=label, variable=v, command=lambda k=key: self.toggle_limit(k),
                           bg=th["C_PANEL"], fg=th["C_TEXT"], selectcolor=th["C_BTN"],
                           activebackground=th["C_PANEL"], activeforeground=th["C_CYAN"],
                           font=self.app.F(9), takefocus=0, cursor="hand2").pack(side="left", padx=4)
            refs["limit_vars"][key] = v

    def apply_custom_preset(self):
        if not self.custom_rules:
            self.set_net_status("저장된 내 프리셋이 없어요. 값을 입력하고 '내 프리셋으로 저장'을 눌러 주세요.")
            return
        self.rules = sanitize_rules(self.custom_rules)
        self.app.save_settings()
        self.push_rules_info()
        self.fill_rule_entries()
        self.set_net_status("공격 규칙: 내 프리셋")

    def save_custom_preset(self):
        if not self.apply_rules_entries():
            return
        self.custom_rules = sanitize_rules(self.rules)
        self.app.save_settings()
        self.set_net_status("현재 값을 내 프리셋으로 저장했어요.")

    def apply_rules_entries(self):
        """입력칸 값을 읽어 공격 규칙으로 적용. 숫자가 아니면 False"""
        ents = self.lobby_refs.get("rule_entries")
        if not ents or self.app.screen != "waiting":
            return True
        try:
            if any(not e.winfo_exists() for e in ents.values()):
                return True
            v = {k: int(e.get().strip()) for k, e in ents.items()}
        except (ValueError, tk.TclError):
            self.set_net_status("공격 규칙에는 숫자만 입력해 주세요.")
            return False
        self.rules = sanitize_rules({
            "attack": [v["a1"], v["a2"], v["a3"], v["a4"]], "tspin_mult": v["tspin_mult"],
            "b2b": v["b2b"], "combo_pct": v["combo_pct"], "pc": v["pc"],
            "max_garbage": v["max_garbage"], "puyo_div": v["puyo_div"],
            "t2p": v["t2p"], "p2t": v["p2t"], "puyo_max_drop": v["puyo_max_drop"],
            "series_target": int(self.rules.get("series_target", 1) or 1)})
        self.app.save_settings()
        self.push_rules_info()
        self.fill_rule_entries()                 # 범위를 벗어난 값은 보정돼서 표시됨
        self.set_net_status("공격 규칙을 적용했어요.")
        return True

    def host_start(self, silent=False, force_ready=False):
        self.series_next_job = None
        if not force_ready and not self.apply_rules_entries():
            return
        ids = {p.get("id") for p in (self.players or self.app.net.players)}
        limits = {n: d for n, d in self.limits.items() if n in ids}
        ok, msg = self.app.net.start_game(self.rules, limits, force_ready=force_ready)
        if not ok:
            self.set_net_status(msg)
            if not silent:
                messagebox.showwarning("시작할 수 없어요", msg)
            else:
                self.series_scores.clear()

    def leave_waiting(self):
        if self.series_next_job is not None:
            try:
                self.app.root.after_cancel(self.series_next_job)
            except Exception:
                pass
            self.series_next_job = None
        self.series_scores.clear()
        self.session_wins.clear()
        self.room_rules_set = False
        self.chat_log = []
        if self.spec_chat_list is not None:
            try:
                self.spec_chat_list.delete(0, "end")
            except Exception:
                pass
        self.app.net.leave()
        self.open_lobby()

    def begin_multiplayer(self, seed, ids, rules=None, limits=None, kinds=None):
        """모두가 같은 시드 + 같은 공격 규칙으로 동시에 시작 (공정함)"""
        if self.app.results_job is not None:
            try:
                self.app.root.after_cancel(self.app.results_job)
            except Exception:
                pass
            self.app.results_job = None
        if self.series_next_job is not None:
            try:
                self.app.root.after_cancel(self.series_next_job)
            except Exception:
                pass
            self.series_next_job = None
        self.match_rules = sanitize_rules(rules)
        self.match_limits = sanitize_limits(limits).get(self.app.net.nickname, {})
        self.match_ids = list(ids)
        self.match_kinds = {n: (kinds.get(n) if isinstance(kinds, dict) and kinds.get(n) in ("t", "p") else "t")
                            for n in ids}
        self.my_kind = self.match_kinds.get(self.app.net.nickname, "t")
        self.attack_carry = 0
        self.atk_mult_carry = 0.0
        if self.series_next_job is not None:
            try:
                self.app.root.after_cancel(self.series_next_job)
            except Exception:
                pass
            self.series_next_job = None
        self.puyo_view = None
        self.puyo_last_score = 0
        self.puyo_last_chain = 0
        self.dead_ids = set()
        self.alive_now = len(ids)
        self.target_mode = "RANDOM"
        self.last_attacker = None
        self.match_result = None
        self.net_in_match = True
        self.spec_target = None
        self.spec_data = None
        self.clear_spec_bg()
        self.last_snap = None
        self.spectator = False
        self.spec_boards = {}
        self.clear_spec_bg()
        self.elim_rank = {}
        self._reset_spec_fx()
        self.spec_view = "auto"
        self.spec_page = 0
        self._rank_shown = None
        self.sync_spec_stage()
        if not self.app.ai_vs.active:
            self.app.ai_vs.last_match = False
        self.app.mode = "multi"
        self.app.game_over = False
        sg = int(self.match_limits.get("start_garbage", 0) or 0)
        if self.my_kind == "p" and PUYO_OK and PuyoVersusView is not None:
            self.app.open_page("puyo_versus", self.build_puyo_versus, seed)
            if sg > 0 and self.puyo_view is not None:
                self.puyo_view.core.add_incoming(min(18, sg * 3))
                self.puyo_view.core.drop_incoming()
            self.spec_pick_best()
            self.send_board_now()
            if self.board_job is not None:
                self.app.root.after_cancel(self.board_job)
            self.board_job = self.app.root.after(200, self.board_loop)
            return
        self.app.goto_game()
        self.app.restart(seed=seed)
        self.app.update_mode_widgets()
        self.app.status.config(text="대전 시작! Tab = 공격 대상, V = 상대 화면 바꾸기")
        self.app.start_game()
        if sg > 0 and self.app.core is not None:
            self.app.core.apply_start_garbage(sg)
        self.spec_ensure()
        if self.board_job is not None:
            self.app.root.after_cancel(self.board_job)
        self.board_job = self.app.root.after(200, self.board_loop)

    def build_puyo_versus(self, page, seed):
        view = PuyoVersusView(self.app, page, seed=seed, rules=self.match_rules)
        self.puyo_view = view
        self.app.page_closer = view.close
        self.app.page_key = view.on_key

    def send_puyo_attack(self, count):
        if not (self.in_match() and not self.spectator and count > 0):
            return
        if self.app.ai_vs.active:
            self.app.ai_vs.receive_player_attack(int(count))
            return
        cnt = int(count)
        am = float(self.match_limits.get("atk_mult", 1.0) or 1.0)
        cnt, self.atk_mult_carry = apply_handicap_attack(cnt, am, self.atk_mult_carry)
        if cnt <= 0:
            return
        target = self.resolve_target()
        self.puyo_sent_total += cnt
        self.atk_seq += 1
        self.last_atk_to = f"{self.atk_seq}:{target}:{cnt}"
        self.last_atk_ts = time.perf_counter()
        if self.puyo_view is not None and getattr(self.puyo_view.core, "chain", 0) >= 2:
            self.last_evt_text = f"{self.puyo_view.core.chain} CHAIN!"
            self.last_evt_ts = self.last_atk_ts
        self.app.net.send_attack(target, cnt)

    def on_puyo_dead(self):
        """뿌요 참가자 탈락: 네트워크 보고 후 관전(격자) 화면으로 전환"""
        if self.app.game_over:
            return
        if self.puyo_view is not None:
            self.puyo_last_score = self.puyo_view.core.score
            self.puyo_last_chain = self.puyo_view.core.max_chain
        self.app.game_over = True
        if self.board_job is not None:
            try:
                self.app.root.after_cancel(self.board_job)
            except Exception:
                pass
            self.board_job = None
        if self.app.ai_vs.active:
            self.app.ai_vs.on_player_dead()
            return
        self.app.net.report_dead()
        if self.net_in_match:
            self.puyo_view = None
            self.spec_view = "auto"
            self.spec_page = 0
            self.app.goto_game()
            self.sync_spec_stage()
            self.update_watch()
            self.app.status.config(text="💀 탈락! 남은 플레이어를 관전 중이에요.")
            self.app.draw()
            self.app.draw()

    def build_puyo_results(self, page, info):
        th = self.app.th
        body = self.app.page_header(page, "PUYO VERSUS RESULT", back=self.app.exit_results_to_menu)
        win = info.get("winner") == self.app.net.nickname
        head = "🏆 VICTORY!" if win else f"우승: {info.get('winner') or '-'}"
        self.app.lbl(body, head, 18, True, fg=th["C_CYAN"] if win else th["C_PINK"]).pack(pady=(8, 4))
        if info.get("series_msg"):
            self.app.lbl(body, info["series_msg"].strip(" ()"), 11, True, fg=th["C_TEXT"]).pack(pady=(0, 4))
        rank = info.get("rank")
        rows = [
            ("내 순위", f"{rank}위" if rank else "-"),
            ("점수", f"{info.get('score', 0):,}"),
            ("최대 연쇄", f"{info.get('max_chain', 0)} 연쇄"),
        ]
        self.app.kv_rows(body, rows)
        ranking = info.get("ranking") or []
        if ranking:
            self.app.section(body, "최종 순위")
            for i, name in enumerate(ranking[:10], 1):
                mark = "  (나)" if name == self.app.net.nickname else ""
                ktag = " [뿌요]" if self.match_kinds.get(name) == "p" else " [테트리스]"
                self.app.lbl(body, f"  {i}위. {name}{ktag}{mark}", 10,
                             fg=th["C_CYAN"] if i == 1 else th["C_TEXT"], anchor="w").pack(fill="x")
        bar = tk.Frame(body, bg=th["C_PANEL"])
        bar.pack(side="bottom", pady=(12, 4))
        again_lbl = "다시 AI 대전" if (self.app.ai_vs.last_match and not self.app.net.connected) else "대기실로"
        self.app.make_button(bar, again_lbl, self.app.play_again, width=12,
                             font=self.app.F(10, True), pady=5).pack(side="left", padx=4)
        self.app.make_button(bar, "메인 메뉴", self.app.exit_results_to_menu, width=12,
                             font=self.app.F(10, True), pady=5).pack(side="left", padx=4)

    def draw_puyo_opponent(self, cv, lbl_opp, btn_target):
        if btn_target is not None:
            t = "랜덤" if self.target_mode == "RANDOM" else ("반격" if self.target_mode == "COUNTER" else self.target_mode)
            btn_target.config(text=f"대상: {t} (Tab)")
        th = self.app.th
        cv.delete("all")
        w = max(80, int(cv["width"]))
        h = max(160, int(cv["height"]))
        nick = self.spec_target
        if lbl_opp is not None:
            lbl_opp.config(text=f"👁 {nick or '상대 화면'} (V)")
        d = self.spec_boards.get(nick) if nick else None
        if not d:
            cv.create_text(w / 2, h / 2, text="대기 중...", fill=th["C_CYAN"], font=(FONT, 9, "bold"))
            return
        bw_c = PUYO_W if d.get("k") == "p" else WIDTH
        bh_c = PUYO_VISIBLE_H if d.get("k") == "p" else HEIGHT
        c2 = max(4, min(w // bw_c, h // bh_c))
        ox = (w - bw_c * c2) // 2
        oy = (h - bh_c * c2) // 2
        dim = (nick in self.dead_ids)
        bg_ph = self._get_spec_bg_photo(nick, bw_c * c2, bh_c * c2, dim=dim)
        if bg_ph is not None:
            cv.create_image(ox, oy, image=bg_ph, anchor="nw")
        self.paint_snapshot(cv, d, ox, oy, c2, th, dim=dim)

    def alive_others(self):
        me = self.app.net.nickname
        return [p for p in self.match_ids if p != me and p not in self.dead_ids]

    def resolve_target(self):
        others = self.alive_others()
        if self.target_mode == "COUNTER":
            return self.last_attacker if self.last_attacker in others else "RANDOM"
        return self.target_mode if self.target_mode in others else "RANDOM"

    def cycle_target(self):
        if self.app.mode != "multi" or self.spec_active():
            return
        options = ["RANDOM", "COUNTER"] + self.alive_others()
        cur = self.target_mode if self.target_mode in options else "RANDOM"
        self.target_mode = options[(options.index(cur) + 1) % len(options)]
        self.update_target_button()
        self.app.status.config(text=f"🎯 공격 대상: {self.target_mode}")

    def update_target_button(self):
        names = {"RANDOM": "무작위", "COUNTER": "반격 (나를 공격한 사람)"}
        self.app.btn_target.config(text=f"🎯 {names.get(self.target_mode, self.target_mode)}  [Tab]")

    def after_lock_multi(self, o):
        """공격 전송 / 방해줄 알림 (점수·공격력 계산은 GameCore 가 함)"""
        if o["canceled"]:
            o["msgs"].append(f"🛡️ {o['canceled']}줄 상쇄!")
        if o["garbage"]:
            o["msgs"].append(f"⚠️ 방해줄 {o['garbage']}줄 올라옴")
            self.app.play("garbage")
        now = time.perf_counter()
        evt = ""
        if o.get("pc"):
            evt = "ALL CLEAR!"
        elif o.get("tspin"):
            evt = f"T-SPIN {o.get('cleared', 0)}" if o.get("cleared", 0) else "T-SPIN"
        elif o.get("cleared", 0) >= 4:
            evt = "TETRIS!"
        elif o.get("b2b") and o.get("cleared", 0) > 0:
            evt = "B2B!"
        if evt:
            self.last_evt_text = evt[:16]
            self.last_evt_ts = now
        if o["attack"] > 0 and self.net_in_match:
            if self.app.ai_vs.active:
                sent_atk = int(o["attack"])
                self.app.ai_vs.receive_player_attack(sent_atk)
                target = f"AI({self.app.ai_vs.ai_level})"
            else:
                am = float(self.match_limits.get("atk_mult", 1.0) or 1.0)
                sent_atk, self.atk_mult_carry = apply_handicap_attack(o["attack"], am, self.atk_mult_carry)
                target = self.resolve_target()
                if sent_atk > 0:
                    self.atk_seq += 1
                    self.last_atk_to = f"{self.atk_seq}:{target}:{sent_atk}"
                    self.last_atk_ts = now
                    self.app.net.send_attack(target, sent_atk)
            if sent_atk > 0:
                o["msgs"].append(f"💥 {sent_atk}줄 공격 → {target if target != 'RANDOM' else '무작위'}")
                self.app.play("attack")

    def spec_cell(self):
        return max(10, int(self.app.cell * 0.5))

    @staticmethod
    def parse_board(ev):
        """받은 보드 스냅샷 검증 (테트리스 k='t' / 뿌요 k='p', 이상한 값이면 None)"""
        b = ev.get("b")
        gk = ev.get("k", "t")
        if gk not in ("t", "p"):
            gk = "t"
        if gk == "p":
            if not (isinstance(b, str) and len(b) == PUYO_W * PUYO_TOTAL_H
                    and all(ch in "012345" for ch in b)):
                return None
        else:
            if not (isinstance(b, str) and len(b) == WIDTH * HEIGHT
                    and all(ch in "012345678" for ch in b)):
                return None
        d = {"b": b, "k": gk}
        for key in ("pi", "r", "x", "y", "sc", "ln", "inc"):
            v = ev.get(key, 0)
            d[key] = v if isinstance(v, int) and not isinstance(v, bool) else 0
        if gk == "p":
            if not (d["pi"] == -1 or (11 <= d["pi"] <= 44)):
                d["pi"] = -1
            d["r"] = d["r"] % 4
        if "h" in ev:
            hv = ev.get("h")
            if isinstance(hv, int) and not isinstance(hv, bool) and -1 <= hv <= 6:
                d["h"] = hv
        if "nx" in ev and isinstance(ev.get("nx"), list):
            nx = [x for x in ev.get("nx")[:3] if isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= 6]
            d["nx"] = nx
        for ek, hi in (("pc", 99999), ("atk", 99999), ("cmb", 99), ("b2b", 99), ("el", 36000)):
            if ek in ev:
                v = ev.get(ek)
                if isinstance(v, int) and not isinstance(v, bool):
                    d[ek] = max(0, min(hi, v))
        if "evt" in ev and isinstance(ev.get("evt"), str):
            d["evt"] = ev.get("evt")[:16]
        if "to" in ev and isinstance(ev.get("to"), str):
            d["to"] = ev.get("to")[:40]
        return d

    def spec_pick_best(self):
        """살아 있는 사람 중 줄을 가장 많이 지운 사람을 고름 (모르면 첫 번째)"""
        others = self.alive_others()
        if not others:
            self.update_spec_button()
            return
        self.set_spec(max(others, key=lambda p: (self.spec_boards.get(p) or {}).get("ln", -1)))

    def spec_ensure(self):
        """보고 있는 상대가 없거나 탈락했으면 살아 있는 다른 사람으로 자동 변경"""
        if self.app.mode != "multi":
            return
        if self.spec_target is None or (not self.spec_active()
                                        and self.spec_target not in self.alive_others()):
            self.spec_pick_best()
        else:
            self.update_spec_button()

    def set_spec(self, nick):
        self.spec_target = nick
        self.spec_data = (self.spec_boards.get(nick) if nick else None)
        self.update_watch()
        self.update_spec_button()
        self.draw_spec()

    def cycle_spec(self, step=1):
        if self.app.mode != "multi" or self.spec_active():
            return
        others = self.alive_others()
        if not others:
            return
        i = others.index(self.spec_target) if self.spec_target in others else -step
        self.set_spec(others[(i + step) % len(others)])

    def update_spec_button(self):
        self.app.btn_spec.config(text="👁 상대 바꾸기 [V]")

    def draw_spec(self):
        if self.app.mode != "multi" or self.app.screen != "game":
            return
        th, cv, c = self.app.th, self.app.spec_cv, self.spec_cell()
        cv.delete("all")
        self.app.spec_title.config(text=f"👁 {self.spec_target or '상대 화면'}")
        d = self.spec_data
        if not d:
            for i in range(1, WIDTH):
                cv.create_line(i * c, 0, i * c, HEIGHT * c, fill=th["C_GRID"])
            for j in range(1, HEIGHT):
                cv.create_line(0, j * c, WIDTH * c, j * c, fill=th["C_GRID"])
            cv.create_text(WIDTH * c / 2, HEIGHT * c / 2, text="대기 중...",
                           fill=th["C_CYAN"], font=(FONT, 10, "bold"))
            self.app.spec_info.config(text="")
            return
        if d.get("k") == "p":
            c2 = max(4, min((WIDTH * c) // PUYO_W, (HEIGHT * c) // PUYO_VISIBLE_H))
            ox = (WIDTH * c - PUYO_W * c2) // 2
            oy = (HEIGHT * c - PUYO_VISIBLE_H * c2) // 2
            cv.create_rectangle(ox - 1, oy - 1, ox + PUYO_W * c2 + 1, oy + PUYO_VISIBLE_H * c2 + 1,
                                outline=th["C_CYAN"], fill=th["C_BG"])
            bg_ph = self._get_spec_bg_photo(self.spec_target, PUYO_W * c2, PUYO_VISIBLE_H * c2)
            if bg_ph is not None:
                cv.create_image(ox, oy, image=bg_ph, anchor="nw")
            gcol = th.get("C_GRID_IMG", th["C_GRID"]) if bg_ph else th["C_GRID"]
            for i in range(1, PUYO_W):
                cv.create_line(ox + i * c2, oy, ox + i * c2, oy + PUYO_VISIBLE_H * c2, fill=gcol)
            for j in range(1, PUYO_VISIBLE_H):
                cv.create_line(ox, oy + j * c2, ox + PUYO_W * c2, oy + j * c2, fill=gcol)
            self.paint_snapshot(cv, d, ox, oy, c2, th)
            self.app.spec_info.config(text=f"SCORE {d['sc']:,}  |  PUYO {d['ln']}  |  ⚠{d['inc']}")
        else:
            bg_ph = self._get_spec_bg_photo(self.spec_target, WIDTH * c, HEIGHT * c)
            if bg_ph is not None:
                cv.create_image(0, 0, image=bg_ph, anchor="nw")
            gcol = th.get("C_GRID_IMG", th["C_GRID"]) if bg_ph else th["C_GRID"]
            for i in range(1, WIDTH):
                cv.create_line(i * c, 0, i * c, HEIGHT * c, fill=gcol)
            for j in range(1, HEIGHT):
                cv.create_line(0, j * c, WIDTH * c, j * c, fill=gcol)
            self.paint_snapshot(cv, d, 0, 0, c, th)
            n = max(0, min(d["inc"], HEIGHT))
            if n:
                cv.create_rectangle(WIDTH * c - 5, (HEIGHT - n) * c, WIDTH * c - 1, HEIGHT * c,
                                    fill="#FF3B3B", outline="")
            self.app.spec_info.config(text=f"SCORE {d['sc']:,}  |  LINES {d['ln']}")

    def board_snapshot(self):
        now = time.perf_counter()
        el = int(max(0, min(36000, now - self.spec_match_start))) if self.spec_match_start > 0 else 0
        evt = self.last_evt_text if (self.last_evt_text and now - self.last_evt_ts <= 1.2) else ""
        to = self.last_atk_to if (self.last_atk_to and now - self.last_atk_ts <= 1.0) else ""
        if self.my_kind == "p" and self.puyo_view is not None and self.puyo_view.alive:
            pc = self.puyo_view.core
            base = pc.board_snapshot()
            b, pi, r, x, y, sc, ln, inc, gk = base
            d = {
                "b": b, "pi": pi, "r": r, "x": x, "y": y,
                "sc": sc, "ln": ln, "inc": inc, "k": gk,
                "h": -1, "nx": [],
                "pc": int(getattr(pc, "pairs_placed", 0)),
                "atk": int(self.puyo_sent_total),
                "cmb": max(0, int(getattr(pc, "chain", 0))),
                "b2b": 0, "el": el,
            }
            if evt:
                d["evt"] = evt
            if to:
                d["to"] = to
            return d
        c = self.app.core
        if c is None:
            return None
        b = "".join(str(v) for row in c.board for v in row)
        d = {
            "b": b,
            "pi": c.piece_index if c.active else -1,
            "r": c.rot, "x": c.x, "y": c.y,
            "sc": c.score, "ln": c.lines, "inc": c.incoming, "k": "t",
            "h": c.hold_index if c.hold_index is not None else -1,
            "nx": list(c.queue[:3]),
            "pc": int(sum(c.stats.get("pieces", []))),
            "atk": int(c.stats.get("attack", 0)),
            "cmb": max(0, int(c.combo)),
            "b2b": max(0, int(c.b2b_streak)),
            "el": el,
        }
        if evt:
            d["evt"] = evt
        if to:
            d["to"] = to
        return d

    def send_board_now(self):
        if self.app.net.connected:
            snap = self.board_snapshot()
            if snap is not None:
                self.last_snap = snap
                self.app.net.send_board(snap)

    def board_loop(self):
        """내 화면을 0.2초마다 (바뀐 경우에만) 전송"""
        self.board_job = None
        if self.app.mode != "multi" or not self.app.net.connected:
            return
        snap = self.board_snapshot()
        if snap is None:
            return
        if snap != self.last_snap:
            self.last_snap = snap
            self.app.net.send_board(snap)
        if self.net_in_match and not self.app.game_over:
            self.board_job = self.app.root.after(200, self.board_loop)

    def begin_spectating(self, ids, dead, kinds=None):
        """관전자로 대전 구경 시작 (대전 시작 때, 또는 진행 중인 방에 들어왔을 때)"""
        self.match_rules = sanitize_rules(None)
        self.match_limits = {}
        self.match_ids = list(ids)
        self.match_kinds = {n: (kinds.get(n) if isinstance(kinds, dict) and kinds.get(n) in ("t", "p") else "t")
                            for n in ids}
        self.puyo_view = None
        self.dead_ids = set(dead)
        self.elim_rank = {n: len(ids) - i for i, n in enumerate(dead)}   # 먼저 탈락할수록 낮은 순위
        self.alive_now = len(ids) - len(dead)
        self.target_mode = "RANDOM"
        self.last_attacker = None
        self.match_result = None
        self.net_in_match = True
        self.spectator = True
        self.spec_target = None
        self.spec_data = None
        self.clear_spec_bg()
        self.spec_boards = {}
        self._reset_spec_fx()
        self.spec_view, self.spec_page = "auto", 0
        self._rank_shown = None
        self.app.ai_vs.last_match = False
        self.last_snap = None
        self.app.mode = "multi"
        self.app.goto_game()
        self.app.restart()
        self.app.update_mode_widgets()
        self.refresh_spec_panel()
        self.sync_spec_stage()
        self.app.status.config(text="👁 관전 중 — G: 뷰 전환, A: 오토캠, ←/→: 이동, 1~5: 이모트, ESC: 나가기")
        self.update_watch()
        self.app.draw()

    def back_to_waiting(self):
        """관전하던 대전이 끝나면 대기실로 (다음 판에 참가자로 바꿀 수 있음)"""
        self.app.results_job = None
        if self.app.mode == "multi" and self.spectator and self.app.net.connected:
            self.spectator = False
            self._reset_spec_fx()
            self.sync_spec_stage()
            self.app.open_page("waiting", self.build_waiting)

    def grid_order(self):
        """관전 화면에 보여줄 사람들 (나 제외, 생존자 먼저)"""
        me = self.app.net.nickname
        others = [p for p in self.match_ids if p != me]
        return [p for p in others if p not in self.dead_ids] + \
               [p for p in others if p in self.dead_ids]

    def grid_pages(self):
        return max(1, -(-len(self.grid_order()) // GRID_PAGE))

    def grid_page_ids(self):
        self.spec_page = max(0, min(self.spec_page, self.grid_pages() - 1))
        return self.grid_order()[self.spec_page * GRID_PAGE:(self.spec_page + 1) * GRID_PAGE]

    def _effective_spec_view(self):
        if self.spec_view == "auto":
            return "vs" if len(self.grid_order()) <= 2 else "grid"
        if self.spec_view in ("single", "focus"):
            return "focus"
        return "grid"

    def _ensure_focus_target(self):
        order = self.grid_order()
        if not order:
            self.spec_target = None
            return
        if self.spec_target not in order:
            alive = [p for p in order if p not in self.dead_ids]
            self.spec_target = max(alive, key=lambda p: (self.spec_boards.get(p) or {}).get("ln", -1)) \
                if alive else order[0]

    def _request_opp_bg_if_needed(self, nick):
        if (PIL_OK and not self.app.ai_vs.active and self.net_in_match
                and self.app.window.bg_opts.get("show_opp_bg")
                and nick and nick not in self.spec_bg_requested):
            if self.app.net.request_bg(nick):
                self.spec_bg_requested.add(nick)

    def update_watch(self):
        """방장에게 '지금 이 사람들 화면을 보내줘'라고 알림 (격자는 현재 페이지 사람들만)"""
        if self.app.mode != "multi" or not self.app.net.connected:
            return
        if self.spec_stage_active():
            mode = self._effective_spec_view()
            if mode == "vs":
                targets = self.grid_order()[:2]
                for t in targets:
                    self._request_opp_bg_if_needed(t)
            elif mode == "grid":
                targets = self.grid_page_ids()
            else:
                self._ensure_focus_target()
                order = self.grid_order()
                targets = ([self.spec_target] if self.spec_target else []) + [
                    p for p in order if p != self.spec_target
                ][:5]
                if self.spec_target:
                    self._request_opp_bg_if_needed(self.spec_target)
        elif self.spec_active() and self.spec_view == "grid":
            targets = self.grid_page_ids()
        else:
            targets = [self.spec_target] if self.spec_target else []
            self._request_opp_bg_if_needed(self.spec_target)
        self.app.net.set_watch(targets)

    def toggle_spec_view(self):
        if not self.spec_active():
            return
        if self.spec_stage_active():
            mode = self._effective_spec_view()
            if mode == "focus":
                self.spec_view = "auto"
            else:
                self.spec_view = "focus"
                self._ensure_focus_target()
        else:
            if self.spec_view == "grid":
                self._ensure_focus_target()
                self.spec_view = "single"
            else:
                self.spec_view = "grid"
        self.update_watch()
        self.app.draw()

    def spec_step(self, step):
        if not self.spec_active():
            return
        mode = self._effective_spec_view() if self.spec_stage_active() else self.spec_view
        if mode == "grid":
            self.spec_page = (self.spec_page + step) % self.grid_pages()
        else:
            order = self.grid_order()
            if not order:
                return
            i = order.index(self.spec_target) if self.spec_target in order else -step
            self.spec_target = order[(i + step) % len(order)]
        self.update_watch()
        self.app.draw()

    def spec_key(self, key):
        if key == "g":
            self.toggle_spec_view()
        elif key == "a" and self.spec_stage_active():
            self.spec_auto_cam = not self.spec_auto_cam
            self.app.draw()
        elif key == "left":
            self.spec_step(-1)
        elif key in ("right", "v"):
            self.spec_step(1)
        elif key in ("1", "2", "3", "4", "5"):
            self.send_emote(self.QUICK_EMOTES[int(key) - 1])
        elif key == "escape" and self.spec_stage_active():
            self.leave_match()
            self.app.go_menu()
        else:
            return False
        return True

    def on_canvas_click(self, event):
        if self.app.screen != "game" or not self.spec_active():
            return
        x, y = event.x, event.y
        for x1, y1, x2, y2, act in self.hdr_rects:
            if x1 <= x < x2 and y1 <= y < y2:
                if act == "prev":
                    self.spec_step(-1)
                elif act == "next":
                    self.spec_step(1)
                else:
                    self.toggle_spec_view()
                return
        if self.spec_view == "grid":
            for x1, y1, x2, y2, nick in self.grid_rects:
                if x1 <= x < x2 and y1 <= y < y2:
                    self.spec_target = nick
                    self.spec_view = "single"
                    self.update_watch()
                    self.app.draw()
                    return
        else:
            self.toggle_spec_view()

    def request_spec_draw(self):
        """보드가 자주 와도 화면은 부하에 맞춰 주기적으로만 다시 그림"""
        if self.spec_draw_job is None:
            delay = 150 if (self.spec_stage_active() and self._effective_spec_view() == "grid"
                            and len(self.grid_order()) >= 5) else 80
            self.spec_draw_job = self.app.root.after(delay, self._spec_draw_now)

    def _spec_draw_now(self):
        self.spec_draw_job = None
        if self.app.screen == "game" and self.spec_active():
            self.app.draw()

    def refresh_rank(self):
        lb = self.app.rank_lb
        lb.delete(0, "end")
        me = self.app.net.nickname
        ids = list(self.match_ids)
        alive = [p for p in ids if p not in self.dead_ids]
        alive.sort(key=lambda p: -((self.spec_boards.get(p) or {}).get("ln", -1)))
        for p in alive:
            d = self.spec_boards.get(p)
            lb.insert("end", f"▶ {p}{'  (나)' if p == me else ''}" + (f"  {d['ln']}줄" if d else ""))
        for p in sorted((p for p in ids if p in self.dead_ids), key=lambda p: self.elim_rank.get(p, 99)):
            lb.insert("end", f"{self.elim_rank.get(p, '-')}위  {p}{'  (나)' if p == me else ''}")
        self.app.spec_title.config(text=f"🏆 순위 · 생존 {len(alive)}/{len(ids)}")

    def refresh_spec_panel(self):
        """오른쪽 패널: 플레이 중이면 상대 화면, 관전자/탈락자면 순위 목록"""
        if self.app.mode != "multi":
            return
        rank = self.spec_active()
        if rank == self._rank_shown:
            return
        self._rank_shown = rank
        for w in (self.app.spec_cv, self.app.spec_info, self.app.btn_spec, self.app.rank_lb, self.app.rank_btns):
            w.pack_forget()
        if rank:
            self.app.rank_lb.pack(padx=4)
            self.app.rank_btns.pack(pady=4)
            self.app.btn_target.grid_remove()
            self.app.btn_surrender.grid_remove()
        else:
            self.app.spec_title.config(text=f"👁 {self.spec_target or '상대 화면'}")
            self.app.spec_cv.pack()
            self.app.spec_info.pack(pady=4)
            self.app.btn_spec.pack(pady=2)
            self.app.btn_target.grid()
            self.app.btn_surrender.grid()

    def paint_snapshot(self, cv, d, ox, oy, c, th, fast=False, dim=False):
        """받은 보드 스냅샷을 (ox, oy) 에 칸 크기 c 로 그림 (테트리스 10x20 / 뿌요 6x12)."""
        bg = th["C_BG"]
        if d.get("k") == "p":
            vis = d["b"][PUYO_W:]
            for i, ch in enumerate(vis):
                v = int(ch)
                if not v:
                    continue
                vy, vx = divmod(i, PUYO_W)
                x1, y1 = ox + vx * c, oy + vy * c
                if fast or draw_puyo is None:
                    pcol = puyomod.PUYO_COLORS.get(v, ("#9AA3B8",))[0] if PUYO_OK else "#9AA3B8"
                    if dim:
                        pcol = mix(pcol, bg, 0.6)
                    cv.create_oval(x1 + 1, y1 + 1, x1 + c - 1, y1 + c - 1, fill=pcol, outline="")
                else:
                    draw_puyo(cv, x1, y1, c, v, links=0, dim=dim, bg=bg)
            pi = d.get("pi", -1)
            if 11 <= pi <= 44 and not dim:
                pc, cc = divmod(pi, 10)
                px, py = d.get("x", 2), d.get("y", 1)
                dx, dy = ((0, -1), (1, 0), (0, 1), (-1, 0))[d.get("r", 0) % 4]
                for gx, gy, col_id, piv in ((px, py, pc, True), (px + dx, py + dy, cc, False)):
                    vy = gy - PUYO_DEAD_ROW
                    if 0 <= gx < PUYO_W and 0 <= vy < PUYO_VISIBLE_H and col_id in (1, 2, 3, 4):
                        x1, y1 = ox + gx * c, oy + vy * c
                        if fast or draw_puyo is None:
                            pcol = puyomod.PUYO_COLORS.get(col_id, ("#FFFFFF",))[0] if PUYO_OK else "#FFFFFF"
                            cv.create_oval(x1 + 1, y1 + 1, x1 + c - 1, y1 + c - 1, fill=pcol, outline="")
                        else:
                            draw_puyo(cv, x1, y1, c, col_id, is_pivot=piv, bg=bg)
            return

        def col(v):
            x = cell_color(th, v)
            return mix(x, bg, 0.6) if dim else x

        for i, ch in enumerate(d["b"]):
            v = int(ch)
            if v:
                y, x = divmod(i, WIDTH)
                x1, y1 = ox + x * c, oy + y * c
                if fast:
                    cv.create_rectangle(x1, y1, x1 + c, y1 + c, fill=col(v), outline="")
                else:
                    draw_cell(cv, x1 + 1, y1 + 1, x1 + c - 1, y1 + c - 1, col(v), th)
        pi = d["pi"]
        if 0 <= pi < 7 and not dim:
            shape = [row[:] for row in SHAPES[pi]]
            for _ in range(d["r"] % 4):
                shape = [list(r) for r in zip(*shape[::-1])]
            for r, row in enumerate(shape):
                for cc, v in enumerate(row):
                    y = d["y"] + r
                    if v and y >= 0:
                        x1, y1 = ox + (d["x"] + cc) * c, oy + y * c
                        if fast:
                            cv.create_rectangle(x1, y1, x1 + c, y1 + c, fill=th["COLORS"][pi], outline="")
                        else:
                            draw_cell(cv, x1 + 1, y1 + 1, x1 + c - 1, y1 + c - 1, th["COLORS"][pi], th)

    def _on_board_telemetry(self, nick, d):
        now = time.perf_counter()
        to = d.get("to", "")
        if to and ":" in to:
            parts = to.split(":")
            if len(parts) == 3:
                try:
                    seq = int(parts[0])
                    target = parts[1]
                    lines = int(parts[2])
                except ValueError:
                    seq = 0
                    target = ""
                    lines = 0
                if seq > self.spec_last_atk_seq.get(nick, 0) and lines > 0:
                    self.spec_last_atk_seq[nick] = seq
                    if target and target != "RANDOM" and target in self.match_ids:
                        self.spec_last_attacker[target] = (nick, now)
                        self.spec_hit_flash[target] = now
                        self.spec_beams.append({"src": nick, "dst": target, "n": lines, "t0": now})
                        if len(self.spec_beams) > 20:
                            self.spec_beams = self.spec_beams[-20:]
                        if self.spec_stage_active():
                            self._ensure_spec_beam_loop()
        if (self.spec_auto_cam and self.spec_stage_active()
                and self._effective_spec_view() == "focus"
                and nick not in self.dead_ids and nick != self.spec_target
                and now - self.spec_auto_cam_ts >= 4.0):
            score = (d.get("cmb", 0) * 2
                     + (3 if d.get("b2b", 0) >= 2 else 0)
                     + (4 if d.get("evt") else 0)
                     + (3 if d.get("inc", 0) >= 6 else 0))
            if score >= 4:
                self.spec_target = nick
                self.spec_auto_cam_ts = now
                self.update_watch()

    def ensure_spec_stage(self):
        if self.spec_stage_frame is not None:
            return
        th = self.app.th
        dim = mix(th["C_TEXT"], th["C_PANEL"], 0.45)
        fr = tk.Frame(self.app.container, bg=th["C_BG"])
        cv = tk.Canvas(fr, bg=th["C_BG"], highlightthickness=0, bd=0)
        cv.pack(side="left", fill="both", expand=True)
        cv.bind("<Button-1>", self.on_stage_click)
        cv.bind("<Configure>", self._on_stage_configure)

        cp = tk.Frame(fr, bg=th["C_PANEL"], width=250, highlightthickness=1, highlightbackground=th["C_GRID"])
        cp.pack_propagate(False)
        cp.pack(side="right", fill="y")
        chdr = tk.Frame(cp, bg=th["C_BTN"])
        chdr.pack(fill="x")
        tk.Label(chdr, text="💬 관전 채팅", bg=th["C_BTN"], fg=th["C_CYAN"],
                 font=self.app.F(10, True)).pack(side="left", padx=8, pady=5)
        cbody = tk.Frame(cp, bg=th["C_PANEL"])
        cbody.pack(fill="both", expand=True)

        def toggle_chat():
            self.spec_chat_open = not self.spec_chat_open
            if self.spec_chat_open:
                cp.config(width=250)
                cbody.pack(fill="both", expand=True)
                tbtn.config(text="접기 ▸")
            else:
                cbody.pack_forget()
                cp.config(width=52)
                tbtn.config(text="💬")
                try:
                    self.app.root.focus_set()
                except Exception:
                    pass
            self.request_spec_draw()

        tbtn = tk.Button(chdr, text="접기 ▸", command=toggle_chat, bg=th["C_PANEL"], fg=th["C_TEXT"],
                         relief="flat", bd=0, font=self.app.F(8, True), padx=6, pady=2, takefocus=0, cursor="hand2")
        tbtn.pack(side="right", padx=6, pady=4)

        clb = tk.Listbox(cbody, bg=th["C_BG"], fg=th["C_TEXT"], relief="flat", bd=0,
                         highlightthickness=0, font=self.app.F(9), activestyle="none")
        clb.pack(fill="both", expand=True, padx=6, pady=(6, 4))

        cfoot = tk.Frame(cbody, bg=th["C_PANEL"])
        cfoot.pack(fill="x", padx=6, pady=(0, 6))
        cvar = tk.StringVar(value="")
        cnt_lbl = tk.Label(cfoot, text="0/100", bg=th["C_PANEL"], fg=dim, font=self.app.F(8))
        cnt_lbl.pack(anchor="e")

        def on_var_change(*_a):
            val = cvar.get()
            if len(val) > 100:
                cvar.set(val[:100])
                val = val[:100]
            cnt_lbl.config(text=f"{len(val)}/100", fg=th["C_PINK"] if len(val) >= 90 else dim)

        try:
            cvar.trace_add("write", on_var_change)
        except Exception:
            pass

        row = tk.Frame(cfoot, bg=th["C_PANEL"])
        row.pack(fill="x", pady=(2, 0))
        ent = tk.Entry(row, textvariable=cvar, bg=th["C_BG"], fg=th["C_TEXT"],
                       insertbackground=th["C_CYAN"], relief="flat", bd=4, font=self.app.F(9))
        ent.pack(side="left", fill="x", expand=True)

        def send_spec_chat(_ev=None):
            txt = cvar.get().strip()[:100]
            if txt and self.app.net.connected:
                if self.app.net.send_chat(txt, emote=False):
                    cvar.set("")
            try:
                self.app.root.focus_set()
            except Exception:
                pass
            return "break"

        ent.bind("<Return>", send_spec_chat)
        ent.bind("<Escape>", lambda _e: (self.app.root.focus_set(), "break")[1])
        tk.Button(row, text="전송", command=send_spec_chat, bg=th["C_CYAN"], fg=th["C_BG"],
                  relief="flat", bd=0, font=self.app.F(9, True), padx=8, pady=3, takefocus=0,
                  cursor="hand2").pack(side="right", padx=(4, 0))

        self.spec_stage_frame = fr
        self.spec_stage_cv = cv
        self.spec_chat_panel = cp
        self.spec_chat_list = clb
        self.spec_chat_var = cvar
        self.spec_chat_cnt = cnt_lbl
        self.spec_chat_entry = ent

    def _on_stage_configure(self, _ev=None):
        if self.app.screen == "game" and self.spec_stage_active():
            self.request_spec_draw()

    def sync_spec_stage(self):
        want = self.app.screen == "game" and self.spec_stage_active()
        if want:
            was_mapped = (self.spec_stage_frame is not None and bool(self.spec_stage_frame.winfo_ismapped()))
            self.ensure_spec_stage()
            self.spec_stage_frame.place(x=0, y=0, relwidth=1, relheight=1)
            self.spec_stage_frame.lift()
            if not was_mapped:
                try:
                    self.app.root.focus_set()
                except Exception:
                    pass
        else:
            if self.spec_stage_frame is not None:
                try:
                    self.spec_stage_frame.place_forget()
                except Exception:
                    pass
                try:
                    f = self.app.root.focus_get()
                    if f is not None and (f is self.spec_chat_entry or isinstance(f, tk.Entry)):
                        self.app.root.focus_set()
                except Exception:
                    pass
            if self.spec_beam_job is not None:
                try:
                    self.app.root.after_cancel(self.spec_beam_job)
                except Exception:
                    pass
                self.spec_beam_job = None

    def on_stage_click(self, event):
        if self.app.screen != "game" or not self.spec_stage_active():
            return
        x, y = event.x, event.y
        for x1, y1, x2, y2, act, val in self.spec_stage_rects:
            if x1 <= x < x2 and y1 <= y < y2:
                if act == "view":
                    self.toggle_spec_view()
                elif act == "autocam":
                    self.spec_auto_cam = not self.spec_auto_cam
                    self.draw_spec_stage()
                elif act == "prev":
                    self.spec_step(-1)
                elif act == "next":
                    self.spec_step(1)
                elif act == "emote":
                    self.send_emote(val)
                elif act == "leave":
                    self.leave_match()
                    self.app.go_menu()
                elif act == "focus":
                    self.spec_target = val
                    self.spec_view = "focus"
                    self.update_watch()
                    self.draw_spec_stage()
                return

    @staticmethod
    def _board_in_danger(d):
        if not d:
            return False
        if d.get("inc", 0) >= 6:
            return True
        b = d.get("b", "")
        if d.get("k") == "p":
            return any(ch != "0" for ch in b[PUYO_W:PUYO_W * 3])
        return any(ch != "0" for ch in b[:WIDTH * 4])

    @staticmethod
    def _calc_ghost_y(d):
        pi = d.get("pi", -1)
        if not (0 <= pi < 7) or d.get("k") == "p":
            return None
        b = d.get("b", "")
        if len(b) != WIDTH * HEIGHT:
            return None
        shape = [row[:] for row in SHAPES[pi]]
        for _ in range(d.get("r", 0) % 4):
            shape = [list(r) for r in zip(*shape[::-1])]
        px, py = d.get("x", 0), d.get("y", 0)
        gy = py
        while True:
            ny_base = gy + 1
            blocked = False
            for r, row in enumerate(shape):
                for cc, v in enumerate(row):
                    if not v:
                        continue
                    nx, ny = px + cc, ny_base + r
                    if nx < 0 or nx >= WIDTH or ny >= HEIGHT:
                        blocked = True
                        break
                    if ny >= 0 and b[ny * WIDTH + nx] != "0":
                        blocked = True
                        break
                if blocked:
                    break
            if blocked:
                break
            gy = ny_base
            if gy > HEIGHT:
                break
        return gy if gy != py else None

    @staticmethod
    def _draw_mini_piece(cv, pi, x, y, w, h, th):
        if not (0 <= pi < 7):
            return
        shape = SHAPES[pi]
        rows, cols = len(shape), len(shape[0])
        cs = max(3, min(int((w - 6) // max(1, cols)), int((h - 6) // max(1, rows))))
        pw, ph = cols * cs, rows * cs
        ox = x + (w - pw) / 2
        oy = y + (h - ph) / 2
        col = th["COLORS"][pi]
        for r, row in enumerate(shape):
            for cc, v in enumerate(row):
                if v:
                    cv.create_rectangle(ox + cc * cs + 1, oy + r * cs + 1,
                                        ox + (cc + 1) * cs - 1, oy + (r + 1) * cs - 1,
                                        fill=col, outline="")

    @staticmethod
    def _format_rate(d):
        el = d.get("el", 0) if d else 0
        if el < 3:
            return "--", "--"
        pps = d.get("pc", 0) / el
        apm = d.get("atk", 0) * 60.0 / el
        return f"{pps:.2f}", f"{apm:.1f}"

    def _draw_stage_board_card(self, cv, nick, bx, by, bw, bh, th, detailed=True, fast=False):
        d = self.spec_boards.get(nick)
        dead = nick in self.dead_ids
        is_p = (d.get("k") == "p") if d else (self.match_kinds.get(nick) == "p")
        bw_n, bh_n = (PUYO_W, PUYO_VISIBLE_H) if is_p else (WIDTH, HEIGHT)
        danger = (not dead) and self._board_in_danger(d)
        hit_ts = self.spec_hit_flash.get(nick, 0.0)
        hit = (time.perf_counter() - hit_ts) < 0.35
        border = "#FF4757" if (danger or hit) else (th["C_CYAN"] if not dead else mix(th["C_TEXT"], th["C_BG"], 0.45))
        cv.create_rectangle(bx, by, bx + bw, by + bh, fill=th["C_PANEL"], outline=border,
                            width=2 if (danger or hit) else 1)

        hdr_h = max(20, min(30, int(bh * 0.09))) if detailed else max(16, min(22, int(bh * 0.14)))
        ftr_h = max(22, min(30, int(bh * 0.09))) if detailed else max(14, min(18, int(bh * 0.12)))
        side_w = max(34, min(64, int(bw * 0.18))) if (detailed and not is_p) else 0
        gb_w = max(5, min(9, int(bw * 0.025)))

        # Header: nick + KO/rank
        rk = self.elim_rank.get(nick)
        name_txt = f"{nick or '-'}" + (f"  #{rk}" if dead and rk else (" 💀" if dead else ""))
        cv.create_text(bx + 8, by + hdr_h / 2, text=name_txt, anchor="w",
                       fill=mix(th["C_TEXT"], th["C_BG"], 0.45) if dead else th["C_TEXT"],
                       font=(FONT, max(8, min(13, int(hdr_h * 0.48))), "bold"))
        if d:
            tag = "PUYO" if is_p else "TET"
            cv.create_text(bx + bw - 8, by + hdr_h / 2, text=f"{d['ln']}L · {tag}", anchor="e",
                           fill=th["C_CYAN"] if not dead else mix(th["C_TEXT"], th["C_BG"], 0.45),
                           font=(FONT, max(7, min(11, int(hdr_h * 0.42)))))

        avail_w = max(20, bw - side_w * 2 - gb_w - 14)
        avail_h = max(20, bh - hdr_h - ftr_h - 8)
        cell = max(3, min(int(avail_w // bw_n), int(avail_h // bh_n)))
        pbw, pbh = cell * bw_n, cell * bh_n
        ox = bx + (bw - pbw) / 2
        oy = by + hdr_h + (avail_h - pbh) / 2

        # Register board center box for attack beams
        self.spec_board_boxes[nick] = (ox, oy, ox + pbw, oy + pbh)
        self.spec_stage_rects.append((bx, by, bx + bw, by + bh, "focus", nick))

        # Board background
        cv.create_rectangle(ox, oy, ox + pbw, oy + pbh, fill=th["C_BG"], outline=th["C_GRID"])
        if detailed and not fast:
            bg_ph = self._get_spec_bg_photo(nick, int(pbw), int(pbh), dim=dead)
            if bg_ph is not None:
                cv.create_image(ox, oy, image=bg_ph, anchor="nw")
            gcol = th.get("C_GRID_IMG", th["C_GRID"]) if bg_ph else th["C_GRID"]
            for i in range(1, bw_n):
                cv.create_line(ox + i * cell, oy, ox + i * cell, oy + pbh, fill=gcol)
            for j in range(1, bh_n):
                cv.create_line(ox, oy + j * cell, ox + pbw, oy + j * cell, fill=gcol)

        # Ghost piece (Tetris detailed mode only, y=-1 safe)
        if d and detailed and not fast and not dead and not is_p:
            gy = self._calc_ghost_y(d)
            if gy is not None:
                pi = d["pi"]
                shape = [row[:] for row in SHAPES[pi]]
                for _ in range(d["r"] % 4):
                    shape = [list(r) for r in zip(*shape[::-1])]
                gcol_p = mix(th["COLORS"][pi], th["C_BG"], 0.65)
                for r, row in enumerate(shape):
                    for cc, v in enumerate(row):
                        yy = gy + r
                        if v and yy >= 0:
                            x1, y1 = ox + (d["x"] + cc) * cell, oy + yy * cell
                            cv.create_rectangle(x1 + 1, y1 + 1, x1 + cell - 1, y1 + cell - 1,
                                                fill="", outline=gcol_p, width=1)

        if d:
            self.paint_snapshot(cv, d, ox, oy, cell, th, fast=fast, dim=dead)
        else:
            cv.create_text(ox + pbw / 2, oy + pbh / 2, text="대기 중...",
                           fill=mix(th["C_TEXT"], th["C_BG"], 0.45), font=(FONT, max(8, int(cell * 0.6))))

        # Garbage gauge bar on left of playfield
        inc = d.get("inc", 0) if d else 0
        gx1 = ox - gb_w - 2
        cv.create_rectangle(gx1, oy, gx1 + gb_w, oy + pbh, fill="#1B1F2E", outline="")
        if inc > 0 and not dead:
            gh = min(pbh, pbh * (min(inc, bh_n) / float(bh_n)))
            gcol_bar = "#FF3B3B" if inc >= 6 else "#FF8C42"
            cv.create_rectangle(gx1, oy + pbh - gh, gx1 + gb_w, oy + pbh, fill=gcol_bar, outline="")

        # HOLD (left) & NEXT 3 (right) for detailed Tetris
        if detailed and side_w >= 32 and not is_p:
            hx = max(bx + 4, gx1 - side_w - 4)
            hw = min(side_w, max(24, gx1 - hx - 3))
            hh = min(hw + 14, int(pbh * 0.25))
            cv.create_rectangle(hx, oy, hx + hw, oy + hh, fill=th["C_BG"], outline=th["C_GRID"])
            cv.create_text(hx + hw / 2, oy + 7, text="HOLD", fill=mix(th["C_TEXT"], th["C_BG"], 0.45), font=(FONT, 7, "bold"))
            if d and d.get("h", -1) >= 0:
                self._draw_mini_piece(cv, d["h"], hx, oy + 12, hw, hh - 12, th)

            nx_x = ox + pbw + 5
            nw = min(side_w, max(24, bx + bw - nx_x - 4))
            nh = min(int(pbh * 0.56), nw * 3 + 16)
            cv.create_rectangle(nx_x, oy, nx_x + nw, oy + nh, fill=th["C_BG"], outline=th["C_GRID"])
            cv.create_text(nx_x + nw / 2, oy + 7, text="NEXT", fill=mix(th["C_TEXT"], th["C_BG"], 0.45), font=(FONT, 7, "bold"))
            q = d.get("nx", []) if d else []
            slot_h = max(12, (nh - 14) / 3.0)
            for idx, npi in enumerate(q[:3]):
                self._draw_mini_piece(cv, npi, nx_x, oy + 12 + idx * slot_h, nw, slot_h, th)

        # Callout / Combo / B2B badge
        if d and not dead:
            badges = []
            if d.get("evt"):
                badges.append(d["evt"])
            if d.get("cmb", 0) >= 2:
                badges.append(f"{d['cmb']} COMBO")
            if d.get("b2b", 0) >= 2:
                badges.append(f"B2B x{d['b2b']}")
            if badges:
                btxt = " · ".join(badges[:2])
                cv.create_rectangle(ox + 4, oy + 4, ox + pbw - 4, oy + 22, fill="#111624", outline="#FFCA3A")
                cv.create_text(ox + pbw / 2, oy + 13, text=btxt, fill="#FFCA3A",
                               font=(FONT, max(7, min(10, int(cell * 0.52))), "bold"))

        # KO overlay
        if dead:
            cv.create_rectangle(ox, oy + pbh * 0.36, ox + pbw, oy + pbh * 0.64,
                                fill="#14090D", outline="#FF4757", width=2)
            ko_txt = f"KO  #{rk}" if rk else "KO"
            cv.create_text(ox + pbw / 2, oy + pbh / 2, text=ko_txt, fill="#FF5C6C",
                           font=(FONT, max(10, min(20, int(pbw * 0.16))), "bold"))

        # Footer stats: PPS / APM / SCORE
        pps, apm = self._format_rate(d)
        if detailed:
            ftxt = f"PPS {pps}   APM {apm}   SCORE {d['sc']:,}" if d else "PPS --   APM --"
        else:
            ftxt = f"PPS {pps} · APM {apm}" if bw >= 130 else f"{d['ln'] if d else 0}L"
        cv.create_text(bx + bw / 2, by + bh - ftr_h / 2, text=ftxt,
                       fill=mix(th["C_TEXT"], th["C_BG"], 0.45) if dead else th["C_TEXT"],
                       font=(FONT, max(7, min(10, int(ftr_h * 0.44))), "bold"))

    def draw_spec_stage(self):
        self.sync_spec_stage()
        if self.spec_stage_cv is None or not self.spec_stage_active():
            return
        cv = self.spec_stage_cv
        th = self.app.th
        W = max(480, cv.winfo_width() or self.app.container.winfo_width() or 800)
        H = max(360, cv.winfo_height() or self.app.container.winfo_height() or 600)
        cv.delete("all")
        self.spec_board_boxes.clear()
        self.spec_stage_rects.clear()
        self.app.update_labels()
        self.refresh_rank()

        cv.create_rectangle(0, 0, W, H, fill=th["C_BG"], outline="")
        top_h = 44
        bot_h = 36

        # Top broadcast bar
        cv.create_rectangle(0, 0, W, top_h, fill=th["C_PANEL"], outline=th["C_GRID"])
        me = self.app.net.nickname
        dead_me = self.app.game_over and not self.spectator
        if self.match_result:
            lead = f"🏆 우승: {self.match_result.get('winner')}"
            lcol = "#FFCA3A"
        elif dead_me:
            rk = self.elim_rank.get(me)
            lead = f"💀 탈락 #{rk}" if rk else "💀 탈락"
            lcol = th["C_PINK"]
        else:
            lead = "● LIVE SPECTATE"
            lcol = "#FF4757"
        cv.create_text(14, top_h / 2, text=f"{lead}   ALIVE {self.alive_now}/{len(self.match_ids)}",
                       anchor="w", fill=lcol, font=(FONT, 11, "bold"))

        mode = self._effective_spec_view()
        mode_lbl = {"vs": "1v1 VS", "grid": f"GRID {self.spec_page + 1}/{self.grid_pages()}", "focus": "FOCUS"}[mode]
        btns = [
            ("leave", "🚪 나가기", None, "#3A1C24", "#FF6B81"),
            ("next", "▶", None, th["C_BG"], th["C_CYAN"]),
            ("prev", "◀", None, th["C_BG"], th["C_CYAN"]),
            ("autocam", f"AUTO-CAM {'ON' if self.spec_auto_cam else 'OFF'}", None,
             "#1B3A4B" if self.spec_auto_cam else th["C_BG"],
             "#4DD0E1" if self.spec_auto_cam else mix(th["C_TEXT"], th["C_BG"], 0.45)),
            ("view", f"뷰: {mode_lbl} [G]", None, "#222B45", th["C_CYAN"]),
        ]
        rx = W - 10
        for act, txt, val, bgc, fgc in btns:
            bw_b = max(32, len(txt) * 8 + 18)
            x1, y1, x2, y2 = rx - bw_b, 8, rx, top_h - 8
            cv.create_rectangle(x1, y1, x2, y2, fill=bgc, outline=fgc)
            cv.create_text((x1 + x2) / 2, (y1 + y2) / 2, text=txt, fill=fgc, font=(FONT, 9, "bold"))
            self.spec_stage_rects.append((x1, y1, x2, y2, act, val))
            rx = x1 - 6

        # Main stage region
        sx, sy, sw, sh = 10, top_h + 8, W - 20, H - top_h - bot_h - 16
        order = self.grid_order()
        if not order:
            cv.create_text(W / 2, H / 2, text="관전할 플레이어가 없어요.", fill=mix(th["C_TEXT"], th["C_BG"], 0.45), font=(FONT, 13, "bold"))
        elif mode == "vs":
            pair = order[:2]
            gap = 44 if len(pair) == 2 else 0
            cw = (sw - gap) / max(1, len(pair))
            for idx, nick in enumerate(pair):
                self._draw_stage_board_card(cv, nick, sx + idx * (cw + gap), sy, cw, sh, th, detailed=True, fast=False)
            if len(pair) == 2:
                cv.create_text(sx + cw + gap / 2, sy + sh / 2, text="VS", fill="#FFCA3A",
                               font=(FONT, 18, "bold"))
        elif mode == "focus":
            self._ensure_focus_target()
            others = [p for p in order if p != self.spec_target][:5]
            strip_w = min(190, max(130, int(sw * 0.24))) if others else 0
            main_w = sw - (strip_w + 10 if strip_w else 0)
            self._draw_stage_board_card(cv, self.spec_target, sx, sy, main_w, sh, th, detailed=True, fast=False)
            if others:
                card_h = (sh - 6 * (len(others) - 1)) / len(others)
                for idx, nick in enumerate(others):
                    self._draw_stage_board_card(cv, nick, sx + main_w + 10, sy + idx * (card_h + 6),
                                                strip_w, card_h, th, detailed=False, fast=True)
        else:
            page_ids = self.grid_page_ids()
            n = len(page_ids)
            fast_mode = len(order) >= 5
            cols = 2 if n <= 4 else (3 if n <= 6 else 4)
            rows = max(1, -(-n // cols))
            gap = 8
            cw = (sw - gap * (cols - 1)) / cols
            ch = (sh - gap * (rows - 1)) / rows
            for idx, nick in enumerate(page_ids):
                r, cc = divmod(idx, cols)
                self._draw_stage_board_card(cv, nick, sx + cc * (cw + gap), sy + r * (ch + gap),
                                            cw, ch, th, detailed=(not fast_mode), fast=fast_mode)

        # Bottom emote + shortcut bar
        by = H - bot_h
        cv.create_rectangle(0, by, W, H, fill=th["C_PANEL"], outline=th["C_GRID"])
        ex = 10
        for idx, em in enumerate(self.QUICK_EMOTES[:5], 1):
            ew = max(48, len(em) * 8 + 26)
            cv.create_rectangle(ex, by + 5, ex + ew, H - 5, fill=th["C_BG"], outline=th["C_GRID"])
            cv.create_text(ex + ew / 2, by + bot_h / 2, text=f"{idx}:{em}", fill=th["C_TEXT"], font=(FONT, 9))
            self.spec_stage_rects.append((ex, by + 5, ex + ew, H - 5, "emote", em))
            ex += ew + 6
        cv.create_text(W - 12, by + bot_h / 2, text="G 뷰 · A 오토캠 · ←→ 이동 · 클릭 포커스 · ESC 나가기",
                       anchor="e", fill=mix(th["C_TEXT"], th["C_BG"], 0.45), font=(FONT, 9))

        self._draw_spec_beam_overlay()

    def _ensure_spec_beam_loop(self):
        if self.spec_beam_job is None and self.spec_stage_active():
            self.spec_beam_job = self.app.root.after(33, self._tick_spec_beams)

    def _tick_spec_beams(self):
        self.spec_beam_job = None
        if not self.spec_stage_active() or self.spec_stage_cv is None:
            return
        active = self._draw_spec_beam_overlay()
        if active:
            self.spec_beam_job = self.app.root.after(33, self._tick_spec_beams)

    def _draw_spec_beam_overlay(self):
        cv = self.spec_stage_cv
        if cv is None:
            return False
        cv.delete("beam")
        now = time.perf_counter()
        W = max(480, cv.winfo_width() or 800)
        H = max(360, cv.winfo_height() or 600)

        # Prune expired items
        self.spec_beams = [b for b in self.spec_beams if now - b["t0"] <= 0.55]
        self.spec_kill_feed = [(ts, txt) for ts, txt in self.spec_kill_feed if now - ts <= 6.0]
        self.spec_float_emotes = [(ts, n, t, em) for ts, n, t, em in self.spec_float_emotes if now - ts <= 4.0]

        # Attack beams
        for b in self.spec_beams:
            sb = self.spec_board_boxes.get(b["src"])
            db = self.spec_board_boxes.get(b["dst"])
            if not sb or not db:
                continue
            t = min(1.0, (now - b["t0"]) / 0.55)
            x0, y0 = (sb[0] + sb[2]) / 2, (sb[1] + sb[3]) / 2
            x2, y2 = (db[0] + db[2]) / 2, (db[1] + db[3]) / 2
            cx, cy = (x0 + x2) / 2, min(y0, y2) - 48
            # Quadratic bezier head point
            u = 1.0 - t
            hx = u * u * x0 + 2 * u * t * cx + t * t * x2
            hy = u * u * y0 + 2 * u * t * cy + t * t * y2
            t_tail = max(0.0, t - 0.25)
            ut = 1.0 - t_tail
            tx = ut * ut * x0 + 2 * ut * t_tail * cx + t_tail * t_tail * x2
            ty = ut * ut * y0 + 2 * ut * t_tail * cy + t_tail * t_tail * y2
            col = "#FF4757" if b["n"] >= 4 else "#FFCA3A"
            cv.create_line(tx, ty, hx, hy, fill=col, width=max(3, min(8, b["n"] + 2)),
                           capstyle="round", tags="beam")
            cv.create_oval(hx - 6, hy - 6, hx + 6, hy + 6, fill="#FFFFFF", outline=col, width=2, tags="beam")
            cv.create_text(hx, hy - 14, text=f"+{b['n']}", fill=col, font=(FONT, 9, "bold"), tags="beam")

        # Kill feed (top-right)
        fy = 54
        for ts, txt in self.spec_kill_feed[-4:]:
            cv.create_rectangle(W - 220, fy, W - 12, fy + 22, fill="#16121D", outline="#FF5C6C", tags="beam")
            cv.create_text(W - 18, fy + 11, text=txt, anchor="e", fill="#FFD6DC",
                           font=(FONT, 9, "bold"), tags="beam")
            fy += 26

        # Floating chat / emotes (bottom-left)
        ey = H - 64
        for ts, nick, txt, em in self.spec_float_emotes[-4:]:
            lift = int((now - ts) * 8)
            cv.create_rectangle(14, ey - lift - 12, min(W - 20, 260), ey - lift + 12,
                                fill="#142033", outline="#4DD0E1", tags="beam")
            cv.create_text(22, ey - lift, text=f"{nick}: {txt[:28]}", anchor="w",
                           fill="#E8F8FF", font=(FONT, 9, "bold"), tags="beam")
            ey -= 28

        return bool(self.spec_beams or self.spec_kill_feed or self.spec_float_emotes)

    def draw_spectate(self):
        """관전자 / 탈락자 화면: 네트워크 대전은 TETR.IO 전용 스테이지, 로컬은 기존 캔버스"""
        self.sync_spec_stage()
        if self.spec_stage_active():
            self.draw_spec_stage()
            return
        th, c, cv = self.app.th, self.app.cell, self.app.canvas
        W, H = WIDTH * c, HEIGHT * c
        cv.delete("all")
        self.hdr_rects, self.grid_rects = [], []
        self.app.update_labels()
        self.refresh_rank()
        me = self.app.net.nickname
        dead_me = self.app.game_over and not self.spectator
        hh = int(c * 1.6)
        cv.create_rectangle(0, 0, W, H, fill=th["C_BG"], outline="")
        cv.create_rectangle(0, 0, W, hh, fill=th["C_PANEL"], outline="")
        if self.match_result:
            title = f"대전 종료 · 우승 {self.match_result.get('winner')}"
        elif dead_me:
            rk = self.elim_rank.get(me)
            title = "💀 탈락" + (f" ({rk}위)" if rk else "")
        else:
            title = "👁 관전 중"
        title += f"   ALIVE {self.alive_now}/{len(self.match_ids)}"
        cv.create_text(W / 2, hh * 0.3, text=title, fill=th["C_PINK"] if dead_me else th["C_CYAN"],
                       font=(FONT, max(9, int(c * 0.38)), "bold"))
        pages = self.grid_pages()
        mid = (f"{self.spec_page + 1}/{pages}  ·  [G] 크게" if self.spec_view == "grid"
               else f"{self.spec_target or '-'}  ·  [G] 격자")
        y2 = hh * 0.74
        af = (FONT, max(10, int(c * 0.45)), "bold")
        cv.create_text(W * 0.09, y2, text="◀", fill=th["C_CYAN"], font=af)
        cv.create_text(W * 0.91, y2, text="▶", fill=th["C_CYAN"], font=af)
        cv.create_text(W / 2, y2, text=mid, fill=th["C_TEXT"], font=(FONT, max(8, int(c * 0.33))))
        self.hdr_rects = [(0, hh * 0.5, W * 0.22, hh, "prev"), (W * 0.78, hh * 0.5, W, hh, "next"),
                          (W * 0.22, hh * 0.5, W * 0.78, hh, "toggle")]
        if self.spec_view == "single":
            self.draw_single(hh)
        else:
            self.draw_grid(hh)
        if self.app.fx.active():
            self.app.fx.draw(cv, c, th)

    def draw_single(self, top):
        th, c, cv = self.app.th, self.app.cell, self.app.canvas
        W, H = WIDTH * c, HEIGHT * c
        nick = self.spec_target
        lh = int(c * 0.8)
        d = self.spec_boards.get(nick)
        is_p = (d.get("k") == "p") if d else (self.match_kinds.get(nick) == "p")
        bw_n, bh_n = (PUYO_W, PUYO_VISIBLE_H) if is_p else (WIDTH, HEIGHT)
        c2 = max(4, min(W // bw_n, (H - top - lh) // bh_n))
        bw, bh = c2 * bw_n, c2 * bh_n
        ox, oy = (W - bw) // 2, top + lh
        dead = nick in self.dead_ids
        cap = f"{nick or '-'}{' 💀' if dead else ''}"
        if d:
            cap += f"   SCORE {d['sc']:,}  {'PUYO' if is_p else 'LINES'} {d['ln']}"
        cv.create_text(W / 2, top + lh / 2, text=cap, fill=th["C_CYAN"],
                       font=(FONT, max(8, int(c * 0.34)), "bold"))
        bg_ph = self._get_spec_bg_photo(nick, bw, bh, dim=dead)
        if bg_ph is not None:
            cv.create_image(ox, oy, image=bg_ph, anchor="nw")
        gcol = th.get("C_GRID_IMG", th["C_GRID"]) if bg_ph else th["C_GRID"]
        for i in range(1, bw_n):
            cv.create_line(ox + i * c2, oy, ox + i * c2, oy + bh, fill=gcol)
        for j in range(1, bh_n):
            cv.create_line(ox, oy + j * c2, ox + bw, oy + j * c2, fill=gcol)
        cv.create_rectangle(ox - 1, oy - 1, ox + bw + 1, oy + bh + 1, outline=th["C_CYAN"])
        if d:
            self.paint_snapshot(cv, d, ox, oy, c2, th, dim=dead)
        else:
            cv.create_text(W / 2, oy + bh / 2, text="대기 중...", fill=th["C_CYAN"],
                           font=(FONT, max(9, int(c * 0.4)), "bold"))

    def draw_grid(self, top):
        th, c, cv = self.app.th, self.app.cell, self.app.canvas
        W, H = WIDTH * c, HEIGHT * c
        ids = self.grid_page_ids()
        n = len(ids)
        if not n:
            cv.create_text(W / 2, H / 2, text="볼 수 있는 사람이 없어요", fill=th["C_TEXT"],
                           font=(FONT, max(9, int(c * 0.4))))
            return
        cols = 1 if n <= 1 else 2 if n <= 4 else 3 if n <= 6 else 4
        rows = -(-n // cols)
        tw, tH = W // cols, (H - top) // rows
        lh = max(11, int(c * 0.5))
        for i, nick in enumerate(ids):
            r, cc = divmod(i, cols)
            tx, ty = cc * tw, top + r * tH
            dead = nick in self.dead_ids
            d = self.spec_boards.get(nick)
            is_p = (d.get("k") == "p") if d else (self.match_kinds.get(nick) == "p")
            bw_n, bh_n = (PUYO_W, PUYO_VISIBLE_H) if is_p else (WIDTH, HEIGHT)
            gc = max(2, min((tw - 6) // bw_n, (tH - lh - 6) // bh_n))
            bw, bh = gc * bw_n, gc * bh_n
            ox, oy = tx + (tw - bw) // 2, ty + lh + 2
            cv.create_rectangle(ox - 1, oy - 1, ox + bw + 1, oy + bh + 1,
                                outline=th["C_GRID"] if dead else th["C_CYAN"], fill=th["C_BG"])
            if d:
                self.paint_snapshot(cv, d, ox, oy, gc, th, fast=True, dim=dead)
            if dead:
                cv.create_line(ox, oy, ox + bw, oy + bh, fill="#FF3B3B", width=2)
                cv.create_line(ox, oy + bh, ox + bw, oy, fill="#FF3B3B", width=2)
            unit = "P" if is_p else "줄"
            label = ("💀 " if dead else "") + nick[:10] + (f"  {d['ln']}{unit}" if d else "")
            cv.create_text(tx + tw / 2, ty + lh / 2 + 1, text=label,
                           fill=th["C_GRID_IMG"] if dead else th["C_TEXT"],
                           font=(FONT, max(7, int(c * 0.3)), "bold"))
            self.grid_rects.append((tx, ty, tx + tw, ty + tH, nick))

    def finish_multi_win(self, ranking):
        """마지막 생존자: 승리 처리"""
        self.app.game_over = True
        self.app.core.active = False
        self.app.cancel_timers()
        self.app.stop_repeat()
        self.app.cancel_hud()
        self.app.animating = False
        self.app.clearing = []
        self.app.clock.stop()
        self.app.clock_locked = True
        summary = self.app.finalize_game("win")
        if summary:
            summary["ranking"] = ranking
            summary["rank"] = 1
        self.app.status.config(text="🏆 승리! 마지막 생존자예요!")
        self.app.play("record")
        self.app.fx.record(self.app.cell, self.app.th)
        self.app.kick_fx()
        self.app.audio.set_track(None)
        self.app.update_time_label()
        self.app.draw()
        self.app.schedule_results(3000)

    def handle_match_result(self, ev):
        self.net_in_match = False
        self.match_result = ev
        ranking = ev.get("ranking", [])
        me = self.app.net.nickname
        winner = ev.get("winner")
        ft = int(self.match_rules.get("series_target", 1) or 1)
        series_msg = ""
        if self.series_next_job is not None:
            try:
                self.app.root.after_cancel(self.series_next_job)
            except Exception:
                pass
            self.series_next_job = None
        if winner and not self.app.ai_vs.active:
            if ft >= 2:
                self.series_scores[winner] = self.series_scores.get(winner, 0) + 1
                w_sc = self.series_scores[winner]
                if w_sc >= ft:
                    self.session_wins[winner] = self.session_wins.get(winner, 0) + 1
                    series_msg = f" (FT{ft} 최종 우승! 누적 {self.session_wins[winner]}승)"
                    self.series_scores.clear()
                else:
                    series_msg = f" (세트 {w_sc}/{ft} — 4초 후 다음 세트)"
                    if self.app.net.is_host and self.app.net.connected:
                        self.series_next_job = self.app.root.after(4000, lambda: self.host_start(silent=True, force_ready=True))
            else:
                self.session_wins[winner] = self.session_wins.get(winner, 0) + 1
                series_msg = f" (누적 {self.session_wins[winner]}승)"
        if self.spectator:                       # 관전자: 결과만 잠깐 보여주고 대기실로
            self.app.status.config(text=f"대전 종료! 우승: {winner}{series_msg}")
            if self.app.screen == "game":
                self.app.draw()
            if self.app.results_job is not None:
                self.app.root.after_cancel(self.app.results_job)
            self.app.results_job = self.app.root.after(4000, self.back_to_waiting)
            return
        if self.my_kind == "p" and not self.spectator:
            self.sync_spec_stage()
            if self.puyo_view is not None and self.puyo_view.alive:
                self.puyo_last_score = self.puyo_view.core.score
                self.puyo_last_chain = self.puyo_view.core.max_chain
                self.puyo_view.stop_for_result(("🏆 승리!" if winner == me else "대전 종료") + series_msg)
                self.puyo_view = None
            self.app.game_over = True
            info = {
                "winner": winner,
                "ranking": ranking,
                "rank": ranking.index(me) + 1 if me in ranking else None,
                "score": self.puyo_last_score,
                "max_chain": self.puyo_last_chain,
                "series_msg": series_msg,
            }
            if winner == me:
                self.app.play("record")
            self.app.audio.set_track(None)
            self.app.open_page("puyo_results", self.build_puyo_results, info)
            return
        if winner == me and not self.app.game_over:
            self.finish_multi_win(ranking)
            if series_msg:
                self.app.status.config(text=f"🏆 승리!{series_msg}")
            return
        if self.app.last_summary is not None:
            self.app.last_summary["ranking"] = ranking
            self.app.last_summary["rank"] = ranking.index(me) + 1 if me in ranking else None
        self.app.status.config(text=f"대전 종료! 우승: {winner}{series_msg}")
        if self.app.screen == "game":
            self.app.draw()
            self.app.schedule_results(1200)

    def surrender(self, confirm=True):
        """현재 대전 항복(서렌). 방 연결은 유지하고 즉시 탈락 처리(다인전은 관전 전환)."""
        if self.app.mode != "multi" or not self.net_in_match or self.spectator or self.app.game_over:
            return False
        if confirm:
            ok = messagebox.askyesno(
                "서렌 (항복)",
                "현재 대전에서 항복하시겠습니까?\n"
                "(방 연결은 유지되며, 남은 인원이 있으면 관전으로 전환됩니다.)",
            )
            if not ok:
                return False
            if self.app.mode != "multi" or not self.net_in_match or self.spectator or self.app.game_over:
                return False
        if self.my_kind == "p":
            if self.puyo_view is not None:
                self.puyo_last_score = self.puyo_view.core.score
                self.puyo_last_chain = self.puyo_view.core.max_chain
                self.puyo_view.core.game_over = True
                self.puyo_view.close()
            self.on_puyo_dead()
            if self.net_in_match and not self.app.ai_vs.active:
                self.app.status.config(text="🏳 서렌! 남은 플레이어를 관전 중이에요.")
            return True
        if self.app.core is None:
            return False
        self.app.end_game()
        if self.net_in_match and not self.app.ai_vs.active:
            self.app.status.config(
                text=f"🏳 서렌! 격자 보기로 전환 (남은 {max(0, self.alive_now - 1)}명)"
            )
        return True

    def leave_match(self):
        """대전/방 나가기. 아직 살아 있으면 탈락 처리 후 연결 종료"""
        if self.app.mode == "multi" and self.net_in_match and not self.app.game_over and not self.spectator:
            if self.my_kind == "p":
                self.app.game_over = True
                if self.puyo_view is not None:
                    self.puyo_view.close()
                    self.puyo_view = None
                self.app.net.report_dead()
            elif self.app.core is not None:
                self.app.end_game()
        self.puyo_view = None
        if self.series_next_job is not None:
            try:
                self.app.root.after_cancel(self.series_next_job)
            except Exception:
                pass
            self.series_next_job = None
        self.series_scores.clear()
        self.session_wins.clear()
        self.spectator = False
        self.net_in_match = False
        self.clear_spec_bg()
        self._reset_spec_fx()
        self.sync_spec_stage()
        if self.board_job is not None:
            self.app.root.after_cancel(self.board_job)
            self.board_job = None
        self.chat_log = []
        if self.spec_chat_list is not None:
            try:
                self.spec_chat_list.delete(0, "end")
            except Exception:
                pass
        self.clear_spec_bg()
        self.app.ai_vs.cleanup()
        self.app.ai_vs.last_match = False
        self.app.net.leave()


class Tetris:
    def __init__(self, root):
        self.root = root
        self.root.title(f"NEON TETRIS v{VERSION}")
        self.root.resizable(True, True)

        # 저장되는 설정 (settings.json 에서 불러옴)
        self.keys = DEFAULT_KEYS.copy()
        self.level_mode = True
        self.sound_pref = True          # 사용자가 고른 효과음 설정 (윈도우가 아니면 실제론 꺼짐)
        self.sound_on = SOUND_OK
        self.theme_name = DEFAULT_THEME
        self.custom_theme = default_custom_theme()
        self.fx_particles = True
        self.fx_combo = True
        self.fx_perfect = True
        self.bgm_on = True
        self.bgm_vol = 50
        self.sfx_vol = 70
        self.nickname = ""
        self.sens = dict(DEFAULT_SENS)
        self.raw_settings = {}
        self.patch_seen = None            # 마지막으로 본 패치 노트 버전 (settings.json "patch_notes_seen")
        self.menu = MenuPages(self)
        self.window = WindowController(self)
        self.multi = MultiplayerController(self)
        self.ai_vs = AIVersusController(self)
        self._muted = False
        self._pre_mute = (True, True)
        self.load_settings()
        self.apply_sens()

        self.th = build_theme(self.theme_name, self.custom_theme)
        self.root.configure(bg=self.th["C_PANEL"])

        self.scores = self.load_scores()
        self.last_rank = None
        self.score_recorded = False

        self.stats = StatsStore()
        self.sprint = SprintStore()
        self.ach = AchievementStore()
        self.replays = ReplayStore()
        self.audio = AudioManager(self.sound_on, self.bgm_on, self.sfx_vol, self.bgm_vol)
        self.fx = EffectsManager()
        self.sync_fx_flags()
        self.clock = GameClock()
        self.net = NetworkManager()
        if self.nickname:
            self.net.nickname = self.nickname
        self.nickname = self.net.nickname

        self.mode = "classic"            # classic / sprint / multi
        self.core = None
        self.recorder = None
        self.finalized = True
        self.had_play = False
        self.clock_locked = False
        self.base_metrics = metrics_from_stats(self.stats)
        self.last_summary = None
        self.last_replay = None

        self.cell = BASE_CELL
        self.mbs = int(BASE_CELL * 0.6)
        self.waiting_for = None
        self.base_w = 600
        self.base_h = 660

        self.screen = "game"
        self.page = None
        self.page_builder = None
        self.page_closer = None
        self.page_key = None

        self.started = False
        self.paused = False
        self.counting = False
        self.game_over = False

        self.animating = False
        self.clearing = []
        self.anim_step = 0

        self.timer = None
        self.count_timer = None
        self.lock_timer = None
        self.anim_timer = None
        self.hud_job = None
        self.hud_n = 0
        self.fx_job = None
        self.fx_last = 0.0
        self.results_job = None

        self.repeat_job = None
        self.repeat_key = None
        self.held = set()
        self.release_jobs = {}

        self.build_ui()

        if self.window.bg_path and PIL_OK:
            self.load_background(self.window.bg_path, silent=True)

        self.root.update_idletasks()      # 창 모드 기본 크기를 재서 다른 화면들도 같은 크기로
        self.base_w = max(600, self.container.winfo_reqwidth())
        self.base_h = max(640, self.container.winfo_reqheight())
        self.board_extra_w = self.container.winfo_reqwidth() - WIDTH * BASE_CELL
        self.min_w, self.min_h = self.base_w, self.base_h
        self.restore_window()
        self.root.bind("<Configure>", self.on_root_configure)

        self.root.bind("<KeyPress>", self.on_press)
        self.root.bind("<KeyRelease>", self.on_release)
        self.root.bind("<FocusOut>", self.on_focus_out)
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

        self.restart()
        self.show_menu()
        self.root.after(400, self.menu.check_patch_notes)

    # 점수 / 줄 수는 core 에서 읽어옴 (v2 코드와 같은 이름 유지)
    @property
    def score(self):
        return self.core.score if self.core else 0

    @property
    def lines(self):
        return self.core.lines if self.core else 0

    # ======================================================
    # 설정 / 기록 저장 불러오기
    # ======================================================
    def load_settings(self):
        data = read_json(SETTINGS_FILE, None)
        if not isinstance(data, dict):
            return
        self.raw_settings = data           # 모르는 항목도 저장할 때 그대로 보존
        if isinstance(data.get("patch_notes_seen"), str):
            self.patch_seen = data["patch_notes_seen"]

        merged = DEFAULT_KEYS.copy()
        saved = data.get("keys", {})
        if isinstance(saved, dict):
            for action in merged:
                if isinstance(saved.get(action), str):
                    merged[action] = saved[action]
        if len(set(merged.values())) == len(merged):   # 키 중복이면 무시
            self.keys = merged

        self.level_mode = bool(data.get("level_mode", True))
        self.sound_pref = bool(data.get("sound", True))
        self.sound_on = self.sound_pref and SOUND_OK
        path = data.get("bg_path")
        if isinstance(path, str) and os.path.isfile(path):
            self.window.bg_path = path
        self.window.bg_opts = sanitize_bg_opts(data.get("bg_opts"))

        if data.get("theme") in THEMES or data.get("theme") == CUSTOM_NAME:
            self.theme_name = data["theme"]
        self.custom_theme = sanitize_custom(data.get("custom_theme"))
        self.fx_particles = bool(data.get("fx_particles", True))
        self.fx_combo = bool(data.get("fx_combo", True))
        self.fx_perfect = bool(data.get("fx_perfect", True))
        self.bgm_on = bool(data.get("bgm_on", True))
        sens = data.get("sensitivity")
        if isinstance(sens, dict):
            for k, (lo, hi) in SENS_RANGE.items():
                v = sens.get(k)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    self.sens[k] = max(lo, min(hi, int(v)))
        wg = data.get("window")
        if isinstance(wg, dict):
            ok = {}
            for k in ("w", "h", "x", "y"):
                v = wg.get(k)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    ok[k] = int(v)
            if "w" in ok and "h" in ok:
                ok["zoomed"] = bool(wg.get("zoomed"))
                self.window.win_geom = ok
        self.multi.rules = sanitize_rules(data.get("multi_rules"))
        if isinstance(data.get("custom_rules"), dict):
            self.multi.custom_rules = sanitize_rules(data["custom_rules"])
        nick = data.get("nickname")
        if isinstance(nick, str) and nick.strip():
            self.nickname = nick.strip()[:20]
        for key, attr in (("bgm_volume", "bgm_vol"), ("sfx_volume", "sfx_vol")):
            v = data.get(key)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                setattr(self, attr, max(0, min(100, int(v))))

    def save_settings(self):
        data = dict(self.raw_settings)
        data.update({
            "keys": self.keys,
            "level_mode": self.level_mode,
            "sound": self.sound_pref,
            "bg_path": self.window.bg_path,
            "bg_opts": self.window.bg_opts,
            "theme": self.theme_name,
            "custom_theme": self.custom_theme,
            "fx_particles": self.fx_particles,
            "fx_combo": self.fx_combo,
            "fx_perfect": self.fx_perfect,
            "bgm_on": self.bgm_on,
            "bgm_volume": self.bgm_vol,
            "sfx_volume": self.sfx_vol,
            "nickname": self.nickname,
            "sensitivity": self.sens,
            "multi_rules": self.multi.rules,
            "custom_rules": self.multi.custom_rules,
            "window": self.window_setting(),
        })
        if self.patch_seen:
            data["patch_notes_seen"] = self.patch_seen
        if write_json(SETTINGS_FILE, data):
            self.raw_settings = data

    def apply_sens(self):
        """감도 값을 REPEAT 표에 반영 (DAS/ARR/소프트 드롭)"""
        s = self.sens
        REPEAT["왼쪽 이동"] = (s["das"], s["arr"])
        REPEAT["오른쪽 이동"] = (s["das"], s["arr"])
        REPEAT["아래 이동"] = (s["soft_delay"], s["soft_arr"])

    def set_sens(self, key, v):
        lo, hi = SENS_RANGE[key]
        self.sens[key] = max(lo, min(hi, int(v)))
        self.apply_sens()
        self.save_settings()

    def reset_sens(self):
        self.sens = dict(DEFAULT_SENS)
        self.apply_sens()
        self.save_settings()
        self.open_page("settings", self.build_settings)

    def sync_fx_flags(self):
        self.fx.particles_on = self.fx_particles
        self.fx.combo_on = self.fx_combo
        self.fx.perfect_on = self.fx_perfect

    def load_scores(self):
        """highscore.json 에서 TOP 5 불러오기 (예전 형식도 호환)"""
        data = read_json(HIGHSCORE_FILE, None)
        if not isinstance(data, dict):
            return []
        result = []
        for item in data.get("high_scores", []):
            if isinstance(item, dict) and isinstance(item.get("score"), int):
                result.append({"score": item["score"],
                               "date": str(item.get("date", ""))})
        if not result and isinstance(data.get("high_score"), int) \
                and data["high_score"] > 0:
            result.append({"score": data["high_score"], "date": ""})
        result.sort(key=lambda e: e["score"], reverse=True)
        return result[:MAX_RECORDS]

    def best_score(self):
        return self.scores[0]["score"] if self.scores else 0

    def record_score(self):
        """일반 모드 점수를 TOP 5 에 반영하고 highscore.json 저장 (게임당 1회).
        스프린트 점수는 여기에 섞이지 않는다."""
        if self.core is None or self.mode != "classic":
            return
        if self.score_recorded or self.score <= 0:
            return
        self.score_recorded = True

        entry = {"score": self.score, "date": datetime.date.today().isoformat()}
        self.scores.append(entry)
        self.scores.sort(key=lambda e: e["score"], reverse=True)
        self.scores = self.scores[:MAX_RECORDS]

        self.last_rank = None
        for i, e in enumerate(self.scores):
            if e is entry:
                self.last_rank = i

        write_json(HIGHSCORE_FILE, {"high_score": self.best_score(),
                                    "high_scores": self.scores})

    def toggle_mute(self):
        """단축키 M: 효과음·BGM 일괄 음소거/복원"""
        if not self._muted:
            self._pre_mute = (self.audio.sfx_on, self.audio.bgm_on)
            self._muted = True
            self.audio.sfx_on = False
            self.audio.set_bgm_on(False)
            msg = "🔇 전체 음소거 (M 으로 해제)"
        else:
            sfx_o, bgm_o = self._pre_mute
            self._muted = False
            self.audio.sfx_on = sfx_o
            self.audio.set_bgm_on(bgm_o)
            msg = "🔊 음소거 해제"
        if self.screen == "game":
            self.status.config(text=msg)
        elif self.multi.puyo_view is not None and self.multi.puyo_view.alive:
            self.multi.puyo_view.set_status(msg)

    def on_close(self):
        def _safe(fn, label):
            try:
                fn()
            except Exception as e:
                print(f"[경고] 종료 처리 중 오류({label}): {e}")

        def _cancel_extra_timers():
            self.cancel_hud()
            if self.fx_job is not None:
                self.root.after_cancel(self.fx_job)
                self.fx_job = None
            for job in list(self.release_jobs.values()):
                try:
                    self.root.after_cancel(job)
                except Exception:
                    pass
            self.release_jobs.clear()

        _safe(self.cancel_timers, "timers")
        _safe(_cancel_extra_timers, "extra_timers")
        _safe(self.close_page, "close_page")
        _safe(self.stop_repeat, "repeat")
        _safe(self.record_score, "record_score")
        _safe(lambda: self.finalize_game("aborted"), "finalize_game")
        _safe(self.record_geometry, "record_geometry")
        _safe(self.save_settings, "save_settings")
        _safe(self.net.leave, "net.leave")
        _safe(self.audio.shutdown, "audio.shutdown")
        _safe(self.menu.cleanup, "menu.cleanup")
        _safe(self.window.cleanup, "window.cleanup")
        _safe(self.multi.cleanup, "multi.cleanup")
        _safe(self.ai_vs.cleanup, "ai_vs.cleanup")
        self.root.destroy()

    # ======================================================
    # 테마 색 / 글꼴 도우미
    # ======================================================
    @property
    def scale(self):
        return self.cell / BASE_CELL

    def F(self, size, bold=False):
        """화면 크기(전체화면)에 맞춰 커지는 글꼴"""
        return (FONT, max(7, int(size * self.scale)), "bold" if bold else "normal")

    def make_button(self, parent, text, command, width=11, font=None, pady=3):
        # takefocus=0: 스페이스바로 버튼이 눌리는 문제 방지
        th = self.th
        return tk.Button(
            parent, text=text, width=width, command=command,
            bg=th["C_BTN"], fg=th["C_CYAN"], activebackground=th["C_CYAN"],
            activeforeground=th["C_BG"], disabledforeground=mix(th["C_TEXT"], th["C_BTN"], 0.6),
            relief="flat", bd=0, font=font or (FONT, 9, "bold"),
            takefocus=0, cursor="hand2", pady=pady
        )

    # ======================================================
    # 게임 화면 UI 구성 (v2 레이아웃 + 새 버튼)
    # ======================================================
    def build_ui(self):
        th = self.th
        # 전체화면에서 가운데 정렬되도록 container 안에 모두 배치
        self.container = tk.Frame(self.root, bg=th["C_PANEL"])

        self.canvas = tk.Canvas(
            self.container,
            width=WIDTH * self.cell, height=HEIGHT * self.cell,
            bg=th["C_BG"], highlightthickness=2,
            highlightbackground=th["C_CYAN"], highlightcolor=th["C_CYAN"]
        )
        self.canvas.pack(side="left", padx=10, pady=10)
        self.canvas.bind("<Button-1>", self.on_canvas_click)

        self.panel = tk.Frame(self.container, padx=10, bg=th["C_PANEL"])
        self.panel.pack(side="left", fill="y")

        self.title_label = tk.Label(self.panel, text="TETRIS", bg=th["C_PANEL"],
                                    fg=th["C_CYAN"], font=("Arial", 24, "bold"))
        self.title_label.pack(pady=(10, 2))

        self.score_label = tk.Label(
            self.panel, text="SCORE\n0", bg=th["C_PANEL"], fg=th["C_TEXT"],
            font=("Arial", 15, "bold"))
        self.score_label.pack(pady=2)

        self.high_label = tk.Label(
            self.panel, text="BEST 0", bg=th["C_PANEL"], fg=th["C_PINK"],
            font=("Arial", 11, "bold"))
        self.high_label.pack(pady=2)

        self.info_label = tk.Label(
            self.panel, text="LEVEL -  |  LINES 0", bg=th["C_PANEL"],
            fg=th["C_TEXT"], font=("Arial", 10, "bold"))
        self.info_label.pack(pady=(2, 0))

        self.time_label = tk.Label(
            self.panel, text="TIME 0:00.00", bg=th["C_PANEL"],
            fg=th["C_CYAN"], font=("Arial", 10, "bold"))
        self.time_label.pack(pady=(0, 6))

        # 버튼 (2열 배치)
        btns = tk.Frame(self.panel, bg=th["C_PANEL"])
        btns.pack(pady=2)

        self.btn_mode = self.make_button(btns, "", self.toggle_level_mode)
        self.btn_sound = self.make_button(btns, "", self.toggle_sound)
        self.btn_full = self.make_button(btns, "", self.toggle_fullscreen)
        self.btn_result = self.make_button(btns, "📊 결과", self.show_last_results)
        self.btn_replay = self.make_button(btns, "🎬 리플레이", self.replay_last)

        rows = [
            (self.make_button(btns, "▶ 시작/재개", self.start_game),
             self.make_button(btns, "Ⅱ 일시정지", self.pause)),
            (self.make_button(btns, "새 게임", self.new_game_button),
             self.make_button(btns, "조작 설정", self.show_settings)),
            (self.btn_mode, self.btn_sound),
            (self.make_button(btns, "🖼 배경 변경", self.change_background),
             self.make_button(btns, "배경 초기화", self.reset_background)),
            (self.btn_full,
             self.make_button(btns, "🏆 기록", self.show_records)),
            (self.make_button(btns, "☰ 메뉴", self.go_menu),
             self.make_button(btns, "⚙ 설정", lambda: self.open_page("settings", self.build_settings))),
            (self.btn_result, self.btn_replay),
        ]
        for r, (a, b) in enumerate(rows):
            a.grid(row=r, column=0, padx=2, pady=2)
            b.grid(row=r, column=1, padx=2, pady=2)

        self.btn_target = self.make_button(btns, "", self.cycle_target, width=24)
        self.btn_target.grid(row=len(rows), column=0, columnspan=2, padx=2, pady=2)
        self.btn_target.grid_remove()          # 멀티플레이일 때만 표시

        self.btn_surrender = self.make_button(btns, "🏳 서렌 (항복)", self.multi.surrender, width=24)
        self.btn_surrender.grid(row=len(rows) + 1, column=0, columnspan=2, padx=2, pady=2)
        self.btn_surrender.grid_remove()       # 멀티/AI 대전 중 생존 시만 표시
        self.btn_guide_side = self.make_button(btns, "📖 게임 가이드 [F2]", lambda: self.pages.open_guide_modal(), width=24)
        self.btn_guide_side.grid(row=len(rows) + 2, column=0, columnspan=2, padx=2, pady=2)
        self.btn_patch_side = self.make_button(btns, "📜 패치 노트 [F1]", lambda: self.pages.open_patch_modal(), width=24)
        self.btn_patch_side.grid(row=len(rows) + 3, column=0, columnspan=2, padx=2, pady=2)

        if not SOUND_OK:
            self.btn_sound.config(state="disabled")

        # NEXT(3개) / HOLD 미니 캔버스
        self.mini = tk.Frame(self.panel, bg=th["C_PANEL"])
        self.mini.pack(pady=(10, 0))

        next_frame = tk.Frame(self.mini, bg=th["C_PANEL"])
        next_frame.pack(side="left", padx=5, anchor="n")
        tk.Label(next_frame, text="NEXT", bg=th["C_PANEL"], fg=th["C_CYAN"],
                 font=("Arial", 11, "bold")).pack()
        self.next_canvas = tk.Canvas(
            next_frame, width=5 * self.mbs, height=9 * self.mbs,
            bg=th["C_BG"], highlightthickness=1, highlightbackground=th["C_CYAN"])
        self.next_canvas.pack()

        hold_frame = tk.Frame(self.mini, bg=th["C_PANEL"])
        hold_frame.pack(side="left", padx=5, anchor="n")
        tk.Label(hold_frame, text="HOLD", bg=th["C_PANEL"], fg=th["C_PINK"],
                 font=("Arial", 11, "bold")).pack()
        self.hold_canvas = tk.Canvas(
            hold_frame, width=5 * self.mbs, height=4 * self.mbs,
            bg=th["C_BG"], highlightthickness=1, highlightbackground=th["C_PINK"])
        self.hold_canvas.pack()

        # 조작키 설정창 (기본은 숨김, 열면 NEXT/HOLD 자리를 대신 사용)
        self.settings = tk.Frame(self.panel, bg=th["C_PANEL"])
        tk.Label(self.settings, text="조작키 설정", bg=th["C_PANEL"], fg=th["C_CYAN"],
                 font=(FONT, 12, "bold")).pack(pady=4)

        self.key_buttons = {}
        for action in self.keys:
            row = tk.Frame(self.settings, bg=th["C_PANEL"])
            row.pack(fill="x", pady=1)
            tk.Label(row, text=action, width=10, anchor="w", bg=th["C_PANEL"],
                     fg=th["C_TEXT"], font=(FONT, 9)).pack(side="left")
            btn = tk.Button(row, width=8, bg=th["C_BTN"], fg=th["C_CYAN"], relief="flat",
                            takefocus=0,
                            command=lambda a=action: self.change_key(a))
            btn.pack(side="right")
            self.key_buttons[action] = btn

        self.make_button(self.settings, "기본 설정 복구",
                         self.reset_keys, width=14).pack(pady=6)

        self.status = tk.Label(
            self.panel, text="시작 버튼을 눌러주세요.", bg=th["C_PANEL"],
            fg=th["C_CYAN"], wraplength=190, font=(FONT, 9))
        self.status.pack(pady=8)

        self.key_guide = tk.Label(
            self.panel, text="", bg=th["C_PANEL"],
            fg=mix(th["C_TEXT"], th["C_PANEL"], 0.3),
            justify="left", anchor="w", font=(FONT, 8))
        self.key_guide.pack(side="bottom", fill="x", pady=(2, 6))

        # 상대 화면 (멀티플레이일 때만 오른쪽에 표시)
        self.spec_frame = tk.Frame(self.container, bg=th["C_PANEL"])
        self.spec_title = tk.Label(self.spec_frame, text="👁 상대 화면", bg=th["C_PANEL"],
                                   fg=th["C_PINK"], font=(FONT, 11, "bold"))
        self.spec_title.pack(pady=(10, 2))
        sc = self.spec_cell()
        self.spec_cv = tk.Canvas(self.spec_frame, width=WIDTH * sc, height=HEIGHT * sc,
                                 bg=th["C_BG"], highlightthickness=1,
                                 highlightbackground=th["C_PINK"])
        self.spec_cv.pack()
        self.spec_info = tk.Label(self.spec_frame, text="", bg=th["C_PANEL"], fg=th["C_TEXT"],
                                  font=(FONT, 9))
        self.spec_info.pack(pady=4)
        self.btn_spec = self.make_button(self.spec_frame, "", self.cycle_spec, width=18)
        self.btn_spec.pack(pady=2)
        self.btn_spec.bind("<Button-3>", lambda e: self.cycle_spec(-1))
        self.update_spec_button()
        # 관전자/탈락자용: 순위 목록 + 격자 조작 버튼 (평소엔 숨김)
        self.rank_lb = tk.Listbox(self.spec_frame, width=20, height=16, bg=th["C_BG"], fg=th["C_TEXT"],
                                  highlightthickness=1, highlightbackground=th["C_PINK"],
                                  selectbackground=th["C_BG"], selectforeground=th["C_TEXT"],
                                  activestyle="none", font=(FONT, 9), exportselection=False)
        self.rank_btns = tk.Frame(self.spec_frame, bg=th["C_PANEL"])
        self.make_button(self.rank_btns, "◀", lambda: self.spec_step(-1), width=3).pack(side="left", padx=2)
        self.make_button(self.rank_btns, "격자/크게 [G]", self.toggle_spec_view, width=12).pack(side="left", padx=2)
        self.make_button(self.rank_btns, "▶", lambda: self.spec_step(1), width=3).pack(side="left", padx=2)
        self.multi._rank_shown = False

        self.update_key_buttons()
        self.update_mode_button()
        self.update_sound_button()
        self.update_full_button()
        self.update_result_buttons()

    def rebuild_game_ui(self):
        """테마가 바뀌었을 때 게임 화면을 새 색으로 다시 만든다 (게임 상태는 core 에 있어 유지됨)"""
        was_shown = self.container.winfo_ismapped()
        status = self.status.cget("text")
        self.container.destroy()
        self.build_ui()
        self.apply_layout(self.cell, redraw=False)
        self.status.config(text=status)
        self.update_mode_widgets()
        if was_shown:
            self.container.pack(expand=True)
        if self.window.bg_full_lbl is not None and self.window.bg_full_photo is not None:
            try:
                self.window.bg_full_lbl.lower()
            except Exception:
                pass

    # ======================================================
    # 창 크기 / 위치 기억 + 자유 크기 조절 (v5.4)
    # ======================================================
    # ---- WindowController 위임 메서드 ----
    def point_on_screen(self, px, py):
        return self.window.point_on_screen(px, py)
    def restore_window(self):
        return self.window.restore_window()
    def record_geometry(self):
        return self.window.record_geometry()
    def window_setting(self):
        return self.window.window_setting()
    def on_root_configure(self, event):
        return self.window.on_root_configure(event)
    def apply_resize(self):
        return self.window.apply_resize()
    def calc_cell(self):
        return self.window.calc_cell()
    def fit_cell(self, force=False):
        return self.window.fit_cell(force)
    def update_minsize(self):
        return self.window.update_minsize()
    def reset_window(self):
        return self.window.reset_window()
    def toggle_fullscreen(self):
        return self.window.toggle_fullscreen()
    def update_full_button(self):
        return self.window.update_full_button()
    def load_background(self, path, silent=False):
        return self.window.load_background(path, silent)
    def rebuild_background(self):
        return self.window.rebuild_background()
    def change_background(self):
        return self.window.change_background()
    def reset_background(self):
        return self.window.reset_background()








    STATEFUL_PAGES = ("replay_view", "calib", "lobby", "waiting", "puyo", "puyo_versus", "bg_editor")




    def apply_layout(self, cell, redraw=True):
        """블록 크기를 바꿔 화면 크기에 맞춤 (전체화면 대응)"""
        self.cell = cell
        self.mbs = max(14, int(cell * 0.6))
        self.canvas.config(width=WIDTH * cell, height=HEIGHT * cell)
        self.next_canvas.config(width=5 * self.mbs, height=9 * self.mbs)
        self.hold_canvas.config(width=5 * self.mbs, height=4 * self.mbs)
        sc = self.spec_cell()
        self.spec_cv.config(width=WIDTH * sc, height=HEIGHT * sc)
        self.multi.spec_bg_photos.clear()
        self.rebuild_background()
        if redraw:
            self.draw()
            self.draw_next()
            self.draw_hold()

    # ======================================================
    # 화면 전환 (메인 메뉴 / 게임 / 각종 페이지)
    # ======================================================
    def page_size(self):
        s = self.scale
        w, h = int(self.base_w * s), int(self.base_h * s)
        rw, rh = self.root.winfo_width(), self.root.winfo_height()
        if rw > 200 and rh > 200:
            w, h = min(w, rw), min(h, rh)
        return w, h

    def close_page(self):
        if self.page_closer:
            try:
                self.page_closer()
            except Exception:
                pass
            self.page_closer = None
        if self.page is not None:
            self.page.destroy()
            self.page = None
        self.page_key = None

    def leave_game_screen(self):
        """게임 화면을 떠날 때: 진행 중이면 일시정지 (시간도 멈춤)"""
        if self.screen != "game":
            return
        if self.counting:
            if self.count_timer is not None:
                self.root.after_cancel(self.count_timer)
                self.count_timer = None
            self.counting = False
            if self.started:
                self.paused = True
            self.canvas.delete("overlay")
        elif self.started and not self.paused and not self.game_over:
            self.pause()
        self.stop_repeat()
        self.held.clear()
        if self.multi.spec_beam_job is not None:
            try:
                self.root.after_cancel(self.multi.spec_beam_job)
            except Exception:
                pass
            self.multi.spec_beam_job = None
        self.waiting_for = None
        if self.results_job is not None:
            self.root.after_cancel(self.results_job)
            self.results_job = None
        self.cancel_hud()

    def goto_game(self):
        self.leave_game_screen()
        self.close_page()
        self.container.pack_forget()
        self.container.pack(expand=True)
        self.screen = "game"
        self.page_builder = None
        self.audio.set_track(None if self.game_over else "game")
        self.update_mode_widgets()
        self.multi.sync_spec_stage()
        self.draw()
        self.draw_next()
        self.draw_hold()
        if self.window.bg_src is not None and self.window.bg_opts.get("scope") == "screen":
            self.window.schedule_bg_sync()

    def open_page(self, name, builder, *args):
        """게임 화면 대신 페이지(메뉴/통계/설정 등)를 보여준다"""
        if self.in_match() and self.screen in ("game", "puyo_versus"):
            if self.screen == "game":
                self.status.config(text="대전 중에는 다른 화면으로 갈 수 없어요. (☰ 메뉴 = 나가기)")
            elif self.multi.puyo_view is not None:
                self.multi.puyo_view.set_status("대전 중에는 다른 화면으로 갈 수 없어요. (Esc = 나가기)")
            return
        self.leave_game_screen()
        self.close_page()
        self.container.pack_forget()
        self.screen = name
        self.page_builder = (name, builder, args)
        self.update_minsize()
        self.fit_cell()
        w, h = self.page_size()
        self.page = tk.Frame(self.root, bg=self.th["C_PANEL"], width=w, height=h)
        self.page.pack_propagate(False)
        self.page.pack(expand=True)
        builder(self.page, *args)
        if name not in ("puyo", "puyo_versus"):
            self.audio.set_track("menu")

    def refresh_page(self):
        if self.page_builder and self.screen != "game":
            name, builder, args = self.page_builder
            self.open_page(name, builder, *args)

    def show_menu(self):
        self.open_page("menu", self.build_menu)

    def go_menu(self):
        """게임 화면의 ☰ 메뉴 버튼. 대전 중이면 확인 후 나가기(탈락 처리)"""
        if self.mode == "multi" and (self.net.connected or self.multi.net_in_match):
            if self.in_match() and not messagebox.askyesno(
                    "대전 나가기", "관전을 끝내고 나갈까요?" if self.multi.spectator
                    else "지금 나가면 탈락(패배) 처리돼요. 나갈까요?"):
                return
            self.leave_match()
        self.show_menu()

    def start_mode(self, mode):
        """메뉴에서 모드 선택. 같은 모드로 진행 중인 판이 있으면 이어서(일시정지 상태) 보여줌"""
        if mode != "multi" and (self.net.connected or self.multi.net_in_match):
            self.leave_match()
        if self.mode == mode and self.started and not self.game_over:
            self.goto_game()
            return
        self.mode = mode
        self.goto_game()
        self.restart()
        self.update_mode_widgets()

    def update_mode_widgets(self):
        sprint = self.mode == "sprint"
        multi = self.mode == "multi"
        self.title_label.config(text="SPRINT" if sprint else "VERSUS" if multi else "TETRIS")
        if multi:
            self.btn_target.grid()
            if self.multi.spec_active():
                self.btn_surrender.grid_remove()
            else:
                self.btn_surrender.grid()
            self.update_target_button()
            self.spec_frame.pack(side="left", anchor="n", padx=(0, 10))
            self.refresh_spec_panel()
            self.draw_spec()
        else:
            self.btn_target.grid_remove()
            self.btn_surrender.grid_remove()
            self.spec_frame.pack_forget()
        if sprint or multi:
            self.btn_mode.config(text="레벨 해당 없음", state="disabled")
        else:
            self.btn_mode.config(state="normal")
            self.update_mode_button()
        self.update_key_guide()
        self.update_minsize()
        self.fit_cell()

    # ======================================================
    # 전체화면 (F11 / 버튼, Esc 로 해제)
    # ======================================================


    # ======================================================
    # 모드 / 사운드 토글
    # ======================================================
    def update_mode_button(self):
        self.btn_mode.config(
            text="레벨업 ON" if self.level_mode else "레벨업 OFF")

    def toggle_level_mode(self):
        if self.mode == "sprint":
            return
        self.set_level_mode(not self.level_mode)
        self.status.config(
            text="레벨업 모드: 줄을 지울수록 빨라져요." if self.level_mode
            else "클래식 모드: 속도 고정.")
        self.draw()

    def set_level_mode(self, on):
        self.level_mode = bool(on)
        if self.core is not None and self.mode == "classic":
            self.core.level_mode = self.level_mode
        self.update_mode_button()
        self.save_settings()

    def current_level(self):
        return self.core.current_level() if self.core else 1

    def get_speed(self):
        if self.mode == "sprint":
            return SPRINT_SPEED
        if not self.level_mode:
            return SPEED
        return max(MIN_SPEED, SPEED - (self.current_level() - 1) * SPEED_STEP)

    def update_sound_button(self):
        if not SOUND_OK:
            self.btn_sound.config(text="사운드 미지원")
        else:
            self.btn_sound.config(
                text="사운드 ON" if self.sound_on else "사운드 OFF")

    def toggle_sound(self):
        if not SOUND_OK:
            return
        self.set_sfx_on(not self.sound_on)

    def set_sfx_on(self, on):
        self.sound_pref = bool(on)
        self.sound_on = self.sound_pref and SOUND_OK
        self.audio.sfx_on = self.sound_on
        self.update_sound_button()
        self.save_settings()

    def set_bgm_on(self, on):
        self.bgm_on = bool(on)
        self.audio.set_bgm_on(self.bgm_on)
        self.save_settings()

    def play(self, name, combo=0):
        self.audio.play(name, combo)

    # ======================================================
    # 배경화면
    # ======================================================




    # ======================================================
    # 기록 보기 (v2 TOP 5 팝업 그대로)
    # ======================================================
    def show_records(self):
        if self.started and not self.paused and not self.game_over \
                and not self.counting:
            self.pause()
        if not self.scores:
            text = "아직 기록이 없어요."
        else:
            text = "\n".join(
                f"{i + 1}위   {e['score']:,}점   {e['date']}"
                for i, e in enumerate(self.scores))
        messagebox.showinfo("TOP 5", text)

    def update_result_buttons(self):
        self.btn_result.config(state="normal" if self.last_summary else "disabled")
        self.btn_replay.config(state="normal" if self.last_replay else "disabled")

    # ======================================================
    # 게임 초기화
    # ======================================================
    def restart(self, seed=None):
        self.cancel_timers()
        self.stop_repeat()
        self.cancel_hud()
        if self.core is not None:
            self.record_score()               # 진행 중이던 점수도 기록에 반영 (일반 모드만)
            self.finalize_game("aborted")     # 통계/리플레이 저장

        if seed is None:
            seed = random.getrandbits(32)
        sprint = self.mode == "sprint"
        target = SPRINT_LINES if sprint else 0
        lm = self.level_mode and self.mode == "classic"
        self.core = GameCore(seed, lm, target,
                             self.multi.match_rules if self.mode == "multi" else None,
                             self.multi.match_limits if self.mode == "multi" else None,
                             mode=self.mode)   # 새 판은 완전히 새 상태
        # 대전은 상대 공격이 섞여 입력만으로 재현할 수 없어 리플레이를 기록하지 않음
        self.recorder = None if self.mode == "multi" else ReplayRecorder(seed, self.mode, lm, target)
        self.clock.reset()
        self.clock_locked = False
        self.finalized = False
        self.had_play = False
        self.score_recorded = False
        self.last_rank = None
        self.last_summary = None
        self.last_replay = None
        self.base_metrics = metrics_from_stats(self.stats)
        self.fx.clear()

        self.started = False
        self.paused = False
        self.counting = False
        self.game_over = False
        self.animating = False
        self.clearing = []

        self.status.config(text="시작 버튼을 눌러주세요.")
        self.update_result_buttons()
        self.update_time_label()
        self.draw()
        self.draw_next()
        self.draw_hold()
        if self.window.bg_src is not None and self.window.bg_opts.get("scope") == "screen":
            self.window.schedule_bg_sync()
        if self.screen == "game":
            self.audio.set_track("game")

    def cancel_lock(self):
        if self.lock_timer is not None:
            self.root.after_cancel(self.lock_timer)
            self.lock_timer = None

    def cancel_timers(self, include_anim=True):
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        if self.count_timer is not None:
            self.root.after_cancel(self.count_timer)
            self.count_timer = None
        self.cancel_lock()
        if include_anim:
            if self.anim_timer is not None:
                self.root.after_cancel(self.anim_timer)
                self.anim_timer = None
            if self.results_job is not None:
                self.root.after_cancel(self.results_job)
                self.results_job = None

    # ======================================================
    # 시간 표시(HUD) - 게임 중일 때만 0.1초마다 라벨 한 줄 갱신
    # ======================================================
    def cancel_hud(self):
        if self.hud_job is not None:
            self.root.after_cancel(self.hud_job)
            self.hud_job = None

    def start_hud(self):
        self.cancel_hud()
        self.hud_n = 0
        self.hud_job = self.root.after(100, self.hud_tick)

    def hud_tick(self):
        self.hud_job = None
        if (self.screen != "game" or not self.started or self.paused
                or self.game_over or self.core is None):
            return
        if self.mode == "ultra" and self.clock.ms() >= ULTRA_MS and not self.counting:
            self.core.finished = True
            self.finish_sprint()
            return
        self.update_time_label()
        self.hud_n += 1
        if self.hud_n % 10 == 0:          # 1초마다 업적(생존 시간 등) 확인
            self.check_achievements()
        self.hud_job = self.root.after(100, self.hud_tick)

    def update_time_label(self):
        ms = self.clock.ms() if self.core else 0
        mins = ms / 60000.0
        apm = self.core.stats["actions"] / mins if (self.core and mins > 0.05) else 0
        if self.mode == "ultra":
            rem = max(0, ULTRA_MS - ms)
            text = f"⏱ {fmt_time(rem)}  |  APM {apm:.0f}"
        elif self.mode == "cheese" and self.core:
            text = f"🧀 {self.core.cheese_cleared}/{CHEESE_LINES}  |  {fmt_time(ms)}  |  APM {apm:.0f}"
        else:
            text = f"TIME {fmt_time(ms)}  |  APM {apm:.0f}"
        if text != getattr(self, "_time_text", None):
            self._time_text = text
            self.time_label.config(text=text)

    # ======================================================
    # 시작 / 카운트다운
    # ======================================================
    def start_game(self):
        if self.game_over or self.counting or self.multi.spectator:
            return
        if self.settings.winfo_ismapped():
            return
        if self.started and not self.paused:
            return
        self.paused = False
        self.begin_countdown()

    def begin_countdown(self):
        self.cancel_timers(include_anim=False)
        self.counting = True
        self.count_number = 3
        self.count_text = ""
        self.status.config(text="게임 준비 중...")
        self.draw()
        self.countdown()

    def countdown(self):
        self.canvas.delete("overlay")
        text = str(self.count_number) if self.count_number > 0 else "START!"
        self.count_text = text
        self.canvas.create_text(
            WIDTH * self.cell // 2, HEIGHT * self.cell // 2, text=text,
            fill=self.th["C_CYAN"], font=("Arial", int(self.cell * 1.5), "bold"),
            tags="overlay")

        if self.count_number > 0:
            self.count_number -= 1
            self.count_timer = self.root.after(700, self.countdown)
        else:
            self.count_timer = self.root.after(500, self.finish_countdown)

    def finish_countdown(self):
        self.count_timer = None
        self.counting = False
        self.started = True
        self.paused = False
        self.had_play = True
        if not self.clock_locked:
            self.clock.start()              # 카운트다운이 끝난 순간부터 시간 측정
        self.status.config(text=self.idle_text())
        self.draw()
        self.start_hud()
        if not self.animating:
            self.ensure_lock()
            self.start_gravity()

    # ======================================================
    # NEXT / HOLD 표시
    # ======================================================
    def draw_next(self):
        if self.core is None:
            return
        cv = self.next_canvas
        cv.delete("all")
        if self.multi.spectator:
            return
        slot = 3 * self.mbs
        for i, index in enumerate(self.core.queue[:NEXT_COUNT]):
            draw_mini_piece(cv, index, 5 * self.mbs, slot, i * slot, self.mbs, self.th)

    def draw_hold(self):
        if self.core is None:
            return
        cv = self.hold_canvas
        cv.delete("all")
        if self.multi.spectator:
            return
        if self.core.hold_index is not None:
            draw_mini_piece(cv, self.core.hold_index, 5 * self.mbs, 4 * self.mbs, 0,
                            self.mbs, self.th, dim=self.core.hold_used)

    # ======================================================
    # 입력 → 게임 동작 (성공한 동작만 리플레이에 기록)
    # ======================================================
    def idle_text(self):
        text = "게임 진행 중"
        if self.mode == "multi" and self.multi.match_limits:
            text += " · 🚫 " + ", ".join(lb for k, lb in LIMIT_KEYS if self.multi.match_limits.get(k))
        return text

    def rec(self, code):
        if self.recorder is not None and self.started:
            self.recorder.add(self.clock.ms(), code)

    def after_move(self):
        """플레이어가 움직인 뒤 락 딜레이 처리 (바닥이면 타이머 연장)"""
        core = self.core
        if core.collides(core.x, core.y + 1, core.shape):
            if self.lock_timer is None:
                self.lock_timer = self.root.after(LOCK_DELAY, self.on_lock_timer)
            elif core.lock_resets < MAX_LOCK_RESETS:
                self.root.after_cancel(self.lock_timer)
                core.lock_resets += 1
                self.lock_timer = self.root.after(LOCK_DELAY, self.on_lock_timer)
        else:
            self.cancel_lock()

    def ensure_lock(self):
        core = self.core
        if core.active and self.lock_timer is None \
                and core.collides(core.x, core.y + 1, core.shape):
            self.lock_timer = self.root.after(LOCK_DELAY, self.on_lock_timer)

    def do_move(self, dx):
        if self.core.move(dx, 0):
            self.rec(EV_LEFT if dx < 0 else EV_RIGHT)
            self.after_move()
            self.draw()
            return True
        return False

    def do_soft(self):
        if self.core.soft_drop():
            self.rec(EV_SOFT)
            self.after_move()
            self.draw()
            return True
        return False

    def do_rotate(self, direction):
        if self.core.rotate(direction):
            self.rec(EV_CW if direction > 0 else EV_CCW)
            self.play("rotate")
            self.after_move()
            self.draw()
            return True
        return False

    def do_hold(self):
        if self.core.limits.get("no_hold"):
            self.status.config(text="🚫 방장이 홀드를 금지했어요")
            return False
        if self.core.hold():
            self.rec(EV_HOLD)
            self.play("hold")
            self.cancel_lock()
            self.draw_hold()
            self.draw_next()
            if self.core.game_over:
                self.end_game()
                return True
            self.draw()
            return True
        return False

    def do_drop(self):
        if not self.core.active:
            return False
        self.rec(EV_HARD)
        self.handle_lock(self.core.hard_drop())
        return True

    def on_lock_timer(self):
        """락 딜레이가 끝나 블록이 자동으로 고정됨"""
        self.lock_timer = None
        core = self.core
        if not core.active or self.game_over or self.animating or self.paused \
                or self.counting:
            return
        self.rec(EV_LOCK)
        self.handle_lock(core.lock())

    # ======================================================
    # 고정 / 줄 삭제 연출 / 점수 후처리
    # ======================================================
    def handle_lock(self, info):
        self.cancel_lock()
        if info is None:
            return
        if info["lockout"]:                   # 화면 위로 쌓이면 게임 오버
            self.end_game()
            return
        rows = info["rows"]
        if rows:
            core = self.core
            gc_now = sum(1 for r in rows if 8 in core.board[r]) if core.cheese_target else 0
            if ((core.sprint_target and core.lines + len(rows) >= core.sprint_target) or
                    (core.cheese_target and core.cheese_cleared + gc_now >= core.cheese_target)):
                self.clock.stop()             # 마지막 줄을 완성한 순간 시간 정지
                self.clock_locked = True
            self.start_clear_animation(rows)
        else:
            self.after_lock(info["outcome"])
            if self.core.game_over:
                self.end_game()
                return
            self.draw()
            if self.started and not self.paused and not self.game_over \
                    and not self.counting:
                self.start_gravity()

    def start_clear_animation(self, rows):
        self.animating = True
        self.clearing = rows
        self.anim_step = 0
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        self.animate_clear()

    def animate_clear(self):
        self.anim_timer = None
        if self.anim_step >= CLEAR_FRAMES:
            self.finish_clear()
            return
        self.anim_step += 1
        self.draw()
        self.anim_timer = self.root.after(CLEAR_FRAME_MS, self.animate_clear)

    def finish_clear(self):
        outcome = self.core.resolve()
        self.clearing = []
        self.animating = False
        self.after_lock(outcome)
        if outcome["finished"]:
            self.finish_sprint()
            return
        if self.core.game_over:
            self.end_game()
            return
        self.draw()
        if self.started and not self.paused and not self.game_over \
                and not self.counting:
            self.start_gravity()

    @staticmethod
    def outcome_sound(o):
        """줄 삭제 결과 → (효과음 이름, 콤보 수). 리플레이도 같은 규칙 사용"""
        combo = o["combo"] if o["combo"] >= 1 else 0
        if o["pc"]:
            name = "pc"
        elif o["leveled"]:
            name = "levelup"
        elif o["cleared"] == 4:
            name = "tetris"
        elif o["tspin"]:
            name = "tspin"
        elif o["cleared"]:
            name = "clear"
        else:
            name = "lock"
        return name, combo

    def after_lock(self, o):
        """점수/메시지/효과음/연출/업적 후처리 (점수 계산 자체는 GameCore 가 함)"""
        if self.mode == "multi":
            self.after_lock_multi(o)
        if o["msgs"]:
            self.status.config(text=" · ".join(o["msgs"]))
        elif not self.game_over and self.started:
            self.status.config(text=self.idle_text())
        name, combo = self.outcome_sound(o)
        self.play(name, combo)
        self.fx.on_outcome(o, self.cell, self.th)
        if self.fx.active():
            self.kick_fx()
        self.check_achievements()
        self.draw_next()
        self.draw_hold()

    def check_achievements(self):
        if self.core is None or self.finalized:
            return
        m = combine_metrics(self.base_metrics,
                            session_metrics(self.core, self.mode, self.clock.ms()))
        new = self.ach.evaluate(m)
        for a in new:
            self.fx.toast(a[1], a[2])
            self.play("achieve")
        if new:
            self.kick_fx()

    # ======================================================
    # 게임 종료 / 스프린트 완주 / 결과 저장
    # ======================================================
    def finalize_game(self, outcome):
        """한 판의 결과를 통계 / 스프린트 기록 / 리플레이 / 업적에 저장 (판당 1회)"""
        if self.core is None or self.finalized or not self.had_play:
            return None
        c = self.core
        self.finalized = True
        if outcome == "aborted" and sum(c.stats["pieces"]) == 0:
            return None                      # 블록 하나도 못 놓고 나간 판은 기록하지 않음
        self.clock.stop()
        time_ms = self.clock.ms()
        mins = max(time_ms / 60000.0, 1e-6)
        stats = dict(c.stats)
        stats["pieces"] = list(c.stats["pieces"])
        summary = {
            "mode": self.mode, "outcome": outcome,
            "date": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "time_ms": time_ms, "score": c.score, "lines": c.lines,
            "level": c.current_level(),
            "apm": stats["actions"] / mins, "ppm": c.lines / mins,
            "stats": stats, "pieces_total": sum(stats["pieces"]),
            "cheese_cleared": c.cheese_cleared,
            "record": None, "replay": None, "new_ach": [],
        }
        try:
            if self.recorder is not None and self.recorder.events:
                meta = {"date": summary["date"], "outcome": outcome, "score": c.score,
                        "lines": c.lines, "time_ms": time_ms,
                        "duration_ms": time_ms + CLEAR_TOTAL_MS, "apm": round(summary["apm"], 1)}
                keep = {e.get("replay") for e in self.sprint.best if e.get("replay")}
                summary["replay"] = self.replays.save(self.recorder, meta, keep)
            if outcome == "cleared" and self.mode == "sprint":
                entry = {"time_ms": time_ms, "date": summary["date"],
                         "apm": round(summary["apm"], 1), "lines": c.lines,
                         "pieces": summary["pieces_total"], "replay": summary["replay"]}
                summary["record"] = self.sprint.add(entry)
            self.stats.add_game(summary)
            new = self.ach.evaluate(metrics_from_stats(self.stats))
            summary["new_ach"] = [a[1] for a in new]
            for a in new:
                self.fx.toast(a[1], a[2])
            if new:
                self.play("achieve")
                self.kick_fx()
            self.base_metrics = metrics_from_stats(self.stats)
        except Exception as e:
            print(f"[경고] 결과 저장 중 오류 (게임은 계속됩니다): {e}")
        self.last_summary = summary
        self.last_replay = summary.get("replay")
        self.update_result_buttons()
        return summary

    def end_game(self):
        """게임 오버 (일반 모드 / 스프린트 실패)"""
        if self.game_over:
            return
        self.game_over = True
        self.core.active = False
        self.cancel_timers()
        self.stop_repeat()
        self.cancel_hud()
        self.clock.stop()
        self.clock_locked = True
        self.animating = False
        self.clearing = []
        self.record_score()
        self.finalize_game("gameover")
        if self.mode == "multi":
            self.send_board_now()
            if self.multi.board_job is not None:
                self.root.after_cancel(self.multi.board_job)
                self.multi.board_job = None
            if self.ai_vs.active:
                self.ai_vs.on_player_dead()
                self.play("gameover")
                self.audio.set_track(None)
                self.update_time_label()
                self.draw()
                return
            self.net.report_dead()
            self.multi.spec_view, self.multi.spec_page = "auto", 0       # 탈락하면 TETR.IO 관전 스테이지로 전환
            self.refresh_spec_panel()
            self.multi.sync_spec_stage()
            self.update_watch()
            self.status.config(text=f"💀 탈락! 격자 보기로 전환 (남은 {max(0, self.multi.alive_now - 1)}명)")
            self.play("gameover")
            self.audio.set_track(None)
            self.update_time_label()
            self.draw()
            return
        if self.mode == "sprint":
            self.status.config(text=f"실패! {min(self.lines, SPRINT_LINES)}/{SPRINT_LINES}줄")
        else:
            self.status.config(
                text="게임 오버! 🎉 신기록!" if self.last_rank == 0 else "게임 오버!")
        self.play("gameover")
        self.audio.set_track(None)
        self.update_time_label()
        self.draw()
        self.schedule_results(1500)

    def finish_sprint(self):
        """40줄 완주"""
        self.game_over = True
        self.core.active = False
        self.cancel_timers()
        self.stop_repeat()
        self.cancel_hud()
        self.animating = False
        self.clearing = []
        self.clock.stop()
        summary = self.finalize_game("cleared")
        t = summary["time_ms"] if summary else self.clock.ms()
        kind = summary["record"] if summary else None
        if self.mode == "ultra":
            self.status.config(text=f"⏱ 2분 울트라 종료!  {self.core.score:,} 점")
            self.play("levelup")
        elif kind:
            self.status.config(text=f"🎉 NEW RECORD!  {fmt_time(t)}")
            self.fx.record(self.cell, self.th)
            self.kick_fx()
            self.play("record")
        else:
            lbl = "🧀 치즈 클리어!" if self.mode == "cheese" else "완주!"
            self.status.config(text=f"{lbl}  {fmt_time(t)}")
            self.play("levelup")
        self.audio.set_track(None)
        self.update_time_label()
        self.draw()
        self.schedule_results(3200 if kind else 1600)

    def schedule_results(self, delay):
        if self.results_job is not None:
            self.root.after_cancel(self.results_job)
        self.results_job = self.root.after(delay, self.show_last_results)

    def show_last_results(self):
        self.results_job = None
        if self.last_summary:
            self.open_page("results", self.build_results, self.last_summary)

    def replay_last(self):
        if self.last_replay:
            self.open_page("replay_view", self.build_replay_view, self.last_replay)

    # ======================================================
    # 연출 갱신 루프 (연출이 있을 때만 약 30fps, 없으면 멈춤)
    # ======================================================
    def kick_fx(self):
        if self.fx_job is None and self.fx.active():
            self.fx_last = time.perf_counter()
            self.fx_job = self.root.after(33, self.fx_loop)

    def fx_loop(self):
        self.fx_job = None
        now = time.perf_counter()
        dt = now - self.fx_last
        self.fx_last = now
        self.fx.tick(dt)
        if self.screen == "game":
            self.fx.draw(self.canvas, self.cell, self.th)
        if self.fx.active():
            self.fx_job = self.root.after(33, self.fx_loop)
        elif self.screen == "game":
            self.canvas.delete("fx")

    # ======================================================
    # 자동 낙하
    # ======================================================
    def start_gravity(self):
        if self.timer is not None:
            self.root.after_cancel(self.timer)
        self.timer = self.root.after(self.get_speed(), self.tick)

    def tick(self):
        self.timer = None
        if not self.started or self.paused or self.game_over \
                or self.counting or self.animating:
            return

        core = self.core
        if core.active:
            if core.gravity_step():
                self.rec(EV_GRAV)
                self.after_move()
                self.draw()
            else:
                self.ensure_lock()

        self.timer = self.root.after(self.get_speed(), self.tick)

    # ======================================================
    # 일시정지 (시간 측정도 함께 멈춤)
    # ======================================================
    def pause(self):
        if self.mode == "multi" or not self.started or self.game_over or self.counting:
            return                      # 대전은 일시정지할 수 없음
        if self.paused:
            self.start_game()
            return

        self.paused = True
        self.clock.stop()
        self.cancel_hud()
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        self.cancel_lock()
        self.stop_repeat()
        self.status.config(text="일시정지")
        self.update_time_label()
        self.draw()

    # ======================================================
    # 조작키 설정 (v2 그대로)
    # ======================================================
    def show_settings(self):
        if self.counting or self.in_match():
            return

        if self.settings.winfo_ismapped():
            self.settings.pack_forget()
            self.mini.pack(before=self.status, pady=(10, 0))
            self.key_guide.pack(side="bottom", fill="x", pady=(2, 6))
            self.waiting_for = None
            self.status.config(text="")
            if self.started and not self.game_over:
                self.paused = True
                self.clock.stop()
                self.status.config(text="일시정지")
                self.draw()
        else:
            if self.started and not self.paused:
                self.pause()
            self.mini.pack_forget()
            self.key_guide.pack_forget()
            self.settings.pack(before=self.status, fill="x", pady=6)

    def open_key_settings(self):
        """설정 페이지에서 '조작키 변경' → 게임 화면의 조작키 패널을 연다"""
        self.goto_game()
        if not self.settings.winfo_ismapped():
            self.show_settings()

    def change_key(self, action):
        self.waiting_for = action
        self.status.config(text=f"{action}에 사용할 키를 누르세요.")

    def reset_keys(self):
        self.keys = DEFAULT_KEYS.copy()
        self.waiting_for = None
        self.update_key_buttons()
        self.save_settings()
        self.status.config(text="기본 키로 복구했습니다.")

    def update_key_buttons(self):
        for action, btn in self.key_buttons.items():
            key = self.keys[action]
            btn.config(text="Space" if key == "space" else key.upper())
        self.update_key_guide()

    def update_key_guide(self):
        if not hasattr(self, "key_guide"):
            return
        def fk(act):
            k = self.keys.get(act, "")
            return "Space" if k == "space" else k.upper()
        tail = ("Tab 대상 · V 상대 · M 음소거" if self.mode == "multi"
                else f"일시정지: {fk('일시정지')} · R 재시작 · M 음소거")
        txt = (
            f"이동: {fk('왼쪽 이동')}/{fk('오른쪽 이동')}  ·  내리기: {fk('아래 이동')}\n"
            f"회전: {fk('시계 회전')}/{fk('반시계 회전')}  ·  드롭: {fk('즉시 낙하')}\n"
            f"홀드: {fk('홀드')}/Shift  ·  {tail}"
        )
        self.key_guide.config(text=txt)

    # ======================================================
    # 키 입력 (DAS: 길게 누르면 직접 반복 처리)
    # ======================================================
    def action_of(self, key):
        if key in ("shift_l", "shift_r"):
            return "홀드"
        for action, k in self.keys.items():
            if k == key:
                return action
        return None

    def can_act(self):
        return (self.screen == "game" and self.started and not self.paused
                and not self.game_over and not self.counting and not self.animating
                and self.core.active and not self.settings.winfo_ismapped())

    def apply_action(self, action):
        """동작 실행. 실제로 수행됐으면 True"""
        if action == "왼쪽 이동":
            return self.do_move(-1)
        if action == "오른쪽 이동":
            return self.do_move(1)
        if action == "아래 이동":
            return self.do_soft()
        if action == "시계 회전":
            return self.do_rotate(1)
        if action == "반시계 회전":
            return self.do_rotate(-1)
        if action == "즉시 낙하":
            return self.do_drop()
        if action == "홀드":
            return self.do_hold()
        return False

    def start_repeat(self, key, action, delay):
        self.stop_repeat()
        self.repeat_key = key
        self.repeat_job = self.root.after(
            delay, lambda: self.do_repeat(key, action))

    def stop_repeat(self):
        if self.repeat_job is not None:
            self.root.after_cancel(self.repeat_job)
        self.repeat_job = None
        self.repeat_key = None

    def do_repeat(self, key, action):
        self.repeat_job = None
        if key not in self.held or not (
                self.started and not self.paused
                and not self.game_over and not self.counting):
            return
        if self.can_act():
            self.apply_action(action)
        self.repeat_job = self.root.after(
            REPEAT[action][1], lambda: self.do_repeat(key, action))

    def on_press(self, event):
        key = event.keysym.lower()

        # 리눅스 자동반복(release+press 쌍) 무시
        if key in self.release_jobs:
            self.root.after_cancel(self.release_jobs.pop(key))
            return
        if key in self.held:             # 윈도우 자동반복 무시
            return
        self.held.add(key)

        # 키 변경 대기 중
        if self.waiting_for:
            if key == "escape":
                self.waiting_for = None
                self.status.config(text="취소했습니다.")
                return
            if key in ("shift_l", "shift_r") and self.waiting_for != "홀드":
                self.status.config(text="Shift 키는 홀드 전용으로 예약되어 있어요.")
                return
            if key == "f11":
                self.status.config(text="F11 키는 전체화면 전용으로 예약되어 있어요.")
                return
            if key in self.keys.values():
                self.status.config(text="이미 사용 중인 키입니다.")
                return
            self.keys[self.waiting_for] = key
            self.waiting_for = None
            self.update_key_buttons()
            self.save_settings()
            self.status.config(text="키 설정 완료")
            return

        if key == "f11":
            self.toggle_fullscreen()
            return
        focused = None
        try:
            focused = self.root.focus_get()
        except Exception:
            focused = None
        in_entry = isinstance(focused, tk.Entry)
        bound_keys = set(self.keys.values())
        if not in_entry and key == "m" and not (self.screen == "game" and key in bound_keys):
            self.toggle_mute()
            return
        if (not in_entry and key == "r" and self.screen == "game" and self.mode != "multi"
                and not self.settings.winfo_ismapped() and key not in bound_keys):
            self.restart()
            self.start_game()
            return
        if not in_entry and key == "f1" and PATCH_NOTES:
            self.pages.open_patch_modal()
            return
        if not in_entry and key == "f2":
            self.pages.open_guide_modal()
            return
        if key == "escape":
            if in_entry:
                try:
                    self.root.focus_set()
                except Exception:
                    pass
                return
            if getattr(self.pages, "_guide_modal", None) is not None:
                self.pages.open_guide_modal()
                return
            if getattr(self.pages, "_patch_modal", None) is not None:
                self.pages.open_patch_modal()
                return
            if self.window.fullscreen:
                self.toggle_fullscreen()
            elif self.screen == "waiting":
                self.leave_waiting()
            elif self.screen == "puyo_versus":
                self.go_menu()
            elif self.screen == "puyo_results":
                self.exit_results_to_menu()
            elif self.screen == "results" and self.mode == "multi":
                self.exit_results_to_menu()
            elif self.screen == "game" and self.multi.spec_stage_active():
                self.multi.spec_key("escape")
            elif self.screen not in ("game", "menu"):
                self.show_menu()
            return

        if self.screen != "game":
            if self.page_key:
                self.page_key(key)
            return

        if in_entry or self.settings.winfo_ismapped() or self.counting:
            return

        if self.spec_active() and self.spec_key(key):      # 관전 화면 조작 (G / ← → / V)
            return

        if key == "tab" and self.mode == "multi" and "tab" not in self.keys.values():
            self.cycle_target()                        # 공격 대상 바꾸기
            return
        if key == "v" and self.mode == "multi" and "v" not in self.keys.values():
            self.cycle_spec()                          # 상대 화면 바꾸기
            return

        action = self.action_of(key)
        if action is None:
            return
        if action == "일시정지":
            self.pause()
            return
        if not self.can_act():
            return

        if self.apply_action(action):
            self.core.stats["actions"] += 1      # APM: 키를 '누른' 횟수 (꾹 누름 반복은 제외)
        if action in REPEAT:
            self.start_repeat(key, action, REPEAT[action][0])

    def on_release(self, event):
        key = event.keysym.lower()
        if key in self.release_jobs:
            return
        # 바로 처리하지 않고 잠깐 기다려 자동반복 여부 확인
        self.release_jobs[key] = self.root.after(
            15, lambda: self.finish_release(key))

    def finish_release(self, key):
        self.release_jobs.pop(key, None)
        self.held.discard(key)
        if self.repeat_key == key:
            self.stop_repeat()
            # 다른 이동키가 아직 눌려 있으면 그쪽으로 이어서 반복
            for hk in list(self.held):
                act = self.action_of(hk)
                if act in REPEAT and self.can_act():
                    self.start_repeat(hk, act, REPEAT[act][1])
                    break

    def on_focus_out(self, event):
        if event.widget is not self.root:
            return
        for job in self.release_jobs.values():
            self.root.after_cancel(job)
        self.release_jobs.clear()
        self.held.clear()
        self.stop_repeat()

    # ======================================================
    # 화면 그리기
    # ======================================================
    def update_labels(self):
        self.score_label.config(text=f"SCORE\n{self.score:,}")
        if self.mode == "sprint":
            best = self.sprint.best_ms()
            self.high_label.config(text=f"BEST {fmt_time(best)}" if best else "BEST --")
            self.info_label.config(
                text=f"LINES {min(self.lines, SPRINT_LINES)} / {SPRINT_LINES}")
        elif self.mode == "multi":
            self.high_label.config(text=f"ALIVE {self.multi.alive_now}/{len(self.multi.match_ids)}")
            self.info_label.config(text=f"LINES {self.lines}  |  ATK {self.core.stats['attack']}")
            if self.multi.spectator:
                self.score_label.config(text="SCORE\n-")
                self.info_label.config(text="👁 관전 중")
        else:
            self.high_label.config(
                text=f"BEST {max(self.best_score(), self.score):,}")
            level = self.current_level() if self.level_mode else "-"
            self.info_label.config(text=f"LEVEL {level}  |  LINES {self.lines}")

    def draw_gameover(self):
        th = self.th
        c = self.cell
        w, h = WIDTH * c, HEIGHT * c
        self.canvas.create_rectangle(
            c * 0.8, h * 0.22, w - c * 0.8, h * 0.78,
            fill=th["C_BG"], outline=th["C_PINK"], width=2, tags="overlay")
        if self.mode == "multi":
            won = bool(self.multi.match_result and self.multi.match_result.get("winner") == self.net.nickname)
            self.canvas.create_text(
                w / 2, h * 0.34, text="VICTORY!" if won else "ELIMINATED",
                fill=th["C_CYAN"] if won else th["C_PINK"],
                font=("Arial", int(c * 0.65), "bold"), tags="overlay")
            if self.multi.match_result:
                rank = self.multi.match_result["ranking"]
                me = self.net.nickname
                pos = rank.index(me) + 1 if me in rank else "-"
                msg = f"{pos}위 / {len(rank)}명"
            else:
                msg = "결과 대기 중..."
            self.canvas.create_text(
                w / 2, h * 0.47, text=msg, fill=th["C_TEXT"],
                font=("Arial", int(c * 0.6), "bold"), tags="overlay")
            self.canvas.create_text(
                w / 2, h * 0.58, text=f"LINES {self.lines}   ATK {self.core.stats['attack']}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.42)), tags="overlay")
            return
        if self.mode == "sprint":
            done = self.core.finished
            self.canvas.create_text(
                w / 2, h * 0.32, text="SPRINT CLEAR!" if done else "FAILED",
                fill=th["C_CYAN"] if done else th["C_PINK"],
                font=("Arial", int(c * 0.65), "bold"), tags="overlay")
            t = self.last_summary["time_ms"] if self.last_summary else self.clock.ms()
            self.canvas.create_text(
                w / 2, h * 0.43, text=fmt_time(t) if done else f"{min(self.lines, SPRINT_LINES)} / {SPRINT_LINES}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.8), "bold"), tags="overlay")
            self.canvas.create_text(
                w / 2, h * 0.55, text=f"LINES {self.lines}   SCORE {self.score:,}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.42)), tags="overlay")
            best = self.sprint.best_ms()
            self.canvas.create_text(
                w / 2, h * 0.64, text=f"BEST {fmt_time(best)}" if best else "BEST --",
                fill=th["C_PINK"], font=("Arial", int(c * 0.42), "bold"), tags="overlay")
            return
        if self.mode == "cheese":
            done = self.core.finished
            self.canvas.create_text(
                w / 2, h * 0.32, text="CHEESE CLEAR!" if done else "CHEESE FAILED",
                fill=th["C_CYAN"] if done else th["C_PINK"],
                font=("Arial", int(c * 0.65), "bold"), tags="overlay")
            t = self.last_summary["time_ms"] if self.last_summary else self.clock.ms()
            self.canvas.create_text(
                w / 2, h * 0.43, text=fmt_time(t) if done else f"🧀 {self.core.cheese_cleared} / {CHEESE_LINES}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.78), "bold"), tags="overlay")
            self.canvas.create_text(
                w / 2, h * 0.55, text=f"LINES {self.lines}   SCORE {self.score:,}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.42)), tags="overlay")
            best = self.stats.totals("cheese").get("best_time_ms")
            self.canvas.create_text(
                w / 2, h * 0.64, text=f"BEST {fmt_time(best)}" if best else "BEST --",
                fill=th["C_PINK"], font=("Arial", int(c * 0.42), "bold"), tags="overlay")
            return
        if self.mode == "ultra":
            done = self.core.finished
            self.canvas.create_text(
                w / 2, h * 0.32, text="ULTRA FINISH!" if done else "ULTRA OVER",
                fill=th["C_CYAN"] if done else th["C_PINK"],
                font=("Arial", int(c * 0.65), "bold"), tags="overlay")
            self.canvas.create_text(
                w / 2, h * 0.43, text=f"{self.score:,}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.8), "bold"), tags="overlay")
            self.canvas.create_text(
                w / 2, h * 0.55, text=f"LINES {self.lines}",
                fill=th["C_TEXT"], font=("Arial", int(c * 0.42)), tags="overlay")
            best = self.stats.totals("ultra").get("best_score", 0)
            self.canvas.create_text(
                w / 2, h * 0.64, text=f"BEST {best:,}" if best else "BEST --",
                fill=th["C_PINK"], font=("Arial", int(c * 0.42), "bold"), tags="overlay")
            return
        self.canvas.create_text(
            w / 2, h * 0.30, text="GAME OVER", fill=th["C_PINK"],
            font=("Arial", int(c * 0.7), "bold"), tags="overlay")
        self.canvas.create_text(
            w / 2, h * 0.38, text="TOP 5", fill=th["C_CYAN"],
            font=("Arial", int(c * 0.45), "bold"), tags="overlay")
        for i, e in enumerate(self.scores):
            hit = (i == self.last_rank)
            self.canvas.create_text(
                w / 2, h * (0.44 + 0.065 * i),
                text=f"{i + 1}.  {e['score']:,}",
                fill=th["C_PINK"] if hit else th["C_TEXT"],
                font=("Arial", int(c * 0.45), "bold" if hit else "normal"),
                tags="overlay")

    def draw(self):
        if self.screen != "game" or self.core is None:
            return
        if self.mode == "multi":
            self.refresh_spec_panel()
            if self.spec_active():
                self.draw_spectate()
                return
        c = self.cell
        cv = self.canvas
        cv.delete("all")
        anim = (self.clearing, self.anim_step) if self.animating else None
        draw_board(cv, self.core, c, self.th, self.window.bg_photo, anim)
        self.update_labels()
        if self.mode == "multi" and self.core.incoming > 0:       # 받을 방해줄 게이지
            n = min(self.core.incoming, HEIGHT)
            cv.create_rectangle(WIDTH * c - 8, (HEIGHT - n) * c, WIDTH * c - 2, HEIGHT * c,
                                fill="#FF3B3B", outline="#FFB0B0", tags="gauge")
            cv.create_text(WIDTH * c - 14, (HEIGHT - n) * c - 8, text=str(self.core.incoming),
                           fill="#FF8080", anchor="e", font=("Arial", int(c * 0.45), "bold"),
                           tags="gauge")

        # 상태 오버레이
        text = None
        if self.game_over:
            self.draw_gameover()
        elif self.counting:
            if getattr(self, "count_text", ""):
                cv.create_text(WIDTH * c // 2, HEIGHT * c // 2, text=self.count_text,
                               fill=self.th["C_CYAN"], font=("Arial", int(c * 1.5), "bold"),
                               tags="overlay")
        elif self.paused:
            text = "PAUSED"
        elif not self.started:
            text = "READY"
        if text:
            cv.create_text(WIDTH * c // 2, HEIGHT * c // 2, text=text,
                           fill=self.th["C_CYAN"], font=("Arial", int(c * 0.77), "bold"),
                           tags="overlay")
        if self.fx.active():                 # 연출은 가장 위에 (조작과 무관하게 표시만)
            self.fx.draw(cv, c, self.th)

    # ======================================================
    # 페이지 공통 도우미
    # ======================================================
    # ---- MenuPages 위임 메서드 ----
    def lbl(self, parent, text, size=10, bold=False, fg=None, bg=None, **kw):
        return self.menu.lbl(parent, text, size, bold, fg, bg, **kw)
    def page_header(self, page, title, back=None, back_text='← 메뉴'):
        return self.menu.page_header(page, title, back, back_text)
    def kv_rows(self, parent, rows, size=10):
        return self.menu.kv_rows(parent, rows, size)
    def section(self, parent, text):
        return self.menu.section(parent, text)
    def build_menu(self, page):
        return self.menu.build_menu(page)
    def build_stats(self, page, tab='classic'):
        return self.menu.build_stats(page, tab)
    def fill_mode_stats(self, inner, mode):
        return self.menu.fill_mode_stats(inner, mode)
    def piece_bars(self, parent, counts):
        return self.menu.piece_bars(parent, counts)
    def fill_records(self, inner):
        return self.menu.fill_records(inner)
    def fill_recent(self, inner):
        return self.menu.fill_recent(inner)
    def build_results(self, page, s):
        return self.menu.build_results(page, s)
    @staticmethod
    def replay_title(meta):
        return MenuPages.replay_title(meta)
    def build_replays(self, page):
        return self.menu.build_replays(page)
    def build_calib(self, page):
        return self.menu.build_calib(page)
    def build_puyo(self, page):
        return self.menu.build_puyo(page)
    def build_replay_view(self, page, name):
        return self.menu.build_replay_view(page, name)
    def build_achievements(self, page):
        return self.menu.build_achievements(page)
    def draw_theme_preview(self, cv, th, cell=22):
        return self.menu.draw_theme_preview(cv, th, cell)
    def build_themes(self, page, sel=None):
        return self.menu.build_themes(page, sel)
    def build_custom_editor(self, parent, pth):
        return self.menu.build_custom_editor(parent, pth)
    def pick_custom_color(self, i):
        return self.menu.pick_custom_color(i)
    def reset_custom_colors(self):
        return self.menu.reset_custom_colors()
    def apply_theme(self, name):
        return self.menu.apply_theme(name)
    def toggle_row(self, parent, label, get, set_cb, enabled=True):
        return self.menu.toggle_row(parent, label, get, set_cb, enabled)
    def slider_row(self, parent, label, value, on_release, enabled=True, lo=0, hi=100):
        return self.menu.slider_row(parent, label, value, on_release, enabled, lo, hi)
    def build_settings(self, page):
        return self.menu.build_settings(page)





    # ======================================================
    # 메인 메뉴
    # ======================================================

    # ======================================================
    # 기록 및 통계
    # ======================================================





    # ======================================================
    # 결과(상세 통계) 화면
    # ======================================================

    def exit_results_to_menu(self):
        if self.mode == "multi" and (self.net.connected or self.multi.net_in_match):
            self.leave_match()
        self.show_menu()

    def play_again(self):
        if self.mode == "multi":             # 대전은 대기실(또는 AI 재대전)로
            if self.net.connected:
                self.open_page("waiting", self.build_waiting)
            elif self.ai_vs.last_match:
                self.ai_vs.start_ai_match()
            else:
                self.open_lobby()
            return
        self.goto_game()
        self.restart()

    # ======================================================
    # 리플레이 목록 / 재생 화면
    # ======================================================




    # ======================================================
    # 업적
    # ======================================================

    # ======================================================
    # 스킨 및 테마 (미리보기 / 적용 / 커스텀)
    # ======================================================







    # ======================================================
    # 설정 (소리 / 연출 / 게임)
    # ======================================================



    # ======================================================
    # 멀티플레이 (로컬 네트워크 대전)
    # ======================================================
    # ---- MultiplayerController 위임 메서드 ----
    def in_match(self):
        return self.multi.in_match()
    def spec_active(self):
        return self.multi.spec_active()
    def start_net_poll(self):
        return self.multi.start_net_poll()
    def net_tick(self):
        return self.multi.net_tick()
    def on_net_event(self, ev):
        return self.multi.on_net_event(ev)
    def on_net_lost(self, kind):
        return self.multi.on_net_lost(kind)
    def open_lobby(self, notice=''):
        return self.multi.open_lobby(notice)
    def set_net_status(self, text):
        return self.multi.set_net_status(text)
    def make_entry(self, parent, text, width=18):
        return self.multi.make_entry(parent, text, width)
    def build_lobby(self, page):
        return self.multi.build_lobby(page)
    def read_nickname(self):
        return self.multi.read_nickname()
    def save_nickname(self):
        return self.multi.save_nickname()
    def refresh_rooms(self):
        return self.multi.refresh_rooms()
    def fill_rooms(self, rooms):
        return self.multi.fill_rooms(rooms)
    def make_room(self):
        return self.multi.make_room()
    def make_online_room(self):
        return self.multi.make_online_room()
    def join_online(self, spectator=False):
        return self.multi.join_online(spectator)
    def join_online_code(self, code, spectator=False):
        return self.multi.join_online_code(code, spectator)
    def join_selected(self, spectator=False):
        return self.multi.join_selected(spectator)
    def join_by_ip(self, spectator=False):
        return self.multi.join_by_ip(spectator)
    def connect_to(self, ip, spectator=False):
        return self.multi.connect_to(ip, spectator)
    def join_again(self, last, spectator):
        return self.multi.join_again(last, spectator)
    def build_waiting(self, page):
        return self.multi.build_waiting(page)
    def refresh_waiting(self):
        return self.multi.refresh_waiting()
    def toggle_ready(self):
        return self.multi.toggle_ready()
    def toggle_role(self):
        return self.multi.toggle_role()
    def build_rules_panel(self, parent, refs):
        return self.multi.build_rules_panel(parent, refs)
    def fill_rule_entries(self):
        return self.multi.fill_rule_entries()
    def apply_rule_preset(self, name):
        return self.multi.apply_rule_preset(name)
    def push_rules_info(self):
        return self.multi.push_rules_info()
    def toggle_limit(self, key):
        return self.multi.toggle_limit(key)
    def sync_limit_vars(self):
        return self.multi.sync_limit_vars()
    def update_transfer_button(self):
        return self.multi.update_transfer_button()
    def transfer_host(self):
        return self.multi.transfer_host()
    def on_player_select(self, event=None):
        return self.multi.on_player_select(event)
    def build_limits_panel(self, parent, refs):
        return self.multi.build_limits_panel(parent, refs)
    def apply_custom_preset(self):
        return self.multi.apply_custom_preset()
    def save_custom_preset(self):
        return self.multi.save_custom_preset()
    def apply_rules_entries(self):
        return self.multi.apply_rules_entries()
    def host_start(self):
        return self.multi.host_start()
    def leave_waiting(self):
        return self.multi.leave_waiting()
    def begin_multiplayer(self, seed, ids, rules=None, limits=None):
        return self.multi.begin_multiplayer(seed, ids, rules, limits)
    def alive_others(self):
        return self.multi.alive_others()
    def resolve_target(self):
        return self.multi.resolve_target()
    def cycle_target(self):
        return self.multi.cycle_target()
    def update_target_button(self):
        return self.multi.update_target_button()
    def after_lock_multi(self, o):
        return self.multi.after_lock_multi(o)
    def spec_cell(self):
        return self.multi.spec_cell()
    @staticmethod
    def parse_board(ev):
        return MultiplayerController.parse_board(ev)
    def spec_pick_best(self):
        return self.multi.spec_pick_best()
    def spec_ensure(self):
        return self.multi.spec_ensure()
    def set_spec(self, nick):
        return self.multi.set_spec(nick)
    def cycle_spec(self, step=1):
        return self.multi.cycle_spec(step)
    def update_spec_button(self):
        return self.multi.update_spec_button()
    def draw_spec(self):
        return self.multi.draw_spec()
    def board_snapshot(self):
        return self.multi.board_snapshot()
    def send_board_now(self):
        return self.multi.send_board_now()
    def board_loop(self):
        return self.multi.board_loop()
    def begin_spectating(self, ids, dead):
        return self.multi.begin_spectating(ids, dead)
    def back_to_waiting(self):
        return self.multi.back_to_waiting()
    def grid_order(self):
        return self.multi.grid_order()
    def grid_pages(self):
        return self.multi.grid_pages()
    def grid_page_ids(self):
        return self.multi.grid_page_ids()
    def update_watch(self):
        return self.multi.update_watch()
    def toggle_spec_view(self):
        return self.multi.toggle_spec_view()
    def spec_step(self, step):
        return self.multi.spec_step(step)
    def spec_key(self, key):
        return self.multi.spec_key(key)
    def on_canvas_click(self, event):
        return self.multi.on_canvas_click(event)
    def request_spec_draw(self):
        return self.multi.request_spec_draw()
    def _spec_draw_now(self):
        return self.multi._spec_draw_now()
    def refresh_rank(self):
        return self.multi.refresh_rank()
    def refresh_spec_panel(self):
        return self.multi.refresh_spec_panel()
    def paint_snapshot(self, cv, d, ox, oy, c, th, fast=False, dim=False):
        return self.multi.paint_snapshot(cv, d, ox, oy, c, th, fast, dim)
    def draw_spectate(self):
        return self.multi.draw_spectate()
    def draw_single(self, top):
        return self.multi.draw_single(top)
    def draw_grid(self, top):
        return self.multi.draw_grid(top)
    def finish_multi_win(self, ranking):
        return self.multi.finish_multi_win(ranking)
    def handle_match_result(self, ev):
        return self.multi.handle_match_result(ev)
    def leave_match(self):
        return self.multi.leave_match()



    def new_game_button(self):
        if self.in_match():
            self.status.config(text="대전 중에는 새 게임을 할 수 없어요.")
            return
        if self.mode == "multi":                 # 끝난 대전 → 일반 모드로 돌아감
            self.leave_match()
            self.mode = "classic"
            self.update_mode_widgets()
        self.restart()

    # ---------------- 이벤트 처리 (네트워크 스레드 → 화면) ----------------




    # ---------------- 로비 / 대기실 화면 ----------------




































    # ---------------- 대전 진행 ----------------






    # ---------------- 상대 화면 보기 ----------------











    # ---------------- 관전 (v5.4) ----------------






















# ==========================================================
# 14. 리플레이 재생 화면 (실제 게임과 완전히 분리된 GameCore 로 재생)
# ==========================================================
class ReplayView:
    SPEEDS = (0.5, 1.0, 2.0, 4.0)

    def __init__(self, app, page, name, data):
        self.app = app
        self.name = name
        self.data = data
        self.player = ReplayPlayer(data)
        self.speed = 1.0
        self.playing = True
        self.finished = False
        self.pos = 0.0
        self.alive = True
        self.job = None
        self.last = time.perf_counter()
        self._texts = {}
        self.fx = EffectsManager()
        self.fx.particles_on = app.fx_particles
        self.fx.combo_on = app.fx_combo
        self.fx.perfect_on = app.fx_perfect

        th = app.th
        self.th = th
        body = app.page_header(page, "리플레이", back=lambda: app.open_page(
            "replays", app.build_replays), back_text="← 목록")

        # ---- 아래: 진행 바 + 조작 버튼 (먼저 pack 해야 위쪽 영역이 남은 공간을 채움)
        bottom = tk.Frame(body, bg=th["C_PANEL"])
        bottom.pack(side="bottom", fill="x", pady=(6, 0))
        self.prog = tk.Canvas(bottom, height=int(22 * app.scale), bg=th["C_BG"],
                              highlightthickness=1, highlightbackground=th["C_CYAN"],
                              cursor="hand2")
        self.prog.pack(fill="x", pady=(0, 6))
        self.prog.bind("<Button-1>", self.on_prog)
        self.prog.bind("<B1-Motion>", self.on_prog)

        btns = tk.Frame(bottom, bg=th["C_PANEL"])
        btns.pack(fill="x")
        f = app.F(9, True)
        self.btn_play = app.make_button(btns, "⏸ 일시정지", self.toggle_play, width=11, font=f)
        self.btn_play.pack(side="left", padx=2)
        app.make_button(btns, "⟲ 처음부터", self.restart, width=10, font=f).pack(side="left", padx=2)
        self.speed_btns = {}
        for sp in self.SPEEDS:
            b = app.make_button(btns, f"{sp:g}x", lambda v=sp: self.set_speed(v), width=4, font=f)
            b.pack(side="left", padx=1)
            self.speed_btns[sp] = b
        app.make_button(btns, "☰ 메뉴", app.show_menu, width=7, font=f).pack(side="right", padx=2)

        # ---- 위: 보드 + 정보
        main = tk.Frame(body, bg=th["C_PANEL"])
        main.pack(fill="both", expand=True)
        self.cell = max(16, int(24 * app.scale))
        c = self.cell
        self.cv = tk.Canvas(main, width=WIDTH * c, height=HEIGHT * c, bg=th["C_BG"],
                            highlightthickness=2, highlightbackground=th["C_CYAN"])
        self.cv.pack(side="left")
        side = tk.Frame(main, bg=th["C_PANEL"])
        side.pack(side="left", fill="y", padx=12)
        self.title_lbl = app.lbl(side, Tetris.replay_title(data), 9, wraplength=int(190 * app.scale),
                                 justify="left")
        self.title_lbl.pack(anchor="w", pady=(0, 6))
        self.score_lbl = app.lbl(side, "SCORE 0", 13, True, anchor="w")
        self.score_lbl.pack(anchor="w")
        self.lines_lbl = app.lbl(side, "LINES 0", 10, True, fg=th["C_PINK"], anchor="w")
        self.lines_lbl.pack(anchor="w")
        self.time_lbl = app.lbl(side, "", 10, True, fg=th["C_CYAN"], anchor="w")
        self.time_lbl.pack(anchor="w", pady=(0, 8))

        self.mbs = max(12, int(c * 0.6))
        mini = tk.Frame(side, bg=th["C_PANEL"])
        mini.pack(anchor="w")
        nf = tk.Frame(mini, bg=th["C_PANEL"])
        nf.pack(side="left", padx=3, anchor="n")
        app.lbl(nf, "NEXT", 9, True, fg=th["C_CYAN"]).pack()
        self.next_cv = tk.Canvas(nf, width=5 * self.mbs, height=9 * self.mbs, bg=th["C_BG"],
                                 highlightthickness=1, highlightbackground=th["C_CYAN"])
        self.next_cv.pack()
        hf = tk.Frame(mini, bg=th["C_PANEL"])
        hf.pack(side="left", padx=3, anchor="n")
        app.lbl(hf, "HOLD", 9, True, fg=th["C_PINK"]).pack()
        self.hold_cv = tk.Canvas(hf, width=5 * self.mbs, height=4 * self.mbs, bg=th["C_BG"],
                                 highlightthickness=1, highlightbackground=th["C_PINK"])
        self.hold_cv.pack()
        self.msg_lbl = app.lbl(side, "스페이스: 재생/일시정지 · R: 처음부터\n←/→: 5초 이동 · 1~4: 속도", 8,
                               fg=mix(th["C_TEXT"], th["C_PANEL"], 0.4), justify="left")
        self.msg_lbl.pack(anchor="w", pady=(10, 0))
        if data.get("truncated"):
            app.lbl(side, "⚠ 긴 게임이라 이벤트 상한까지\n앞부분만 기록되었어요.", 8,
                    fg=th["C_PINK"], justify="left").pack(anchor="w", pady=(6, 0))

        self.paint_speed()
        self.draw()
        self.schedule()

    # ---------------- 조작 ----------------
    def close(self):
        self.alive = False
        if self.job is not None:
            try:
                self.app.root.after_cancel(self.job)
            except Exception:
                pass
            self.job = None

    def on_key(self, key):
        if key == "space":
            self.toggle_play()
        elif key == "r":
            self.restart()
        elif key in ("left", "right"):
            self.seek_ms(self.pos + (5000 if key == "right" else -5000))
        elif key in ("1", "2", "3", "4"):
            self.set_speed(self.SPEEDS[int(key) - 1])

    def toggle_play(self):
        if self.finished:
            self.restart()
            return
        self.playing = not self.playing
        self.last = time.perf_counter()
        self.btn_play.config(text="⏸ 일시정지" if self.playing else "▶ 재생")
        self.draw()

    def restart(self):
        self.player.reset()
        self.pos = 0.0
        self.fx.clear()
        self.finished = False
        self.playing = True
        self.last = time.perf_counter()
        self.btn_play.config(text="⏸ 일시정지")
        self.draw()

    def set_speed(self, v):
        self.speed = v
        self.paint_speed()

    def paint_speed(self):
        th = self.th
        for sp, b in self.speed_btns.items():
            on = sp == self.speed
            b.config(bg=th["C_CYAN"] if on else th["C_BTN"], fg=th["C_BG"] if on else th["C_CYAN"])

    def seek_ms(self, ms):
        p = self.player
        self.pos = max(0.0, min(float(p.duration), float(ms)))
        p.seek(int(self.pos))
        self.fx.clear()
        self.finished = (not self.playing) and p.ended and self.pos >= p.duration
        if self.finished:
            self.btn_play.config(text="▶ 다시 재생")
        else:
            self.btn_play.config(text="⏸ 일시정지" if self.playing else "▶ 재생")
        self.draw()

    def on_prog(self, e):
        w = max(1, self.prog.winfo_width())
        self.seek_ms(e.x / w * self.player.duration)

    # ---------------- 재생 루프 ----------------
    def schedule(self):
        if self.alive:
            self.job = self.app.root.after(33, self.step)

    def step(self):
        self.job = None
        if not self.alive:
            return
        now = time.perf_counter()
        dt = now - self.last
        self.last = now
        p = self.player
        need_draw = False
        if self.playing:
            self.pos = min(self.pos + dt * 1000 * self.speed, float(p.duration))
            for o in p.advance_to(int(self.pos)):
                self.on_outcome(o)
            if self.pos >= p.duration and p.ended:
                self.playing = False
                self.finished = True
                self.btn_play.config(text="▶ 다시 재생")
            need_draw = True
        if self.fx.active():
            self.fx.tick(dt)
            need_draw = True
        if need_draw:
            self.draw()
        self.schedule()

    def on_outcome(self, o):
        if not o:
            return
        self.fx.on_outcome(o, self.cell, self.th)
        name, combo = Tetris.outcome_sound(o)
        self.app.play(name, combo)

    def set_text(self, widget, key, text):
        if self._texts.get(key) != text:
            self._texts[key] = text
            widget.config(text=text)

    def draw(self):
        th = self.th
        p = self.player
        core = p.core
        c = self.cell
        cv = self.cv
        cv.delete("all")
        draw_board(cv, core, c, th, None, p.anim())
        if self.finished or core.game_over or core.finished:
            if self.finished:
                msg = "REPLAY END"
                if core.finished:
                    msg = "SPRINT CLEAR!"
                elif core.game_over:
                    msg = "GAME OVER"
                cv.create_text(WIDTH * c // 2, HEIGHT * c // 2, text=msg, fill=th["C_CYAN"],
                               font=("Arial", int(c * 0.7), "bold"))
        if self.fx.active():
            self.fx.draw(cv, c, th)

        self.next_cv.delete("all")
        slot = 3 * self.mbs
        for i, index in enumerate(core.queue[:NEXT_COUNT]):
            draw_mini_piece(self.next_cv, index, 5 * self.mbs, slot, i * slot, self.mbs, th)
        self.hold_cv.delete("all")
        if core.hold_index is not None:
            draw_mini_piece(self.hold_cv, core.hold_index, 5 * self.mbs, 4 * self.mbs, 0,
                            self.mbs, th, dim=core.hold_used)

        self.set_text(self.score_lbl, "s", f"SCORE {core.score:,}")
        target = core.sprint_target
        self.set_text(self.lines_lbl, "l", f"LINES {core.lines}" +
                      (f" / {target}" if target else ""))
        self.set_text(self.time_lbl, "t", f"{fmt_time(int(self.pos))} / {fmt_time(p.duration)}")

        # 진행 바
        pc = self.prog
        pc.delete("all")
        w = max(1, pc.winfo_width())
        h = max(1, pc.winfo_height())
        frac = (self.pos / p.duration) if p.duration else 0.0
        pc.create_rectangle(0, 0, w * frac, h, fill=th["C_CYAN"], outline="")
        pc.create_rectangle(w * frac - 3, 0, w * frac + 3, h, fill=th["C_PINK"], outline="")



# ==========================================================
# 14-2. 감도 찾기 (목표 칸으로 블록을 움직이는 테스트 → DAS/ARR 추천)
# ==========================================================
class CalibView:
    TARGETS = 12

    def __init__(self, app, page):
        self.app = app
        self.th = app.th
        self.alive = True
        self.job = None
        self.rep_job = None
        self.phase = "idle"                  # idle / run / done
        self.cur = {"das": app.sens["das"], "arr": app.sens["arr"]}
        self.rec = None
        self._texts = {}
        self._dirty = True
        th = app.th
        body = app.page_header(page, "감도 찾기", back=lambda: app.open_page(
            "settings", app.build_settings), back_text="← 설정")

        bottom = tk.Frame(body, bg=th["C_PANEL"])
        bottom.pack(side="bottom", fill="x", pady=(6, 0))
        f = app.F(9, True)
        self.btn_start = app.make_button(bottom, "▶ 테스트 시작", self.start, width=13, font=f)
        self.btn_start.pack(side="left", padx=2)
        self.btn_rec = app.make_button(bottom, "추천값으로 재테스트", self.retest_rec, width=17, font=f)
        self.btn_rec.pack(side="left", padx=2)
        self.btn_save = app.make_button(bottom, "💾 이 값 저장", self.save, width=11, font=f)
        self.btn_save.pack(side="left", padx=2)

        app.lbl(body, "목표 칸(분홍 테두리)에 블록을 정확히 멈춰 보세요. 좌우 이동키(또는 방향키)를 "
                "길게 누르거나 톡톡 눌러 이동해요.\n목표에 맞춰 멈추고 키를 떼면 다음 목표가 나와요. "
                f"총 {self.TARGETS}번.", 9, wraplength=int(560 * app.scale), justify="left",
                anchor="w").pack(fill="x")
        self.cell = max(24, int(34 * app.scale))
        c = self.cell
        self.cv = tk.Canvas(body, width=WIDTH * c, height=3 * c, bg=th["C_BG"],
                            highlightthickness=2, highlightbackground=th["C_CYAN"])
        self.cv.pack(pady=10)
        self.info = app.lbl(body, "", 11, True, fg=th["C_CYAN"], anchor="w")
        self.info.pack(fill="x")
        self.result = app.lbl(body, "", 10, wraplength=int(560 * app.scale), justify="left", anchor="w")
        self.result.pack(fill="x", pady=4)
        self.reset_run()
        self.paint_buttons()
        self.draw()
        self.schedule()

    # ---------------- 상태 ----------------
    def close(self):
        self.alive = False
        self.stop_rep()
        if self.job is not None:
            try:
                self.app.root.after_cancel(self.job)
            except Exception:
                pass
            self.job = None

    def reset_run(self):
        self.x = WIDTH // 2
        self.target = None
        self.n_done = 0
        self.times = []
        self.depths = []
        self.dir0 = 1
        self.depth = 0
        self.t0 = 0.0

    def paint_buttons(self):
        self.btn_rec.config(state="normal" if self.rec else "disabled")
        self.btn_save.config(state="normal" if self.phase != "run" else "disabled")
        self.btn_start.config(text="▶ 다시 테스트" if self.phase == "done" else "▶ 테스트 시작")

    def move_keys(self):
        k = self.app.keys
        return {k["왼쪽 이동"]: -1, k["오른쪽 이동"]: 1, "left": -1, "right": 1}

    # ---------------- 테스트 진행 ----------------
    def start(self):
        self.stop_rep()
        self.reset_run()
        self.rec = None
        self.phase = "run"
        self.result.config(text="")
        self.next_target()
        self.paint_buttons()
        self._dirty = True

    def retest_rec(self):
        if self.rec:
            self.cur = dict(self.rec)
            self.start()

    def save(self):
        self.app.set_sens("das", self.cur["das"])
        self.app.set_sens("arr", self.cur["arr"])
        self.result.config(text=f"저장했어요!  DAS {self.cur['das']}ms / ARR {self.cur['arr']}ms\n"
                                "(설정 화면의 슬라이더에서 더 세밀하게 바꿀 수 있어요)")

    def next_target(self):
        while True:
            t = random.randrange(WIDTH)
            if abs(t - self.x) >= 3:
                break
        self.target = t
        self.dir0 = 1 if t > self.x else -1
        self.depth = 0
        self.t0 = time.perf_counter()
        self._dirty = True

    def move(self, d):
        nx = self.x + d
        if 0 <= nx < WIDTH:
            self.x = nx
            past = -(self.target - self.x) * self.dir0       # 목표를 지나친 칸 수
            self.depth = max(self.depth, past)
            self._dirty = True

    def stop_rep(self):
        if self.rep_job is not None:
            try:
                self.app.root.after_cancel(self.rep_job)
            except Exception:
                pass
        self.rep_job = None

    def on_key(self, key):
        if key == "space" and self.phase != "run":
            self.start()
            return
        if self.phase != "run":
            return
        d = self.move_keys().get(key)
        if not d:
            return
        self.move(d)
        self.stop_rep()
        self.rep_job = self.app.root.after(self.cur["das"], lambda: self.repeat(key, d))

    def repeat(self, key, d):
        self.rep_job = None
        if not self.alive or self.phase != "run" or key not in self.app.held:
            return
        self.move(d)
        self.rep_job = self.app.root.after(self.cur["arr"], lambda: self.repeat(key, d))

    def finish(self):
        self.phase = "done"
        self.stop_rep()
        n = len(self.times)
        avg_t = sum(self.times) / n
        avg_o = sum(self.depths) / n
        das, arr = self.cur["das"], self.cur["arr"]
        lo_d, hi_d = SENS_RANGE["das"]
        lo_a, hi_a = SENS_RANGE["arr"]
        if avg_o >= 1.0:
            verdict = "너무 민감해서 목표를 자꾸 지나쳐요 → 조금 느리게 추천"
            rd, ra = das + 25, arr + 10
        elif avg_o <= 0.3:
            verdict = "정확하게 잘 멈춰요 → 조금 더 빠르게 추천"
            rd, ra = das - 20, arr - 8
        else:
            verdict = "지금 감도가 잘 맞아요!"
            rd, ra = das, arr
        rd = max(lo_d, min(hi_d, rd))
        ra = max(lo_a, min(hi_a, ra))
        self.rec = {"das": rd, "arr": ra} if (rd, ra) != (das, arr) else None
        txt = (f"테스트 값: DAS {das}ms / ARR {arr}ms\n"
               f"평균 {avg_t / 1000:.2f}초/목표  ·  평균 지나침 {avg_o:.2f}칸\n"
               f"→ {verdict}\n")
        if self.rec:
            txt += f"추천: DAS {rd}ms / ARR {ra}ms  (재테스트로 확인해 보세요)"
        else:
            txt += "이 값을 저장하면 돼요."
        self.result.config(text=txt)
        self.paint_buttons()
        self.app.play("levelup")

    # ---------------- 루프 / 그리기 ----------------
    def schedule(self):
        if self.alive:
            self.job = self.app.root.after(33, self.step)

    def step(self):
        self.job = None
        if not self.alive:
            return
        if self.phase == "run" and self.x == self.target:
            held = any(k in self.app.held for k in self.move_keys())
            if not held:                                  # 키를 떼고 목표에 있으면 성공
                self.times.append((time.perf_counter() - self.t0) * 1000)
                self.depths.append(self.depth)
                self.n_done += 1
                self.app.play("rotate")
                if self.n_done >= self.TARGETS:
                    self.target = None
                    self.finish()
                    self._dirty = True
                else:
                    self.next_target()
        if self._dirty:
            self._dirty = False
            self.draw()
        self.schedule()

    def set_text(self, widget, key, text):
        if self._texts.get(key) != text:
            self._texts[key] = text
            widget.config(text=text)

    def draw(self):
        th, c, cv = self.th, self.cell, self.cv
        cv.delete("all")
        for i in range(1, WIDTH):
            cv.create_line(i * c, 0, i * c, 3 * c, fill=th["C_GRID"])
        if self.target is not None:
            tx = self.target * c
            cv.create_rectangle(tx + 2, c + 2, tx + c - 2, 2 * c - 2, outline=th["C_PINK"], width=3)
        if self.phase != "idle":
            draw_cell(cv, self.x * c + 1, c + 1, (self.x + 1) * c - 1, 2 * c - 1,
                      th["COLORS"][5], th)
        else:
            cv.create_text(WIDTH * c // 2, 1.5 * c, text="스페이스 또는 [테스트 시작]",
                           fill=th["C_CYAN"], font=self.app.F(11, True))
        if self.phase == "run":
            self.set_text(self.info, "i", f"{self.n_done} / {self.TARGETS}   "
                          f"(DAS {self.cur['das']} · ARR {self.cur['arr']})")
        elif self.phase == "idle":
            self.set_text(self.info, "i", f"현재 DAS {self.cur['das']} · ARR {self.cur['arr']}")

# ==========================================================
# 15. 실행
# ==========================================================
def main():
    root = tk.Tk()
    Tetris(root)
    root.mainloop()


if __name__ == "__main__":
    main()

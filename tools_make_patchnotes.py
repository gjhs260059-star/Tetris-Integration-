# -*- coding: utf-8 -*-
"""
patchnotes.py (PC·모바일 공통 원본) → patchnotes_v5.10.js (모바일용) 생성기

  python tools_make_patchnotes.py          # patchnotes_v5.10.js 다시 만들기
  python tools_make_patchnotes.py --check  # JS 가 patchnotes.py 와 같은지만 검사 (다르면 종료 코드 1)
"""
import ast
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "patchnotes.py")
OUT = os.path.join(HERE, "patchnotes_v5.10.js")

HEADER = ("/* 자동 생성 — patchnotes.py 수정 후 python tools_make_patchnotes.py\n"
          " * NEON TETRIS 패치 노트 데이터 (PC patchnotes.py 와 같은 내용). 직접 고치지 마세요.\n"
          " */\n")


def load_notes(path=SRC):
    """patchnotes.py 의 PATCH_NOTES 리터럴만 읽음 (코드는 실행하지 않음)"""
    with open(path, "r", encoding="utf-8") as f:
        tree = ast.parse(f.read(), path)
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
                isinstance(t, ast.Name) and t.id == "PATCH_NOTES" for t in node.targets):
            return ast.literal_eval(node.value)
    raise SystemExit("patchnotes.py 에 PATCH_NOTES 가 없어요")


def validate(notes):
    assert isinstance(notes, list) and notes, "PATCH_NOTES 는 비어 있지 않은 리스트여야 해요"
    def key(v):
        return tuple(int(p) for p in v.split("."))
    prev = None
    for n in notes:
        assert set(n) == {"version", "date", "title", "sections"}, f"키 확인: {n.get('version')}"
        assert isinstance(n["version"], str) and isinstance(n["date"], str) and isinstance(n["title"], str)
        if prev is not None:
            assert key(n["version"]) < key(prev), f"최신 버전이 앞에 와야 해요: {prev} → {n['version']}"
        prev = n["version"]
        for s in n["sections"]:
            assert set(s) == {"name", "items"} and isinstance(s["name"], str), n["version"]
            assert s["items"] and all(isinstance(i, str) and i for i in s["items"]), n["version"]


def render(notes):
    body = json.dumps(notes, ensure_ascii=False, indent=1)
    return (HEADER +
            "(function (g) {\n"
            "  \"use strict\";\n"
            "  var NT = g.NT || (g.NT = {});\n"
            "  NT.PATCH_NOTES = " + body.replace("\n", "\n  ") + ";\n"
            "})(typeof window !== \"undefined\" ? window : globalThis);\n")


def main(argv):
    notes = load_notes()
    validate(notes)
    text = render(notes)
    if "--check" in argv:
        try:
            with open(OUT, "r", encoding="utf-8") as f:
                cur = f.read()
        except OSError:
            cur = None
        if cur != text:
            print("patchnotes_v5.10.js 가 patchnotes.py 와 달라요 → python tools_make_patchnotes.py")
            return 1
        print("patchnotes_v5.10.js OK (%d개 버전)" % len(notes))
        return 0
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print("patchnotes_v5.10.js 생성 완료 (%d개 버전)" % len(notes))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

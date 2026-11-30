"""목소리 비교 샘플을 만든다. melo_server(:9881)와 rvc_server(:9880)가 켜져 있어야 한다.

    python scripts/voice/compare.py noi        → ~/.myagent/voice/samples/rvc_noi/index.html

같은 문장을 (1) 예전 GPT-SoVITS (2) MeloTTS 기본 목소리 (3) RVC 설정 몇 가지로 나란히 들어 본다.
파일 이름은 영문만(한글 이름은 재생이 안 되는 뷰어가 있었다).
"""

import json
import os
import shutil
import sys
import time
import urllib.request

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
vid = sys.argv[1] if len(sys.argv) > 1 else "noi"
out = os.path.join(VOICE, "samples", f"rvc_{vid}")
os.makedirs(out, exist_ok=True)

TEXTS = {
    "noi": [
        "주인님! 오늘 일정 제가 다 챙겨 뒀어요. 칭찬해 주세요!",
        "에이, 언니는 너무 진지하다니까요.",
        "벌써 이런 시간이에요? 주인님 얼른 자요!",
        "메일이 세 통 왔는데요, 그중 하나는 꽤 급해 보여요.",
        "흐흥, 이번엔 제가 이겼죠? 인정하시는 거죠?",
    ],
    "sian": [
        "주인님, 오늘 일정은 오후 세 시 회의 하나예요.",
        "노이, 그만 좀 뛰어다녀. 정신없어.",
        "벌써 새벽 두 시예요. 이제 그만 주무세요.",
        "메일이 세 통 왔고, 그중 하나는 답장이 필요해 보여요.",
        "흥, 딱히 걱정해서 하는 말은 아니에요.",
    ],
}[vid]

# (이름, 설명, 요청 추가값)
VARIANTS = [
    ("a", "기본 (index 0.6, protect 0.33)", {}),
    ("b", "음색 더 강하게 (index 0.85)", {"index_rate": 0.85}),
    ("c", "발음 더 또렷하게 (index 0.35, protect 0.45)", {"index_rate": 0.35, "protect": 0.45}),
    ("d", "음 +2 (더 높고 어리게)", {"pitch": 2}),
]
if vid == "sian":
    VARIANTS[3] = ("d", "음 -2 (더 낮고 차분하게)", {"pitch": -2})


def post(url: str, body: dict) -> bytes:
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers={"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=120).read()


rows = []
old_dir = os.path.join(VOICE, "samples", vid)
for i, text in enumerate(TEXTS):
    cells = []
    old = os.path.join(old_dir, f"{i + 1:02d}.wav")
    if os.path.exists(old):
        shutil.copy(old, os.path.join(out, f"{i}_old.wav"))
        cells.append(("예전 GPT-SoVITS", f"{i}_old.wav"))
    open(os.path.join(out, f"{i}_melo.wav"), "wb").write(post("http://127.0.0.1:9881/melo", {"text": text}))
    cells.append(("MeloTTS 기본(바꾸기 전)", f"{i}_melo.wav"))
    for key, label, extra in VARIANTS:
        t = time.time()
        open(os.path.join(out, f"{i}_{key}.wav"), "wb").write(post("http://127.0.0.1:9880/tts", {"voice": vid, "text": text, **extra}))
        print(f"{i} {key} {time.time() - t:.1f}s", flush=True)
        cells.append((f"RVC {key}: {label}", f"{i}_{key}.wav"))
    rows.append((text, cells))

html = ['<!doctype html><meta charset="utf-8"><title>voice compare</title>',
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:18px 0;padding:12px;background:#1b1d22;border-radius:10px}.c{display:flex;align-items:center;gap:10px;margin:4px 0}'
        '.c span{width:300px;font-size:13px;color:#aaa}audio{height:30px}</style>',
        f"<h2>{vid} 목소리 비교 — MeloTTS 한국어 + RVC 음색</h2>"]
for text, cells in rows:
    html.append(f'<div class="s"><b>{text}</b>')
    for label, f in cells:
        html.append(f'<div class="c"><span>{label}</span><audio controls preload="none" src="{f}"></audio></div>')
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

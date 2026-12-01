"""말투 비교(목소리 서버 :9880): 같은 문장을 기본·음 낮추기·말투 지시로 읽혀 나란히.

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/style_compare.py sian
      → ~/.myagent/voice/cache/style_{id}/index.html
"""

import io
import json
import os
import sys
import urllib.request

import librosa
import numpy as np
import soundfile as sf
import whisper

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
vid = sys.argv[1] if len(sys.argv) > 1 else "sian"
out = os.path.join(VOICE, "cache", f"style_{vid}")
os.makedirs(out, exist_ok=True)
COOL = "Speak in a low, calm and cool voice, with little emotion."
VARIANTS = [
    ("기본", {}),
    ("음 -2", {"pitch": -2}),
    ("음 -3", {"pitch": -3}),
    ("말투 지시(낮고 쿨하게)", {"instruct": COOL}),
    ("말투 지시 + 음 -2", {"instruct": COOL, "pitch": -2}),
]
TESTS = [
    "주인님, 오늘 일정은 오후 세 시 회의 하나예요.",
    "노이, 그만 좀 뛰어다녀. 정신없어.",
    "벌써 새벽 두 시예요. 이제 그만 주무세요.",
    "흥, 딱히 걱정해서 하는 말은 아니에요.",
]
asr = whisper.load_model("small", device="cpu")
html = ['<!doctype html><meta charset="utf-8"><title>style</title><style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:960px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}.c{display:flex;gap:8px;align-items:center;margin:3px 0}.c span{width:170px;font-size:13px;color:#aaa}audio{height:28px}small{color:#777}</style>',
        f"<h2>{vid} 말투 비교 (낮고 쿨하게)</h2>"]
for ti, t in enumerate(TESTS):
    html.append(f'<div class="s"><b>{t}</b>')
    for vi, (label, extra) in enumerate(VARIANTS):
        req = urllib.request.Request("http://127.0.0.1:9880/tts", data=json.dumps({"voice": vid, "text": t, **extra}).encode("utf-8"), headers={"content-type": "application/json"})
        data = urllib.request.urlopen(req, timeout=180).read()
        f = f"{ti}_{vi}.wav"
        open(os.path.join(out, f), "wb").write(data)
        y, sr = sf.read(io.BytesIO(data), dtype="float32")
        y16 = librosa.resample(y, orig_sr=sr, target_sr=16000)
        f0, vf, _ = librosa.pyin(y16, fmin=70, fmax=600, sr=16000, frame_length=1024)
        v = f0[vf & ~np.isnan(f0)]
        heard = asr.transcribe(y16, language="ko", fp16=False)["text"].strip()
        info = f"{np.median(v):.0f}Hz, 남자음역 {float((v < 165).mean()) * 100:.0f}%" if len(v) else "-"
        print(ti, label, info, heard, flush=True)
        html.append(f'<div class="c"><span>{label}</span><audio controls preload="none" src="{f}"></audio><small>{info} · {heard}</small></div>')
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

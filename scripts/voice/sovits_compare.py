"""GPT-SoVITS 목소리 서버(:9880)로 비교 샘플을 만든다. 같은 문장을 몇 번씩 뽑아(매번 조금씩 다르다) 받아쓰기로 발음도 확인한다.

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/sovits_compare.py ko
      → ~/.myagent/voice/cache/sovits_ko/index.html  (/voice/sovits_ko/ 로 듣는다)
"""

import io
import json
import os
import sys
import time
import urllib.request

import librosa
import numpy as np
import soundfile as sf
import whisper

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
tag = sys.argv[1] if len(sys.argv) > 1 else "ko"
out = os.path.join(VOICE, "cache", f"sovits_{tag}")
os.makedirs(out, exist_ok=True)
TAKES = 2
EXTRA = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}  # 예: '{"top_k": 5, "temperature": 0.6}'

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
}

LABELS = json.loads(os.environ.get("LABELS", "[]"))
asr = whisper.load_model("small", device="cpu")
html = ['<!doctype html><meta charset="utf-8"><title>gpt-sovits</title>',
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:14px 0;padding:12px;background:#1b1d22;border-radius:10px}.c{display:flex;align-items:center;gap:10px;margin:4px 0}'
        '.c span{width:120px;font-size:13px;color:#aaa}audio{height:30px}</style>',
        f"<h2>GPT-SoVITS — 한국어 녹음으로 학습 {EXTRA or ''}</h2>"]
ONLY = os.environ.get("ONLY")  # 한 목소리만
REFS = int(os.environ.get("REFS", "0"))  # >0이면 참고 음성(alts)마다 한 번씩
for vid, texts in TEXTS.items():
    if ONLY and vid != ONLY:
        continue
    html.append(f"<h3>{'노이' if vid == 'noi' else '시안'}</h3>")
    for i, text in enumerate(texts):
        html.append(f'<div class="s"><b>{text}</b>')
        for k in range(REFS or TAKES):
            t = time.time()
            body = {"voice": vid, "text": text, **EXTRA, **({"ref": k} if REFS else {})}
            req = urllib.request.Request("http://127.0.0.1:9880/tts", data=json.dumps(body).encode("utf-8"), headers={"content-type": "application/json"})
            data = urllib.request.urlopen(req, timeout=120).read()
            f = f"{vid}_{i}_{k}.wav"
            open(os.path.join(out, f), "wb").write(data)
            audio, sr = sf.read(io.BytesIO(data), dtype="float32")
            heard = asr.transcribe(librosa.resample(audio if audio.ndim == 1 else audio.mean(1), orig_sr=sr, target_sr=16000), language="ko", fp16=False)["text"].strip()
            print(vid, i, k, f"{time.time() - t:.1f}s", heard, flush=True)
            html.append(f'<div class="c"><span>{LABELS[k] if REFS else f"{k + 1}번째"}</span><audio controls preload="none" src="{f}"></audio><small style="color:#777">{heard}</small></div>')
        html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

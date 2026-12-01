"""감정별 참고 음성 비교 페이지: 같은 문장을 '기본 참고 음성'과 '문장 감정에 맞는 참고 음성'으로. 목소리 서버(:9880)가 켜져 있어야 한다.

    python scripts/voice/emotion_compare.py
"""

import json
import os
import urllib.request

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
LINES = [
    ("calm", "주인님, 오늘 일정은 오후 세 시 회의 하나예요."),
    ("happy", "와, 이번 주 할 일 전부 끝냈어요! 대단해요!"),
    ("sad", "벌써 새벽 두 시예요. 이제 그만 주무세요."),
    ("angry", "흥, 딱히 걱정해서 하는 말은 아니에요."),
    ("surprised", "네? 메일이 백 통이나 왔다고요?"),
]
LABEL = {"calm": "평온", "happy": "밝음", "sad": "걱정", "angry": "투덜", "surprised": "놀람"}
out = os.path.join(VOICE, "cache", "emotion_demo")
os.makedirs(out, exist_ok=True)


def tts(voice: str, text: str, emotion: str | None) -> bytes:
    body = json.dumps({"voice": voice, "text": text, "emotion": emotion}).encode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:9880/tts", data=body, headers={"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=180).read()


html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>emotion</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}</style>',
        "<h2>감정별 참고 음성 (CosyVoice 미세조정)</h2><p>위: 지금처럼 참고 음성 하나 / 아래: 문장 감정에 맞는 참고 음성</p>"]
for voice in ("sian", "noi"):
    html.append(f"<h3>{'시안' if voice == 'sian' else '노이'}</h3>")
    for i, (emo, text) in enumerate(LINES):
        html.append(f'<div class="s"><div>〔{LABEL[emo]}〕 {text}</div>')
        for tag, e in (("base", None), ("emo", emo)):
            f = f"{voice}_{i}_{tag}.wav"
            open(os.path.join(out, f), "wb").write(tts(voice, text, e))
            html.append(f'<div><b>{"참고 하나" if e is None else "감정 맞춤"}</b> <audio controls preload="none" src="{f}"></audio></div>')
        html.append("</div>")
        print(voice, i, flush=True)
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

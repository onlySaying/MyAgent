"""미세조정(LoRA) 전후 비교 페이지. 목소리 서버(:9880)가 LoRA를 올린 채 켜져 있어야 한다.

    python scripts/voice/lora_compare.py sian [이름표]

같은 문장을 lora 끔(지금 쓰는 참고 음성만) / 켬 으로 만들어 ~/.myagent/voice/cache/lora_{id}{이름표}/index.html
"""

import json
import os
import sys
import urllib.request

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
TESTS = [
    "주인님, 오늘 일정은 오후 세 시 회의 하나예요.",
    "벌써 새벽 두 시예요. 이제 그만 주무세요.",
    "메일이 세 통 왔고, 그중 하나는 답장이 필요해 보여요.",
    "흥, 딱히 걱정해서 하는 말은 아니에요.",
    "그건 좀 아닌 것 같은데요. 다시 생각해 보세요.",
    "좋아요, 그럼 그렇게 정리해 둘게요.",
]
vid = sys.argv[1]
tag = sys.argv[2] if len(sys.argv) > 2 else ""
out = os.path.join(VOICE, "cache", f"lora_{vid}{tag}")
os.makedirs(out, exist_ok=True)


def tts(text: str, lora: bool) -> bytes:
    body = json.dumps({"voice": vid, "text": text, "lora": lora}).encode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:9880/tts", data=body, headers={"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=180).read()


html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>lora</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}</style>',
        f"<h2>{vid} 미세조정 비교 {tag}</h2><p>왼쪽(전): 지금 쓰는 방식 · 오른쪽(후): 녹음 30분으로 말투 미세조정</p>"]
for i, t in enumerate(TESTS):
    html.append(f'<div class="s"><div>{t}</div>')
    for lora, label in ((False, "전"), (True, "후")):
        f = f"{i}_{'lora' if lora else 'base'}.wav"
        open(os.path.join(out, f), "wb").write(tts(t, lora))
        html.append(f'<div><b>{label}</b> <audio controls preload="none" src="{f}"></audio></div>')
    html.append("</div>")
    print(f"{i + 1}/{len(TESTS)}", flush=True)
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

"""Qwen3-TTS 미세조정 결과 비교 페이지(회차별) + 속도·받아쓰기 측정.

    C:\\Dev\\Qwen3-TTS\\.venv\\Scripts\\python.exe scripts/voice/qwen_compare.py sian [1 2 3]

~/.myagent/voice/models/{id}/qwen/checkpoint-epoch-N 를 차례로 올려 같은 문장을 읽힌다.
비교용으로 CosyVoice 미세조정본(cache/lora_{id}_*/N_lora.wav)이 있으면 같이 붙인다.
"""

import glob
import os
import sys
import time

import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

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
epochs = [int(x) for x in sys.argv[2:]] or [1, 2, 3]
out = os.path.join(VOICE, "cache", f"qwen_{vid}")
os.makedirs(out, exist_ok=True)

rows: dict[int, list[str]] = {i: [] for i in range(len(TESTS))}
stats = []
for ep in epochs:
    ck = os.path.join(VOICE, "models", vid, "qwen", f"checkpoint-epoch-{ep}")
    tts = Qwen3TTSModel.from_pretrained(ck, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa")
    took = dur = 0.0
    for i, t in enumerate(TESTS):
        s = time.time()
        wavs, sr = tts.generate_custom_voice(text=t, speaker=vid, language="Korean", max_new_tokens=300)  # 12Hz → 최대 25초(끝을 못 찾고 계속 만드는 경우 대비)
        took += time.time() - s
        dur += len(wavs[0]) / sr
        f = f"ep{ep}_{i}.wav"
        sf.write(os.path.join(out, f), wavs[0], sr)
        rows[i].append(f'<div><b>Qwen {ep}회차</b> <audio controls preload="none" src="{f}"></audio></div>')
    stats.append(f"Qwen {ep}회차: 만드는 데 {took:.1f}초 / 소리 {dur:.1f}초 (속도 비율 {took / dur:.2f}, 1보다 작으면 실시간보다 빠름)")
    print(stats[-1], flush=True)
    del tts
    torch.cuda.empty_cache()

cosy = sorted(glob.glob(os.path.join(VOICE, "cache", f"lora_{vid}_*")))
html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>qwen</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}small{color:#888}</style>',
        f"<h2>{vid}: Qwen3-TTS 미세조정 vs CosyVoice 미세조정</h2>"]
html += [f"<small>{s}</small><br>" for s in stats]
for i, t in enumerate(TESTS):
    html.append(f'<div class="s"><div>{t}</div>')
    if cosy:
        rel = os.path.relpath(os.path.join(cosy[-1], f"{i}_lora.wav"), out).replace("\\", "/")
        html.append(f'<div><b>CosyVoice 미세조정(지금)</b> <audio controls preload="none" src="{rel}"></audio></div>')
    html += rows[i]
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

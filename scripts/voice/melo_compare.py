"""MeloTTS 미세조정 결과 비교 페이지 + 속도 측정.

    C:\\Dev\\MeloTTS\\.venv\\Scripts\\python.exe scripts/voice/melo_compare.py sian [G_1000.pth G_3000.pth ...]

체크포인트: C:\\Dev\\MeloTTS\\melo\\logs\\{id}\\G_*.pth (없으면 가장 최근 것)
CosyVoice 미세조정본(cache/lora_{id}_*)이 있으면 같은 문장을 같이 붙인다.
"""

import glob
import os
import sys
import time

os.chdir(r"C:\Dev\MeloTTS\melo")
sys.path.insert(0, r"C:\Dev\MeloTTS")
from melo.api import TTS  # noqa: E402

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
logdir = os.path.join(r"C:\Dev\MeloTTS\melo\logs", vid)
cks = sys.argv[2:] or [os.path.basename(sorted(glob.glob(os.path.join(logdir, "G_*.pth")), key=os.path.getmtime)[-1])]
out = os.path.join(VOICE, "cache", f"melo_{vid}")
os.makedirs(out, exist_ok=True)

rows: dict[int, list[str]] = {i: [] for i in range(len(TESTS))}
stats = []
for ck in cks:
    tts = TTS(language="KR", device="cuda", config_path=os.path.join(logdir, "config.json"), ckpt_path=os.path.join(logdir, ck))
    spk = tts.hps.data.spk2id[vid]
    tts.tts_to_file("안녕하세요.", spk, os.path.join(out, "_warm.wav"), quiet=True)
    took = dur = 0.0
    name = ck.replace(".pth", "")
    for i, t in enumerate(TESTS):
        f = f"{name}_{i}.wav"
        s = time.time()
        tts.tts_to_file(t, spk, os.path.join(out, f), speed=1.0, quiet=True)
        took += time.time() - s
        import soundfile as sf

        dur += sf.info(os.path.join(out, f)).duration
        rows[i].append(f'<div><b>MeloTTS {name}</b> <audio controls preload="none" src="{f}"></audio></div>')
    stats.append(f"MeloTTS {name}: 만드는 데 {took:.1f}초 / 소리 {dur:.1f}초 (속도 비율 {took / dur:.2f})")
    print(stats[-1], flush=True)

cosy = sorted(glob.glob(os.path.join(VOICE, "cache", f"lora_{vid}_*")))
html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>melo</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}small{color:#888}</style>',
        f"<h2>{vid}: MeloTTS 학습 vs CosyVoice 미세조정</h2>"]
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

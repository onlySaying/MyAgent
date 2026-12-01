"""VoxCPM2 시험: 학습 없이(참고 음성 따라 하기) 또는 LoRA 미세조정본으로 같은 문장을 읽혀 속도·소리를 비교한다.

    C:\\Dev\\VoxCPM\\.venv\\Scripts\\python.exe scripts/voice/voxcpm_compare.py sian [이름표] [LoRA 폴더]

참고 음성: models/{id}/ref.json 의 첫 번째(받아쓰기 포함). 결과: cache/voxcpm_{id}/{이름표}_N.wav, index.html에 행 추가
"""

import glob
import json
import os
import sys
import time

import soundfile as sf

os.chdir(r"C:\Dev\VoxCPM")
from voxcpm import VoxCPM  # noqa: E402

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
tag = sys.argv[2] if len(sys.argv) > 2 else "zeroshot"
lora_dir = sys.argv[3] if len(sys.argv) > 3 else None
out = os.path.join(VOICE, "cache", f"voxcpm_{vid}")
os.makedirs(out, exist_ok=True)
ref = json.load(open(os.path.join(VOICE, "models", vid, "ref.json"), encoding="utf-8"))["alts"][0]

kw = {}
if lora_dir:
    from voxcpm.model.voxcpm2 import LoRAConfig  # noqa: E402

    cfg = json.load(open(os.path.join(lora_dir, "lora_config.json"), encoding="utf-8"))
    kw = {"lora_config": LoRAConfig(**cfg["lora_config"]), "lora_weights_path": lora_dir}
model = VoxCPM.from_pretrained("pretrained_models/VoxCPM2", load_denoiser=False, optimize=False, **kw)
sr = model.tts_model.sample_rate
model.generate(text="안녕하세요.", prompt_wav_path=ref["wav"], prompt_text=ref["text"])  # 예열

took = dur = 0.0
for i, t in enumerate(TESTS):
    s = time.time()
    wav = model.generate(text=t, prompt_wav_path=ref["wav"], prompt_text=ref["text"], cfg_value=2.0, inference_timesteps=10)
    took += time.time() - s
    dur += len(wav) / sr
    sf.write(os.path.join(out, f"{tag}_{i}.wav"), wav, sr)
    print(f"{i}: {time.time() - s:.1f}s → {len(wav) / sr:.1f}s", flush=True)
stat = f"VoxCPM2 {tag}: 만드는 데 {took:.1f}초 / 소리 {dur:.1f}초 (속도 비율 {took / dur:.2f})"
print(stat, flush=True)

# 페이지(있는 이름표 전부 + CosyVoice 미세조정본)
tags = sorted({os.path.basename(f).rsplit("_", 1)[0] for f in glob.glob(os.path.join(out, "*_0.wav"))})
stats_p = os.path.join(out, "stats.json")
stats = json.load(open(stats_p, encoding="utf-8")) if os.path.exists(stats_p) else {}
stats[tag] = stat
json.dump(stats, open(stats_p, "w", encoding="utf-8"), ensure_ascii=False)
cosy = sorted(glob.glob(os.path.join(VOICE, "cache", f"lora_{vid}_*")))
html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>voxcpm</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}small{color:#888}</style>',
        f"<h2>{vid}: VoxCPM2 vs CosyVoice 미세조정</h2>"]
html += [f"<small>{v}</small><br>" for v in stats.values()]
for i, t in enumerate(TESTS):
    html.append(f'<div class="s"><div>{t}</div>')
    if cosy:
        rel = os.path.relpath(os.path.join(cosy[-1], f"{i}_lora.wav"), out).replace("\\", "/")
        html.append(f'<div><b>CosyVoice 미세조정(지금)</b> <audio controls preload="none" src="{rel}"></audio></div>')
    for tg in tags:
        html.append(f'<div><b>VoxCPM2 {tg}</b> <audio controls preload="none" src="{tg}_{i}.wav"></audio></div>')
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

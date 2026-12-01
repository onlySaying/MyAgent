"""VoxCPM2 LoRA 한 체크포인트로 말투 살리기 시험(참고 음성·cfg·말투 지시). 결과는 cache/voxcpm_{id}/var_*.wav, var.html

    C:\\Dev\\VoxCPM\\.venv\\Scripts\\python.exe scripts/voice/voxcpm_variants.py sian <LoRA 폴더>
"""

import json
import os
import sys

import librosa
import numpy as np
import soundfile as sf

os.chdir(r"C:\Dev\VoxCPM")
from voxcpm import VoxCPM  # noqa: E402

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
TESTS = [
    "주인님, 오늘 일정은 오후 세 시 회의 하나예요.",
    "벌써 새벽 두 시예요. 이제 그만 주무세요.",
    "흥, 딱히 걱정해서 하는 말은 아니에요.",
    "그건 좀 아닌 것 같은데요. 다시 생각해 보세요.",
]
vid, lora_dir = sys.argv[1], sys.argv[2]
out = os.path.join(VOICE, "cache", f"voxcpm_{vid}")
work = os.path.join(VOICE, "work", vid)
rows = {l.split("|")[0].split("\\")[-1]: (l.split("|")[0], l.strip().split("|")[3]) for l in open(os.path.join(work, f"{vid}.list"), encoding="utf-8")}
base_ref = json.load(open(os.path.join(VOICE, "models", vid, "ref.json"), encoding="utf-8"))["alts"][0]
emo1 = rows["_in_sian_v3_trim_01_vocals.wav_0009392320_0009591040.wav"]
emo2 = rows["_in_sian_v3_trim_11_vocals.wav_0000496320_0000626560.wav"]

VARIANTS = [
    ("base", "지금(기본 참고 음성, cfg 2.0)", base_ref["wav"], base_ref["text"], 2.0, ""),
    ("cfg3", "cfg 3.0", base_ref["wav"], base_ref["text"], 3.0, ""),
    ("emo1", "감정 큰 참고 음성 1(와 티셔츠…)", emo1[0], emo1[1], 2.0, ""),
    ("emo2", "감정 큰 참고 음성 2(그만둬!…)", emo2[0], emo2[1], 2.0, ""),


]


def trim_tail(y, sr, keep=0.08, fade=0.03):
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512)[0]
    db = librosa.amplitude_to_db(rms, ref=np.max)
    sp = np.where(db > -25)[0]
    if not len(sp):
        return y
    end = min(len(y), (sp[-1] + 1) * 512 + int(keep * sr))
    y = y[:end].copy()
    n = int(fade * sr)
    y[-n:] *= np.linspace(1, 0, n)
    return y


model = VoxCPM.from_pretrained("pretrained_models/VoxCPM2", load_denoiser=False, optimize=False, lora_weights_path=lora_dir)
sr = model.tts_model.sample_rate
html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>var</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}</style>',
        f"<h2>{vid}: VoxCPM2 미세조정({os.path.basename(lora_dir)}) 말투 살리기 시험</h2><p>모두 끝 잡음 자름 적용</p>"]
cells = {i: [] for i in range(len(TESTS))}
for key, label, wav, text, cfg, inst in VARIANTS:
    for i, t in enumerate(TESTS):
        y = model.generate(text=inst + t, prompt_wav_path=wav, prompt_text=text, cfg_value=cfg, inference_timesteps=10)
        f = f"var{os.path.basename(lora_dir)[-4:]}_{key}_{i}.wav"
        sf.write(os.path.join(out, f), trim_tail(np.asarray(y, dtype=np.float32), sr), sr)
        cells[i].append(f'<div><b>{label}</b> <audio controls preload="none" src="{f}"></audio></div>')
    print("done", key, flush=True)
for i, t in enumerate(TESTS):
    html.append(f'<div class="s"><div>{t}</div>' + "".join(cells[i]) + "</div>")
open(os.path.join(out, f"var_{os.path.basename(lora_dir)}.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

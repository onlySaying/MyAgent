"""CosyVoice3로 노이·시안 한국어 샘플을 만든다(학습 없이 참고 음성만으로).

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/cosy_try.py noi
      → ~/.myagent/voice/cache/cosy_noi/index.html  (노이·시안 서버의 /voice/cosy_noi/ 로 들을 수 있다)

참고 음성 몇 개를 골라(목소리 높낮이가 많이 움직이는 = 표현이 풍부한 구간 위주) 같은 한국어 문장을 읽힌다.
  cross: 언어 넘나들기(참고 음성의 말을 몰라도 됨). 음색·말투는 가져오고 발음은 한국어로
  zero : 참고 음성의 글(일본어)을 같이 준다. 말투를 더 강하게 따라가지만 발음이 끌려갈 수 있다
"""

import os
import random
import shutil
import sys

COSY = r"C:\Dev\CosyVoice"
os.chdir(COSY)
sys.path.insert(0, COSY)
sys.path.insert(0, os.path.join(COSY, "third_party", "Matcha-TTS"))

import librosa  # noqa: E402
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from cosyvoice.cli.cosyvoice import AutoModel  # noqa: E402

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
vid = sys.argv[1] if len(sys.argv) > 1 else "noi"
out = os.path.join(VOICE, "cache", f"cosy_{vid}")
os.makedirs(out, exist_ok=True)
P = "You are a helpful assistant.<|endofprompt|>"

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


def pick_refs(n: int = 3) -> list[tuple[str, str]]:
    """목록에서 5~9초짜리 중 높낮이 변화가 큰 구간을 고른다."""
    rows = [ln.strip().split("|") for ln in open(os.path.join(VOICE, "work", vid, f"{vid}.list"), encoding="utf-8") if ln.strip()]
    if sum(r[2] == "KO" for r in rows) >= 30:  # 한국어 녹음이면 한국어 조각만 참고로
        rows = [r for r in rows if r[2] == "KO"]
    random.seed(1)
    random.shuffle(rows)
    scored = []
    for wav, _, _, text in rows[:80]:
        y, sr = librosa.load(wav, sr=16000)
        d = len(y) / sr
        if not 5 <= d <= 9:
            continue
        f0 = librosa.yin(y, fmin=120, fmax=700, sr=sr)
        voiced = f0[(f0 > 130) & (f0 < 650)]
        if len(voiced) < 50:
            continue
        scored.append((float(np.std(np.log(voiced))), wav, text))
    scored.sort(reverse=True)
    return [(w, t) for _, w, t in scored[:n]]


# REFS=model 이면 목소리 모델의 참고 음성(ref.json alts, 잔향 제거본)을 그대로 쓴다(GPT-SoVITS와 같은 조건으로 비교)
if os.environ.get("REFS") == "model":
    import json as _json

    _j = _json.load(open(os.path.join(VOICE, "models", vid, "ref.json"), encoding="utf-8"))
    refs = [(a["wav"], a["text"]) for a in _j.get("alts", [])][:3] or [(_j["wav"], _j["text"])]
    out = os.path.join(VOICE, "cache", f"cosy_{vid}_clean")
    os.makedirs(out, exist_ok=True)
else:
    refs = pick_refs()
model = AutoModel(model_dir="pretrained_models/Fun-CosyVoice3-0.5B")
import whisper  # noqa: E402

asr = whisper.load_model("small", device="cpu")
sr = model.sample_rate

rows = []
for r, (wav, rtext) in enumerate(refs):
    shutil.copy(wav, os.path.join(out, f"ref{r}.wav"))
    print(f"ref{r}: {rtext}", flush=True)
for i, text in enumerate(TEXTS):
    cells = []
    for r, (wav, rtext) in enumerate(refs):
        for mode in ("cross", "zero"):
            f = f"{i}_r{r}_{mode}.wav"
            for _ in range(3):  # 가끔 말을 거의 안 만들고 끝나서 오류가 난다 → 다시
                try:
                    if mode == "cross":
                        gen = model.inference_cross_lingual(P + text, wav, stream=False)
                    else:
                        gen = model.inference_zero_shot(text, P + rtext, wav, stream=False)
                    audio = np.concatenate([j["tts_speech"].squeeze(0).cpu().numpy() for j in gen])
                    break
                except RuntimeError as e:
                    print("retry", e, flush=True)
            else:
                continue
            sf.write(os.path.join(out, f), audio, sr)
            heard = asr.transcribe(librosa.resample(audio.astype(np.float32), orig_sr=sr, target_sr=16000), language="ko", fp16=False)["text"].strip()  # 받아쓰기로 빠진 말이 없는지 확인
            cells.append((f"참고{r + 1} · {'언어 넘나들기' if mode == 'cross' else '참고 글 같이'}", f, heard))
            print(i, r, mode, round(len(audio) / sr, 1), heard, flush=True)
    rows.append((text, cells))

html = ['<!doctype html><meta charset="utf-8"><title>cosyvoice</title>',
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:18px 0;padding:12px;background:#1b1d22;border-radius:10px}.c{display:flex;align-items:center;gap:10px;margin:4px 0}'
        '.c span{width:260px;font-size:13px;color:#aaa}audio{height:30px}</style>',
        f"<h2>{vid} — CosyVoice3 (학습 없이 원래 녹음을 참고)</h2>", '<div class="s"><b>참고한 원래 녹음</b>']
for r, (_, rtext) in enumerate(refs):
    html.append(f'<div class="c"><span>참고{r + 1}: {rtext[:30]}</span><audio controls preload="none" src="ref{r}.wav"></audio></div>')
html.append("</div>")
for text, cells in rows:
    html.append(f'<div class="s"><b>{text}</b>')
    for label, f, heard in cells:
        html.append(f'<div class="c"><span>{label}</span><audio controls preload="none" src="{f}"></audio><small style="color:#777">{heard}</small></div>')
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

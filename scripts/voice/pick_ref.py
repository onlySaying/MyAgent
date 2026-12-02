"""참고 음성을 숫자로 고른다(CosyVoice 목소리 서버 :9880이 켜져 있어야 한다).

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/pick_ref.py sian [--n 10]

1. 후보: 같은 사람으로 고른 조각(work/{id}/{id}.list, 잔향 제거본) 중 6~16초, 목소리 높이가 안정적인 것(남자 음역 3% 미만)
   짧은 것은 이웃 조각과 이어 10초 이상으로
2. 후보마다 시험 문장 4개를 읽힌다(서버에 임시 참고 음성으로 넣고)
3. 점수 = 받아쓰기 정확도(글자 단위) − 남자 음역으로 샌 비율 + 원래 목소리와 닮은 정도(화자 임베딩 유사도)
4. 결과 표를 ~/.myagent/voice/cache/pick_{id}/index.html 로, 1등을 ref.json 기본값으로(나머지 상위 2개는 alts)
"""

import argparse
import difflib
import io
import json
import os
import random
import urllib.request

import librosa
import numpy as np
import soundfile as sf
import whisper

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
TESTS = [
    "주인님, 오늘 일정은 오후 세 시 회의 하나예요.",
    "벌써 새벽 두 시예요. 이제 그만 주무세요.",
    "메일이 세 통 왔고, 그중 하나는 답장이 필요해 보여요.",
    "흥, 딱히 걱정해서 하는 말은 아니에요.",
]

ap = argparse.ArgumentParser()
ap.add_argument("id")
ap.add_argument("--n", type=int, default=10)
a = ap.parse_args()
vid = a.id
work = os.path.join(VOICE, "work", vid)
out = os.path.join(VOICE, "cache", f"pick_{vid}{os.environ.get('TAG', '')}")
os.makedirs(out, exist_ok=True)


def dur(path: str) -> float:
    return sf.info(path).duration


def pitch(y: np.ndarray, sr: int) -> tuple[float, float]:
    f0, vf, _ = librosa.pyin(y, fmin=70, fmax=600, sr=sr, frame_length=1024)
    v = f0[vf & ~np.isnan(f0)]
    if len(v) < 20:
        return 0.0, 1.0
    return float(np.median(v)), float((v < 165).mean())


# 1. 후보
rows = [ln.strip().split("|") for ln in open(os.path.join(work, f"{vid}.list"), encoding="utf-8") if ln.strip()]
random.seed(7)
random.shuffle(rows)
cands = []
for wav, _, _, text in rows:
    if len(cands) >= a.n * 2:
        break
    if not os.path.exists(wav) or not float(os.environ.get("MIN_DUR", "6")) <= dur(wav) <= 16:  # KSS처럼 문장이 짧은 데이터는 MIN_DUR=4
        continue
    y, sr = librosa.load(wav, sr=16000)
    med, low = pitch(y, sr)
    if med < 180 or low > 0.03:
        continue
    cands.append((wav, text, med))
cands = cands[: a.n]
print(f"후보 {len(cands)}개", flush=True)

# 원래 목소리 기준(화자 임베딩 평균): 후보가 아닌 조각 30개
from resemblyzer import VoiceEncoder, preprocess_wav  # noqa: E402

enc = VoiceEncoder("cpu")
base = np.mean([enc.embed_utterance(preprocess_wav(w)) for w, *_ in rows[-30:] if os.path.exists(w)], axis=0)
base /= np.linalg.norm(base)
asr = whisper.load_model("small", device="cpu")

# 2·3. 시험
ref_path = os.path.join(VOICE, "models", vid, "ref.json")
orig = json.load(open(ref_path, encoding="utf-8"))


def post(url: str, body: dict | None = None) -> bytes:
    req = urllib.request.Request(url, data=json.dumps(body or {}).encode("utf-8"), headers={"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=180).read()


results = []
try:
    for ci, (wav, text, med) in enumerate(cands):
        json.dump({**orig, "alts": [{"wav": wav, "text": text}]}, open(ref_path, "w", encoding="utf-8"), ensure_ascii=False)
        post("http://127.0.0.1:9880/reload")
        accs, lows, sims, meds, files = [], [], [], [], []
        for ti, t in enumerate(TESTS):
            data = post("http://127.0.0.1:9880/tts", {"voice": vid, "text": t})
            f = f"c{ci}_{ti}.wav"
            open(os.path.join(out, f), "wb").write(data)
            y, sr = sf.read(io.BytesIO(data), dtype="float32")
            y16 = librosa.resample(y, orig_sr=sr, target_sr=16000)
            heard = asr.transcribe(y16, language="ko", fp16=False)["text"]
            strip = lambda s: "".join(ch for ch in s if ch.isalnum())  # noqa: E731
            accs.append(difflib.SequenceMatcher(None, strip(t), strip(heard)).ratio())
            med_o, low_o = pitch(y16, 16000)
            lows.append(low_o)
            meds.append(med_o)
            e = enc.embed_utterance(preprocess_wav(y16, source_sr=16000))
            sims.append(float(np.dot(e / np.linalg.norm(e), base)))
            files.append((f, heard))
        # TARGET_HZ가 있으면(낮고 쿨한 목소리 등) 결과 목소리 높이가 그쪽에 가까울수록 가산점
        target = float(os.environ.get("TARGET_HZ", "0"))
        pitch_pen = abs(np.mean(meds) - target) / 300 if target else 0.0
        score = np.mean(accs) - np.mean(lows) + (np.mean(sims) - 0.7) - pitch_pen
        results.append({"wav": wav, "text": text, "acc": np.mean(accs), "low": np.mean(lows), "sim": np.mean(sims), "hz": np.mean(meds), "score": score, "files": files, "ci": ci})
        print(f"c{ci}: 정확도 {np.mean(accs):.2f} 남자음역 {np.mean(lows) * 100:.0f}% 닮음 {np.mean(sims):.2f} 높이 {np.mean(meds):.0f}Hz → {score:.2f} | {text[:30]}", flush=True)
finally:
    results.sort(key=lambda r: -r["score"])
    best = results[:3] if results else []
    if best:
        new = {**orig, "wav": best[0]["wav"], "text": best[0]["text"], "alts": [{"wav": r["wav"], "text": r["text"]} for r in best]}
        json.dump(new, open(ref_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    else:
        json.dump(orig, open(ref_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    post("http://127.0.0.1:9880/reload")

html = ['<!doctype html><meta charset="utf-8"><title>pick</title><style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:12px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:28px}small{color:#888}</style>',
        f"<h2>{vid} 참고 음성 고르기 (점수 높은 순)</h2>"]
for rank, r in enumerate(results):
    html.append(f'<div class="s"><b>{rank + 1}위</b> 점수 {r["score"]:.2f} · 정확도 {r["acc"]:.2f} · 남자 음역 {r["low"] * 100:.0f}% · 닮음 {r["sim"]:.2f} · 높이 {r["hz"]:.0f}Hz<br><small>참고: {r["text"]}</small>')
    for f, heard in r["files"]:
        html.append(f'<div><audio controls preload="none" src="{f}"></audio> <small>{heard}</small></div>')
    html.append("</div>")
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print("1등:", results[0]["text"] if results else "-", "\n", out)

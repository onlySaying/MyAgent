"""녹음 조각을 감정별로 나눠 '감정별 참고 음성'을 고른다(emotion2vec, 소리로 판단).

    C:\\Dev\\VoxCPM\\.venv\\Scripts\\python.exe scripts/voice/emotion_bank.py noi sian

왜: 참고 음성을 따라 하는 TTS는 감정을 문장 내용이 아니라 참고 음성에서 가져온다.
    한 조각만 쓰면 모든 말이 같은 기분이 되고(밋밋하거나, 걱정하는 말을 신나게 하거나) 대화와 안 맞는다.
    그래서 감정마다 참고 음성을 따로 두고, 답의 문장마다 감정 표시를 붙여 그에 맞는 참고 음성으로 읽는다.

결과: ~/.myagent/voice/work/{id}/emotions.json (조각마다 감정 점수), models/{id}/ref.json 의 "emotions"(감정마다 상위 3개)
감정: calm(평온) happy(밝음) sad(걱정·아쉬움) angry(투덜·짜증) surprised(놀람)
"""

import json
import os
import sys

import librosa
import numpy as np
import soundfile as sf

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
# emotion2vec 9개 감정 → 우리 감정(없는 것은 버림)
BAN = ("자막", "구독", "시청", "배달의민족", "MBC", "뉴스")
MAP = {"neutral": "calm", "happy": "happy", "sad": "sad", "angry": "angry", "surprised": "surprised"}

from funasr import AutoModel  # noqa: E402

m = AutoModel(model="iic/emotion2vec_plus_base", hub="hf", disable_update=True)


def label_of(raw: str) -> str:
    # "生气/angry" 같은 형식
    return raw.split("/")[-1].strip().lower()


for vid in sys.argv[1:]:
    work = os.path.join(VOICE, "work", vid)
    rows = [l.strip().split("|") for l in open(os.path.join(work, f"{vid}.list"), encoding="utf-8") if l.strip()]
    cache_p = os.path.join(work, "emotions.json")
    cache = json.load(open(cache_p, encoding="utf-8")) if os.path.exists(cache_p) else {}
    for i, (wav, _, _, text) in enumerate(rows):
        if wav in cache or not os.path.exists(wav):
            continue
        d = sf.info(wav).duration
        r = m.generate(wav, granularity="utterance", extract_embedding=False)[0]
        scores = {label_of(k): float(s) for k, s in zip(r["labels"], r["scores"])}
        y, sr = librosa.load(wav, sr=16000)
        f0, vf, _ = librosa.pyin(y, fmin=70, fmax=600, sr=sr, frame_length=1024)
        v = f0[vf & ~np.isnan(f0)]
        cache[wav] = {"text": text, "dur": d, "scores": scores, "hz": float(np.median(v)) if len(v) > 20 else 0.0,
                      "low": float((v < 165).mean()) if len(v) > 20 else 1.0}
        if i % 25 == 0:
            print(f"[{vid}] {i}/{len(rows)}", flush=True)
            json.dump(cache, open(cache_p, "w", encoding="utf-8"), ensure_ascii=False)
    json.dump(cache, open(cache_p, "w", encoding="utf-8"), ensure_ascii=False)

    # 감정마다 고르기: 길이 5~14초, 남자 음역으로 새지 않음, 그 감정 점수가 높고 다른 감정보다 확실히 앞선 것
    bank: dict[str, list[dict]] = {}
    for emo_raw, emo in MAP.items():
        cands = []
        for wav, c in cache.items():
            if not 5 <= c["dur"] <= 14 or c["low"] > 0.05 or c["hz"] < 170:
                continue
            # 받아쓰기가 이상한 조각은 뺀다: 말이 거의 없거나(네. 어. 으아.) 받아쓰기 모델의 헛소리(자막·구독 문구)
            letters = sum(ch.isalnum() for ch in c["text"])
            if letters / c["dur"] < 3 or any(b in c["text"] for b in BAN):
                continue
            s = c["scores"].get(emo_raw, 0.0)
            other = max([v for k, v in c["scores"].items() if k != emo_raw] or [0.0])
            if s < 0.3 or s - other < 0.05:
                continue
            cands.append((s, wav, c["text"]))
        cands.sort(reverse=True)
        bank[emo] = [{"wav": w, "text": t, "score": round(s, 3)} for s, w, t in cands[:3]]
        print(f"[{vid}] {emo}: 후보 {len(cands)}개" + (f", 1등 {cands[0][0]:.2f} \"{cands[0][2][:30]}\"" if cands else ""), flush=True)
    ref_p = os.path.join(VOICE, "models", vid, "ref.json")
    ref = json.load(open(ref_p, encoding="utf-8"))
    ref["emotions"] = {k: v for k, v in bank.items() if v}
    json.dump(ref, open(ref_p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"[{vid}] ref.json emotions: {list(ref['emotions'])}", flush=True)

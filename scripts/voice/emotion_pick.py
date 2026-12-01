"""한 목소리의 감정별 참고 음성 후보를 '귀로 고르는' 페이지. 기본 참고 음성과 음색이 가까운 조각만 후보로.

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/emotion_pick.py sian happy sad angry

왜: 감정 점수만으로 고르면 연기톤(게임 대사 읽기)이나 녹음 상태가 다른 조각이 뽑혀, 문장마다 음색이 바뀌어 어색했다(시안).
결과: cache/emopick_{id}/index.html (감정마다 후보 6개가 그 감정 문장을 읽음), candidates.json
"""

import json
import os
import sys
import urllib.request

import numpy as np
from resemblyzer import VoiceEncoder, preprocess_wav

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
LINE = {
    "happy": "와, 이번 주 할 일 전부 끝냈어요! 대단해요!",
    "sad": "벌써 새벽 두 시예요. 이제 그만 주무세요.",
    "angry": "흥, 딱히 걱정해서 하는 말은 아니에요.",
    "surprised": "네? 메일이 백 통이나 왔다고요?",
}
RAW = {"happy": "happy", "sad": "sad", "angry": "angry", "surprised": "surprised"}
BAN = ("자막", "구독", "시청", "배달의민족", "MBC", "뉴스")
vid, emos = sys.argv[1], sys.argv[2:]
work = os.path.join(VOICE, "work", vid)
cache = json.load(open(os.path.join(work, "emotions.json"), encoding="utf-8"))
ref = json.load(open(os.path.join(VOICE, "models", vid, "ref.json"), encoding="utf-8"))
base_wav = ref["alts"][0]["wav"]
out = os.path.join(VOICE, "cache", f"emopick_{vid}")
os.makedirs(out, exist_ok=True)

enc = VoiceEncoder("cpu")
base = enc.embed_utterance(preprocess_wav(base_wav))
base_hz = cache.get(base_wav, {}).get("hz") or 0


def tts(text: str, wav: str, txt: str) -> bytes:
    body = json.dumps({"voice": vid, "text": text, "ref_wav": wav, "ref_text": txt}).encode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:9880/tts", data=body, headers={"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=180).read()


picked = {}
html = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>emopick</title>'
        '<style>body{font-family:sans-serif;background:#111;color:#ddd;max-width:900px;margin:auto;padding:16px}'
        '.s{margin:10px 0;padding:10px;background:#1b1d22;border-radius:10px}audio{height:30px;width:100%}b{color:#9cf}small{color:#888}</style>',
        f"<h2>{vid} 감정별 참고 음성 고르기</h2><p>감정마다 번호를 골라 알려 주세요(예: 밝음 2, 걱정 4). 모두 기본 목소리와 음색이 가까운 순.</p>"]
for emo in emos:
    raw = RAW[emo]
    cands = []
    for wav, c in cache.items():
        if not 4 <= c["dur"] <= 14 or c["low"] > 0.05 or c["hz"] < 170 or not os.path.exists(wav):
            continue
        letters = sum(ch.isalnum() for ch in c["text"])
        if letters / c["dur"] < 3 or any(b in c["text"] for b in BAN):
            continue
        sc = c["scores"]
        if max(sc, key=sc.get) != raw or sc[raw] < 0.3:
            continue
        cands.append((wav, c))
    scored = []
    for wav, c in cands:
        sim = float(np.dot(enc.embed_utterance(preprocess_wav(wav)), base))
        scored.append((sim, wav, c))
    scored.sort(key=lambda x: -x[0])
    top = scored[:6]
    html.append(f"<h3>{emo} — \"{LINE[emo]}\" (후보 {len(cands)}개 중 음색 가까운 {len(top)}개)</h3>")
    picked[emo] = []
    for n, (sim, wav, c) in enumerate(top, 1):
        f = f"{emo}_{n}.wav"
        open(os.path.join(out, f), "wb").write(tts(LINE[emo], wav, c["text"]))
        picked[emo].append({"n": n, "wav": wav, "text": c["text"], "sim": round(sim, 3), "score": round(c["scores"][raw], 3)})
        html.append(f'<div class="s"><b>{n}번</b> <small>음색 {sim:.2f} · 감정 {c["scores"][raw]:.2f} · 참고: {c["text"][:50]}</small>'
                    f'<audio controls preload="none" src="{f}"></audio></div>')
        print(emo, n, f"{sim:.2f}", flush=True)
json.dump(picked, open(os.path.join(out, "candidates.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("\n".join(html))
print(out)

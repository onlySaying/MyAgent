"""방송·대화 녹음에서 주인공 한 사람의 조각만 고른다. prepare.py 다음에 돌린다.

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/select_speaker.py sian [--max-minutes 30]

1. 조각마다 화자 특징(목소리 지문, resemblyzer)을 뽑는다
2. 녹음에서 가장 많이 나오는 목소리를 찾는다: 전체 평균에서 시작해, 그 평균과 가까운 60%로 평균을 다시 내기를 몇 번
3. 그 목소리와 비슷한 조각만 남긴다(코사인 유사도). 애매한 것은 확인 페이지로, 먼 것은 뺀다(게스트·게임 음성·시청자 음성 등)
4. 남은 것에서 녹음 전체에 고르게 max-minutes만큼 → {id}.list (학습용)

확인 페이지: http://127.0.0.1:55558/voice/review/{id}/index.html (노이·시안 서버의 /voice/ 경로. 저장소 밖 ~/.myagent/voice/cache)
"""

import argparse
import json
import os
import shutil
import sys
import wave

import numpy as np

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
KEEP, MAYBE = 0.80, 0.72  # 이 위는 같은 사람, 사이는 애매, 아래는 다른 사람으로 본다(resemblyzer 기준 경험값)


def seconds(path: str) -> float:
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("id")  # noi, sian, 또는 새 목소리를 따로 만들 때 sian2 같은 이름
    ap.add_argument("--max-minutes", type=float, default=30)
    a = ap.parse_args()

    from resemblyzer import VoiceEncoder, preprocess_wav

    work = os.path.join(VOICE, "work", a.id)
    rows = [l.rstrip("\n").split("|", 3) for l in open(os.path.join(work, f"{a.id}.all.list"), encoding="utf-8") if l.strip()]
    enc = VoiceEncoder("cuda")
    embs = []
    for p in rows:
        embs.append(enc.embed_utterance(preprocess_wav(p[0])))
    E = np.stack(embs)

    # 가장 많이 나오는 목소리의 중심
    center = E.mean(0)
    for _ in range(4):
        center /= np.linalg.norm(center)
        sim = E @ center
        top = sim >= np.quantile(sim, 0.4)
        center = E[top].mean(0)
    center /= np.linalg.norm(center)
    sim = E @ center

    keep = [(p, s) for p, s in zip(rows, sim) if s >= KEEP]
    maybe = [(p, s) for p, s in zip(rows, sim) if MAYBE <= s < KEEP]
    drop = [(p, s) for p, s in zip(rows, sim) if s < MAYBE]
    sec = lambda xs: sum(seconds(p[0]) for p, _ in xs) / 60
    print(f"같은 사람 {len(keep)}개({sec(keep):.1f}분) / 애매 {len(maybe)}개({sec(maybe):.1f}분) / 다른 목소리 {len(drop)}개({sec(drop):.1f}분)")

    # 녹음 전체에 고르게 max-minutes
    limit = a.max_minutes * 60
    secs = [seconds(p[0]) for p, _ in keep]
    total = sum(secs)
    step = max(1.0, total / limit)
    chosen, acc, next_at = [], 0.0, 0.0
    for (p, _), s in zip(keep, secs):
        if acc >= next_at:
            chosen.append(p)
            next_at += s * step
        acc += s
    with open(os.path.join(work, f"{a.id}.list"), "w", encoding="utf-8") as f:
        for p in chosen:
            f.write("|".join(p) + "\n")
    print(f"학습용 {len(chosen)}개, {sum(seconds(p[0]) for p in chosen) / 60:.1f}분 → {a.id}.list")

    # 확인 페이지: 애매한 것 전부 + 뺀 것 일부 + 남긴 것 일부(비교용)
    out = os.path.join(VOICE, "cache", "review", a.id)
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)
    groups = [("남긴 것(비교용 몇 개)", sorted(keep, key=lambda x: -x[1])[:: max(1, len(keep) // 6)][:6]),
              ("애매한 것", sorted(maybe, key=lambda x: -x[1])),
              ("뺀 것(다른 목소리로 판단)", sorted(drop, key=lambda x: -x[1])[:20])]
    html = ['<!doctype html><meta charset="utf-8"><title>화자 확인</title><style>body{font-family:sans-serif;background:#111;color:#eee;padding:20px}td{padding:4px 8px;border-bottom:1px solid #333}audio{height:28px}h3{margin-top:24px}</style>',
            f'<h2>{a.id} 화자 확인</h2><p>같은 사람 {len(keep)}개 / 애매 {len(maybe)}개 / 다른 목소리 {len(drop)}개. 애매한 것 중 같은 사람인 번호를 알려 주시면 넣습니다.</p>']
    n = 0
    meta = []
    for title, items in groups:
        html.append(f"<h3>{title}</h3><table>")
        for p, s in items:
            n += 1
            fn = f"{n:03d}.wav"
            shutil.copy(p[0], os.path.join(out, fn))
            meta.append({"n": n, "wav": p[0], "sim": round(float(s), 3), "group": title})
            html.append(f'<tr><td>{n}</td><td>{s:.2f}</td><td><audio controls preload="none" src="{fn}"></audio></td><td>{p[3][:60]}</td></tr>')
        html.append("</table>")
    open(os.path.join(out, "index.html"), "w", encoding="utf-8").write("".join(html))
    json.dump(meta, open(os.path.join(work, "review.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"확인 페이지: http://127.0.0.1:55558/voice/review/{a.id}/index.html")


if __name__ == "__main__":
    main()

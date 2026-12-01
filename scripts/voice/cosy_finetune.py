"""CosyVoice3 말투 모델(LLM, Qwen2 0.5B)을 한 사람 녹음으로 LoRA 미세조정한다.

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/cosy_finetune.py sian [--epochs 12 --batch 2 --accum 8]

왜 LoRA: LLM이 642M이라 Adam 전체 학습은 ~10GB가 필요하다(RTX 3060 Ti 8GB). 원래 가중치는 얼리고,
어텐션·MLP 선형층마다 작은 행렬(rank 16)만 학습한다 → 학습할 값 ~9M, 메모리 4~5GB.
한 번에 넣는 양(batch)은 작게, 대신 accum으로 모아서 한 걸음(느리지만 안정적).

입력: ~/.myagent/voice/work/{id}/{id}.list (잔향 제거본, 받아쓰기 포함)
출력: ~/.myagent/voice/models/{id}/lora/ep{N}.pt, best.pt(검증 손실이 가장 낮은 것), log.txt
목소리 서버(:9880)는 꺼야 한다(그래픽카드 메모리).
"""

import argparse
import math
import os
import random
import sys
import time

COSY = r"C:\Dev\CosyVoice"
os.chdir(COSY)
sys.path.insert(0, COSY)
sys.path.insert(0, os.path.join(COSY, "third_party", "Matcha-TTS"))

import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from torch.nn.utils.rnn import pad_sequence  # noqa: E402

from cosyvoice.cli.cosyvoice import AutoModel  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cosy_lora import inject_lora, lora_state  # noqa: E402

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
INSTRUCT = "You are a helpful assistant.<|endofprompt|>"

ap = argparse.ArgumentParser()
ap.add_argument("id")
ap.add_argument("--epochs", type=int, default=12)
ap.add_argument("--batch", type=int, default=2)
ap.add_argument("--accum", type=int, default=8)
ap.add_argument("--rank", type=int, default=16)
ap.add_argument("--lr", type=float, default=1e-4)
a = ap.parse_args()
vid = a.id
work = os.path.join(VOICE, "work", vid)
out = os.path.join(VOICE, "models", vid, "lora")
os.makedirs(out, exist_ok=True)
logf = open(os.path.join(out, "log.txt"), "a", encoding="utf-8")


def log(*s):
    line = " ".join(str(x) for x in s)
    print(line, flush=True)
    logf.write(line + "\n")
    logf.flush()


model = AutoModel(model_dir="pretrained_models/Fun-CosyVoice3-0.5B")
fe = model.frontend
llm = model.model.llm
# 소리 만드는 쪽(flow·hift)은 학습에 안 쓰니 그래픽카드에서 내린다
model.model.flow.cpu()
model.model.hift.cpu()
torch.cuda.empty_cache()
dev = torch.device("cuda")

# 1. 토큰 미리 뽑기(한 번만, 캐시)
cache = os.path.join(work, "cosy_tokens.pt")
if os.path.exists(cache):
    data = torch.load(cache)
else:
    data = []
    rows = [ln.strip().split("|") for ln in open(os.path.join(work, f"{vid}.list"), encoding="utf-8") if ln.strip()]
    for i, (wav, _, _, text) in enumerate(rows):
        if not os.path.exists(wav):
            continue
        d = sf.info(wav).duration
        if not 1.0 <= d <= 28:
            continue
        tt = fe.tokenizer.encode(text.strip(), allowed_special=fe.allowed_special)
        st, _ = fe._extract_speech_token(wav)
        data.append({"text": torch.tensor(tt, dtype=torch.int32), "speech": st[0].cpu(), "dur": d})
        if i % 50 == 0:
            log(f"토큰 {i}/{len(rows)}")
    torch.save(data, cache)
instruct = torch.tensor(fe.tokenizer.encode(INSTRUCT, allowed_special=fe.allowed_special), dtype=torch.int32)
log(f"[{vid}] 조각 {len(data)}개, {sum(x['dur'] for x in data) / 60:.1f}분")

random.seed(7)
random.shuffle(data)
n_val = max(8, len(data) // 20)
val, train = data[:n_val], data[n_val:]


def collate(items):
    return {
        "text_token": pad_sequence([x["text"] for x in items], batch_first=True),
        "text_token_len": torch.tensor([len(x["text"]) for x in items], dtype=torch.int32),
        "speech_token": pad_sequence([x["speech"] for x in items], batch_first=True),
        "speech_token_len": torch.tensor([len(x["speech"]) for x in items], dtype=torch.int32),
        "instruct_token": instruct.unsqueeze(0).repeat(len(items), 1),
        "instruct_token_len": torch.tensor([len(instruct)] * len(items), dtype=torch.int32),
    }


# 2. LoRA
for p in llm.parameters():
    p.requires_grad_(False)
layers = inject_lora(llm.llm.model, rank=a.rank, alpha=a.rank * 2, dropout=0.05)
params = [p for p in llm.parameters() if p.requires_grad]
llm.to(dev)
log(f"LoRA 층 {layers}개, 학습할 값 {sum(p.numel() for p in params) / 1e6:.1f}M")
opt = torch.optim.AdamW(params, lr=a.lr, weight_decay=0.0)
steps_total = a.epochs * math.ceil(len(train) / (a.batch * a.accum))
warm = max(10, steps_total // 20)
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / warm) * (0.5 * (1 + math.cos(math.pi * min(1.0, s / steps_total)))) * 0.9 + 0.1)


def run(items, train_mode):
    llm.train(train_mode)
    with torch.autocast("cuda", dtype=torch.bfloat16):
        r = llm(collate(items), dev)
    return r["loss"], r["acc"]


@torch.no_grad()
def evaluate():
    ls, acs = [], []
    for i in range(0, len(val), a.batch):
        loss, acc = run(val[i: i + a.batch], False)
        ls.append(loss.item())
        acs.append(float(acc))
    return sum(ls) / len(ls), sum(acs) / len(acs)


v0, acc0 = evaluate()
log(f"시작 전 검증: 손실 {v0:.3f} 정확도 {acc0:.3f}")
best = v0
step = 0
t0 = time.time()
for ep in range(1, a.epochs + 1):
    # 길이가 비슷한 것끼리 묶어 패딩 낭비를 줄인다(묶음 순서는 섞는다)
    random.shuffle(train)
    chunks = sorted(range(0, len(train), a.batch), key=lambda i: random.random())
    order = sorted(train, key=lambda x: x["dur"] + random.random() * 2)
    batches = [order[i: i + a.batch] for i in chunks]
    tl, n = 0.0, 0
    opt.zero_grad()
    for bi, b in enumerate(batches):
        loss, _ = run(b, True)
        (loss / a.accum).backward()
        tl += loss.item()
        n += 1
        if (bi + 1) % a.accum == 0 or bi == len(batches) - 1:
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            opt.step()
            sched.step()
            opt.zero_grad()
            step += 1
    vl, vacc = evaluate()
    mem = torch.cuda.max_memory_allocated() / 2**30
    log(f"ep{ep}: 학습 손실 {tl / n:.3f} | 검증 손실 {vl:.3f} 정확도 {vacc:.3f} | {(time.time() - t0) / 60:.1f}분 | 메모리 최대 {mem:.1f}GB")
    sd = lora_state(llm.llm.model)
    torch.save({"rank": a.rank, "alpha": a.rank * 2, "state": sd}, os.path.join(out, f"ep{ep}.pt"))
    if vl < best:
        best = vl
        torch.save({"rank": a.rank, "alpha": a.rank * 2, "state": sd, "epoch": ep}, os.path.join(out, "best.pt"))
        log(f"  → best (ep{ep})")
log("끝")

"""Qwen3-TTS 생성 속도 측정(같은 문장, 같은 체크포인트). 윈도우/도커 비교용.

    python qwen_bench.py <체크포인트 폴더> [sdpa|flash_attention_2] [compile]
"""

import sys
import time

import torch
from qwen_tts import Qwen3TTSModel

ck = sys.argv[1]
attn = sys.argv[2] if len(sys.argv) > 2 else "sdpa"
use_compile = "compile" in sys.argv[3:]
TESTS = ["벌써 새벽 두 시예요. 이제 그만 주무세요.", "메일이 세 통 왔고, 그중 하나는 답장이 필요해 보여요.", "좋아요, 그럼 그렇게 정리해 둘게요."]

tts = Qwen3TTSModel.from_pretrained(ck, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation=attn)
if use_compile:
    tts.model.talker = torch.compile(tts.model.talker, mode="reduce-overhead", dynamic=True)
spk = list(tts.model.config.talker_config.spk_id)[0]
tts.generate_custom_voice(text="안녕하세요, 반가워요.", speaker=spk, language="Korean", max_new_tokens=120)  # 예열(컴파일)
took = dur = 0.0
for t in TESTS:
    torch.cuda.synchronize()
    s = time.time()
    w, sr = tts.generate_custom_voice(text=t, speaker=spk, language="Korean", max_new_tokens=300)
    torch.cuda.synchronize()
    took += time.time() - s
    dur += len(w[0]) / sr
    print(f"  {time.time() - s:.1f}s → {len(w[0]) / sr:.1f}s 소리", flush=True)
print(f"[{attn}{' +compile' if use_compile else ''}] 만드는 데 {took:.1f}초 / 소리 {dur:.1f}초 → 속도 비율 {took / dur:.2f}", flush=True)

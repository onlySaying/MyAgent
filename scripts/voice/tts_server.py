"""노이·시안 목소리 서버(GPT-SoVITS). 노이·시안 서버(NestJS)가 문장을 보내면 wav로 돌려준다.

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/tts_server.py      (127.0.0.1:9880)

  POST /tts   {"voice": "noi"|"sian", "text": "..."}  → audio/wav
  GET  /health                                      → {"voices": ["noi", "sian"]}

- 두 목소리를 처음에 다 올려 둔다(목소리마다 TTS 하나. 8GB 그래픽카드에 둘이 들어간다). 바꿀 때마다 가중치를 다시 읽으면 1~2초씩 늦다
- 그래픽카드는 하나라서 한 번에 한 문장씩(Lock)
- 참고 음성·모델: ~/.myagent/voice/models/{id}/ (gpt.ckpt, sovits.pth, ref.json). 저장소 밖, 개인용
- 127.0.0.1에만 연다. 밖에서 직접 부르지 못하게(휴대폰은 노이·시안 서버를 거쳐 만든 파일만 받는다)
"""

import io
import re
import json
import os
import sys
import threading
import wave

SOVITS = r"C:\Dev\GPT-SoVITS"
# GPT-SoVITS의 가속 디코더가 CUDA Graph 작업자를 띄우면 GPU를 계속 붙잡아서, 문장 하나에 25초가 걸렸다(끄면 1.5초).
# 그래픽카드가 하나인 Windows에서는 끈다. GPT-SoVITS를 import하기 전에 정해야 한다
os.environ.setdefault("CUDAGraph", "0")
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
PORT = int(os.environ.get("TTS_PORT", "9880"))

os.chdir(SOVITS)
sys.path[:0] = [SOVITS, os.path.join(SOVITS, "GPT_SoVITS")]

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
import torchaudio  # noqa: E402


def _load(path, *args, **kwargs):
    # PyTorch 2.11의 torchaudio.load는 torchcodec(FFmpeg DLL 필요)을 거친다. 참고 음성 wav만 읽으면 되므로 soundfile로
    data, sr = sf.read(path, dtype="float32", always_2d=True)
    return torch.from_numpy(data.T.copy()), sr


torchaudio.load = _load

import uvicorn  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import Response  # noqa: E402
from pydantic import BaseModel  # noqa: E402
from TTS_infer_pack.TTS import TTS, TTS_Config  # noqa: E402

voices: dict[str, tuple[TTS, dict]] = {}
for vid in ("noi", "sian"):
    model = os.path.join(VOICE, "models", vid)
    if not os.path.exists(os.path.join(model, "ref.json")):
        print(f"[tts] {vid}: 모델 없음, 건너뜀")
        continue
    cfg = TTS_Config({"custom": {
        "device": "cuda", "is_half": True, "version": (open(os.path.join(model, "version"), encoding="utf-8").read().strip() if os.path.exists(os.path.join(model, "version")) else "v2"),
        "t2s_weights_path": os.path.join(model, "gpt.ckpt"),
        "vits_weights_path": os.path.join(model, "sovits.pth"),
        "bert_base_path": "GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large",
        "cnhuhbert_base_path": "GPT_SoVITS/pretrained_models/chinese-hubert-base",
    }})
    voices[vid] = (TTS(cfg), json.load(open(os.path.join(model, "ref.json"), encoding="utf-8")))
    print(f"[tts] {vid}: 준비됨")

lock = threading.Lock()
app = FastAPI()


class Req(BaseModel):
    voice: str
    text: str
    speed: float = 1.0
    top_k: int | None = None  # 낮을수록 또박또박(덜 흔들림), 높을수록 표현이 다양. 없으면 ref.json의 값(기본 15)
    temperature: float | None = None  # 없으면 ref.json의 값(기본 1.0)
    ref: int | None = None  # 시험용: ref.json "alts"의 몇 번째 참고 음성으로 읽을지(분위기 비교)


@app.get("/health")
def health():
    return {"voices": list(voices)}


@app.post("/tts")
def tts(req: Req):
    if req.voice not in voices:
        raise HTTPException(404, "unknown voice")
    text = req.text.strip()[:300]
    if not text:
        raise HTTPException(400, "empty")
    engine, ref = voices[req.voice]
    # 문장 끝(. ? ! …)에서만 나눈다. 한 덩어리로 주면 물음표에서 멈춰 뒤를 빼먹고,
    # 쉼표까지 나누면(cut5) "주인님," 같은 짧은 조각을 따로 읽어 "지니님"처럼 뭉개졌다
    text = re.sub(r"([.?!…~])\s+", r"\1\n", text)
    if req.ref is not None and 0 <= req.ref < len(ref.get("alts", [])):
        ref = {**ref, **ref["alts"][req.ref]}
    with lock:
        sr, audio = next(engine.run({
            "text": text, "text_lang": "ko",  # 한국어로 고정(auto면 한국어를 중국어로 판별해 엉뚱한 소리가 나왔다). ko 모드도 섞인 영어 단어는 읽는다
            "ref_audio_path": ref["wav"], "prompt_text": ref["text"], "prompt_lang": ref["lang"],
            "text_split_method": "cut0", "speed_factor": req.speed, "top_k": req.top_k or ref.get("top_k", 15), "top_p": 1.0, "temperature": req.temperature or ref.get("temperature", 1.0),
        }))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(np.asarray(audio, dtype=np.int16).tobytes())
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

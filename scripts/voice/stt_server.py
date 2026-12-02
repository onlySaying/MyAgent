"""마스코트용 받아쓰기 서버(Whisper, 이 PC 안에서만 돈다. 소리가 밖으로 나가지 않는다).

    C:\Dev\CosyVoice\.venv\Scripts\python.exe scripts/voice/stt_server.py      (127.0.0.1:9881)

  POST /stt   본문 = wav 파일 그대로(16kHz 모노 권장)   → {"text": "...", "quiet": 0.0~1.0}
  GET  /health                                          → {"model": "small", "device": "cuda"}

마스코트(VoiceInput.cs)가 말소리 한 토막을 보낼 때마다 글로 바꿔 준다. "노이야"·"시안아"를 잘 알아듣게 이름을 미리 알려 준다(initial_prompt).
소리가 없는데도 Whisper가 지어내는 글("시청해 주셔서 감사합니다" 등)은 버린다.
"""

import io
import os
import re

import librosa
import numpy as np
import soundfile as sf
import torch
import uvicorn
import whisper
from fastapi import FastAPI, HTTPException, Request

PORT = int(os.environ.get("STT_PORT", "9881"))
MODEL = os.environ.get("STT_MODEL", "small")
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
PROMPT = "노이야, 시안아."
# 조용한 소리에서 Whisper가 자주 지어내는 말
MADE_UP = re.compile(r"시청해\s?주셔서|구독|좋아요|다음 영상|MBC|KBS|자막|한글자막|감사합니다\.?$")

model = whisper.load_model(MODEL, device=DEVICE)
app = FastAPI()


@app.get("/health")
def health():
    return {"model": MODEL, "device": DEVICE}


@app.post("/stt")
async def stt(req: Request):
    raw = await req.body()
    if len(raw) < 1000:
        raise HTTPException(400, "empty audio")
    try:
        wav, sr = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"bad wav: {e}") from e
    wav = wav.mean(axis=1)
    if sr != 16000:
        wav = librosa.resample(wav, orig_sr=sr, target_sr=16000)
    peak = float(np.abs(wav).max()) if wav.size else 0.0
    if peak < 0.005:
        return {"text": "", "quiet": 1.0}
    wav = wav / max(peak, 1e-6) * 0.9  # 작게 말해도 알아듣게 크기를 맞춘다
    out = model.transcribe(
        wav, language="ko", initial_prompt=PROMPT, fp16=DEVICE == "cuda", temperature=0.0,
        condition_on_previous_text=False, no_speech_threshold=0.6, logprob_threshold=-1.0,
    )
    segs = out.get("segments") or []
    quiet = max((s["no_speech_prob"] for s in segs), default=1.0)
    sure = min((s["avg_logprob"] for s in segs), default=-9.0)
    text = (out.get("text") or "").strip()
    if not segs or quiet > 0.6 or sure < -1.0 or (MADE_UP.search(text) and len(text) < 24):
        text = ""
    return {"text": text, "quiet": round(float(quiet), 3)}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

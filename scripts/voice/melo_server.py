"""한국어 기본 목소리(MeloTTS) 서버. RVC 목소리 서버(rvc_server.py)가 부른다.

    C:\\Dev\\MeloTTS\\.venv\\Scripts\\python.exe scripts/voice/melo_server.py      (127.0.0.1:9881)

  POST /melo  {"text": "...", "speed": 1.0}  → audio/wav (44.1kHz)

MeloTTS는 옛 라이브러리 버전에 묶여 있어 RVC(Applio)와 같은 환경에 못 넣는다. 그래서 따로 띄운다. 한 문장 0.2~0.5초.
"""

import io
import os
import threading

import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from melo.api import TTS
from pydantic import BaseModel

PORT = int(os.environ.get("MELO_PORT", "9881"))
model = TTS(language="KR", device="cuda")
speaker = model.hps.data.spk2id["KR"]
lock = threading.Lock()
app = FastAPI()


class Req(BaseModel):
    text: str
    speed: float = 1.0


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/melo")
def melo(req: Req):
    text = req.text.strip()[:300]
    if not text:
        raise HTTPException(400, "empty")
    with lock:
        audio = model.tts_to_file(text, speaker, None, speed=req.speed, quiet=True)
    buf = io.BytesIO()
    sf.write(buf, audio, model.hps.data.sampling_rate, format="WAV")
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

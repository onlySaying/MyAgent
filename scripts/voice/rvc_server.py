"""노이·시안 목소리 서버(MeloTTS + RVC). 노이·시안 서버(TtsService)는 예전 GPT-SoVITS 서버와 같은 방식으로 부른다.

    C:\\Dev\\Applio\\.venv\\Scripts\\python.exe scripts/voice/rvc_server.py      (127.0.0.1:9880)

  POST /tts   {"voice": "noi"|"sian", "text": "...", "speed"?, "pitch"?}  → audio/wav
  GET  /health                                                        → {"voices": [...]}

한 문장을 이렇게 만든다:
  1. 한국어 기본 목소리(MeloTTS, melo_server.py :9881)가 읽는다 → 발음·억양은 자연스러운 한국어
  2. RVC가 그 소리의 음색만 노이·시안으로 바꾼다(Applio 파이프라인, 모델은 처음에 한 번만 올려 둔다)
일본어·영어 녹음으로 학습한 GPT-SoVITS는 한국어가 "외국인이 읽는" 소리였다. RVC는 음색만 배우니 그 문제가 없다.

목소리마다 설정: ~/.myagent/voice/rvc/{id}/config.json  {"pitch": 반음, "index_rate", "protect", "speed"}
"""

import io
import json
import os
import sys
import threading
import urllib.request

APPLIO = r"C:\Dev\Applio"
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
PORT = int(os.environ.get("TTS_PORT", "9880"))
MELO = os.environ.get("MELO_URL", "http://127.0.0.1:9881")
DEFAULTS = {"pitch": 0, "index_rate": 0.6, "protect": 0.33, "speed": 1.0}

os.chdir(APPLIO)
sys.path.insert(0, APPLIO)

import librosa  # noqa: E402
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import Response  # noqa: E402
from pydantic import BaseModel  # noqa: E402
from rvc.infer.infer import VoiceConverter  # noqa: E402


class Voice:
    def __init__(self, vid: str):
        d = os.path.join(VOICE, "rvc", vid)
        self.model = os.path.join(d, "model.pth")
        self.index = os.path.join(d, "model.index") if os.path.exists(os.path.join(d, "model.index")) else ""
        cfg_path = os.path.join(d, "config.json")
        self.cfg = {**DEFAULTS, **(json.load(open(cfg_path, encoding="utf-8")) if os.path.exists(cfg_path) else {})}
        self.vc = VoiceConverter()
        self.vc.get_vc(self.model, 0)
        self.vc.load_hubert("contentvec")

    def convert(self, audio16k: np.ndarray, pitch: int, index_rate: float, protect: float) -> tuple[int, np.ndarray]:
        out = self.vc.vc.pipeline(
            model=self.vc.hubert_model, net_g=self.vc.net_g, sid=0, audio=audio16k, pitch=pitch, f0_method="rmvpe",
            file_index=self.index, index_rate=index_rate, pitch_guidance=self.vc.use_f0, volume_envelope=1.0,
            version=self.vc.version, protect=protect, f0_autotune=False, f0_autotune_strength=1.0,
            proposed_pitch=False, proposed_pitch_threshold=155.0,
        )
        return self.vc.tgt_sr, out


voices: dict[str, Voice] = {}
for vid in ("noi", "sian"):
    if os.path.exists(os.path.join(VOICE, "rvc", vid, "model.pth")):
        voices[vid] = Voice(vid)
        print(f"[rvc] {vid}: 준비됨 {voices[vid].cfg}", flush=True)
    else:
        print(f"[rvc] {vid}: 모델 없음, 건너뜀", flush=True)

lock = threading.Lock()
app = FastAPI()


class Req(BaseModel):
    voice: str
    text: str
    speed: float | None = None
    pitch: int | None = None
    index_rate: float | None = None  # 시험용(비교 샘플). 보통은 config.json 값
    protect: float | None = None


def melo(text: str, speed: float) -> tuple[np.ndarray, int]:
    req = urllib.request.Request(f"{MELO}/melo", data=json.dumps({"text": text, "speed": speed}).encode("utf-8"), headers={"content-type": "application/json"})
    data, sr = sf.read(io.BytesIO(urllib.request.urlopen(req, timeout=30).read()), dtype="float32")
    return data, sr


@app.get("/health")
def health():
    return {"voices": list(voices)}


@app.post("/tts")
def tts(req: Req):
    v = voices.get(req.voice)
    if not v:
        raise HTTPException(404, "unknown voice")
    text = req.text.strip()[:300]
    if not text:
        raise HTTPException(400, "empty")
    base, sr = melo(text, req.speed if req.speed is not None else v.cfg["speed"])
    audio16k = librosa.resample(base, orig_sr=sr, target_sr=16000)
    peak = np.abs(audio16k).max() / 0.95
    if peak > 1:
        audio16k = audio16k / peak
    with lock:
        out_sr, out = v.convert(
            audio16k,
            req.pitch if req.pitch is not None else v.cfg["pitch"],
            req.index_rate if req.index_rate is not None else v.cfg["index_rate"],
            req.protect if req.protect is not None else v.cfg["protect"],
        )
    buf = io.BytesIO()
    sf.write(buf, out, out_sr, format="WAV")
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

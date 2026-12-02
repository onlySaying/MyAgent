"""노이·시안 목소리 서버(CosyVoice3). GPT-SoVITS 서버(tts_server.py)와 같은 주소·같은 방식이라 노이·시안 서버(TtsService)는 그대로 부른다.

    C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe scripts/voice/cosy_server.py      (127.0.0.1:9880)

  POST /tts   {"voice": "noi"|"sian", "text": "...", "speed"?, "ref"?}  → audio/wav (24kHz)
  GET  /health                                                         → {"voices": [...], "engine": "cosyvoice3"}

학습 없이 참고 음성(몇 초짜리 원래 녹음)만 보고 그 목소리·말투로 한국어를 읽는다(언어 넘나들기 방식이 발음이 가장 정확했다).
GPT-SoVITS는 바탕 모델이 중국어 위주라 한국어에 성조 같은 높낮이가 남았다. CosyVoice3는 한국어를 따로 학습한 모델이다.

참고 음성: ~/.myagent/voice/models/{id}/ref.json 의 alts(첫 번째가 기본). 파일이 없으면 그 목소리는 건너뛴다.
속도: RTX 3060 Ti에서 한 문장 2~4초(GPT-SoVITS보다 느리다). 문장은 TtsService가 나눠서 보낸다.
"""

import io
import json
import os
import sys
import threading

COSY = r"C:\Dev\CosyVoice"
os.chdir(COSY)
sys.path.insert(0, COSY)
sys.path.insert(0, os.path.join(COSY, "third_party", "Matcha-TTS"))

import librosa  # noqa: E402
import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
import uvicorn  # noqa: E402
from cosyvoice.cli.cosyvoice import AutoModel  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import Response  # noqa: E402
from pydantic import BaseModel  # noqa: E402

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
PORT = int(os.environ.get("TTS_PORT", "9880"))
# 노이·시안 + 새로 만드는 중인 목소리(sian2 등, 비교용). models/{id}/ref.json이 있는 것만
VOICES = [v for v in ("noi", "sian", "sian2", "acriil", "noi_kss") if os.path.exists(os.path.join(VOICE, "models", v, "ref.json"))] or ["noi", "sian"]
PROMPT = "You are a helpful assistant.<|endofprompt|>"

model = AutoModel(model_dir="pretrained_models/Fun-CosyVoice3-0.5B")  # fp16은 빨라지지 않아서 쓰지 않는다
SR = model.sample_rate
lock = threading.Lock()

# 미세조정한 말투(LoRA, cosy_finetune.py): models/{id}/lora/best.pt 가 있으면 그 목소리를 말할 때만 끼운다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cosy_lora import add_adapter, inject_lora, set_adapter  # noqa: E402

QWEN = model.model.llm.llm.model
loras: set[str] = set()


def load_loras():
    set_adapter(QWEN, None)  # 합쳐 둔 목소리를 먼저 뺀다(어댑터 값을 바꾸기 전에)
    loras.clear()
    for vid in VOICES:
        p = os.path.join(VOICE, "models", vid, "lora", os.environ.get(f"LORA_{vid.upper()}", "best.pt"))
        if not os.path.exists(p):
            continue
        ck = torch.load(p, map_location="cpu")
        if not any(True for _ in QWEN.modules() if type(_).__name__ == "LoraLinear"):
            inject_lora(QWEN, rank=ck["rank"], alpha=ck["alpha"])
            QWEN.to(next(model.model.llm.parameters()).device)
        add_adapter(QWEN, vid, ck["state"])
        loras.add(vid)
        print(f"[cosy] {vid}: 미세조정 말투 {os.path.basename(p)}", flush=True)
    set_adapter(QWEN, None)


load_loras()


styles: dict[str, dict] = {}  # 목소리마다 기본 말투: {"pitch": 반음, "instruct": "말투 지시"} (ref.json)
# 감정별 참고 음성(ref.json "emotions", scripts/voice/emotion_bank.py가 고른다): {voice: {emotion: [ref...]}}
# 참고 음성을 따라 하는 모델은 감정도 참고 음성에서 가져오므로, 문장 감정에 맞는 참고 음성으로 읽는다
emo_refs: dict[str, dict[str, list[dict]]] = {}


def load_refs() -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for vid in VOICES:
        p = os.path.join(VOICE, "models", vid, "ref.json")
        if not os.path.exists(p):
            continue
        j = json.load(open(p, encoding="utf-8"))
        alts = [a for a in (j.get("alts") or [{"wav": j["wav"], "text": j["text"]}]) if os.path.exists(a["wav"])]
        styles[vid] = {"pitch": float(j.get("pitch", 0)), "instruct": j.get("instruct") or ""}
        if alts:
            # 참고 음성 분석(특징·토큰·화자 임베딩)은 처음 한 번만 해 둔다. 전에는 문장마다 다시 해서 2~3초씩 더 걸렸다(문장 사이 텀)
            for i, a in enumerate(alts):
                a["spk"] = f"{vid}:{i}"
                model.add_zero_shot_spk("", a["wav"], a["spk"])
            out[vid] = alts
            print(f"[cosy] {vid}: 참고 음성 {len(alts)}개, 기본 \"{alts[0]['text']}\"", flush=True)
            emo_refs[vid] = {}
            for emo, lst in (j.get("emotions") or {}).items():
                ok = [dict(a) for a in lst if os.path.exists(a["wav"])]
                for i, a in enumerate(ok):
                    a["spk"] = f"{vid}:{emo}:{i}"
                    model.add_zero_shot_spk("", a["wav"], a["spk"])
                if ok:
                    emo_refs[vid][emo] = ok
            if emo_refs[vid]:
                print(f"[cosy] {vid}: 감정별 참고 음성 {', '.join(f'{k} {len(v)}' for k, v in emo_refs[vid].items())}", flush=True)
        else:
            print(f"[cosy] {vid}: 참고 음성 파일이 없어 건너뜀", flush=True)
    return out


refs = load_refs()
app = FastAPI()


class Req(BaseModel):
    voice: str
    text: str
    speed: float = 1.0
    ref: int | None = None
    pitch: float | None = None  # 반음. 음수면 낮게(예: -3). 없으면 ref.json의 pitch
    instruct: str | None = None  # 말투 지시(예: "Speak in a low, calm, cool voice."). 없으면 ref.json의 instruct
    lora: bool = True  # 미세조정 말투를 쓸지(비교용으로 끌 수 있다)
    emotion: str | None = None  # calm happy sad angry surprised. 그 감정의 참고 음성으로 읽는다(없으면 기본)
    ref_wav: str | None = None  # 시험용: 이 파일을 참고 음성으로(분석 캐시 없이, 조금 느림)
    ref_text: str | None = None


@app.get("/health")
def health():
    return {"voices": list(refs), "engine": "cosyvoice3", "lora": sorted(loras), "emotions": {k: sorted(v) for k, v in emo_refs.items()}}


@app.post("/reload")
def reload():
    # 참고 음성(ref.json)을 바꾼 뒤 서버를 다시 켜지 않고 반영
    global refs
    refs = load_refs()
    with lock:
        load_loras()
    return {"voices": list(refs), "lora": sorted(loras)}


@app.post("/tts")
def tts(req: Req):
    alts = refs.get(req.voice)
    if not alts:
        raise HTTPException(404, "unknown voice")
    text = req.text.strip()[:300]
    if not text:
        raise HTTPException(400, "empty")
    ref = alts[req.ref] if req.ref is not None and 0 <= req.ref < len(alts) else alts[0]
    if req.ref is None and req.emotion and req.emotion != "calm":
        bank = emo_refs.get(req.voice, {}).get(req.emotion)
        if bank:
            ref = bank[0]
    st = styles.get(req.voice, {})
    pitch = req.pitch if req.pitch is not None else st.get("pitch", 0)
    instruct = req.instruct if req.instruct is not None else st.get("instruct", "")
    audio = None
    with lock:
        set_adapter(QWEN, req.voice if req.lora and req.voice in loras else None)
        for _ in range(3):  # 아주 짧은 문장에서 가끔 소리를 거의 안 만들고 끝나 오류가 난다 → 다시
            try:
                if instruct:  # 말투 지시가 있으면 instruct 방식(목소리는 참고 음성, 말투는 지시대로)
                    gen = model.inference_instruct2(text, f"You are a helpful assistant. {instruct}<|endofprompt|>", ref["wav"], stream=False, speed=req.speed)
                elif req.ref_wav:
                    gen = model.inference_cross_lingual(PROMPT + text, req.ref_wav, stream=False, speed=req.speed)
                else:
                    gen = model.inference_cross_lingual(PROMPT + text, ref["wav"], zero_shot_spk_id=ref["spk"], stream=False, speed=req.speed)
                audio = np.concatenate([j["tts_speech"].squeeze(0).cpu().numpy() for j in gen])
                break
            except RuntimeError as e:
                print(f"[cosy] 다시 시도: {e}", flush=True)
    if audio is None:
        raise HTTPException(500, "synthesis failed")
    if pitch:  # 음 높낮이만 바꾼다(빠르기는 그대로)
        audio = librosa.effects.pitch_shift(audio.astype(np.float32), sr=SR, n_steps=pitch)
    buf = io.BytesIO()
    sf.write(buf, audio, SR, format="WAV")
    return Response(buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

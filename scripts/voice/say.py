"""학습한 목소리로 말하게 해 본다(시험용). train.py 다음에 돌린다.

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/say.py sian "안녕, 주인님." ["두 번째 문장" ...]

- 참고 음성: 학습 조각 중 4~9초짜리 하나를 골라 ~/.myagent/voice/models/{id}/ref.json에 적어 둔다(다음부터 같은 것)
  GPT-SoVITS는 참고 음성의 말투·감정을 따라 하므로, 마음에 드는 조각으로 바꾸면 분위기가 바뀐다
- 결과: ~/.myagent/voice/samples/{id}/01.wav …
"""

import json
import os
import sys
import wave

SOVITS = r"C:\Dev\GPT-SoVITS"
# GPT-SoVITS의 가속 디코더가 CUDA Graph 작업자를 띄우면 GPU를 계속 붙잡아서, 문장 하나에 25초가 걸렸다(끄면 1.5초).
# 그래픽카드가 하나인 Windows에서는 끈다. GPT-SoVITS를 import하기 전에 정해야 한다
os.environ.setdefault("CUDAGraph", "0")
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")


def pick_ref(voice_id: str) -> dict:
    model = os.path.join(VOICE, "models", voice_id)
    path = os.path.join(model, "ref.json")
    if os.path.exists(path):
        return json.load(open(path, encoding="utf-8"))
    best = None
    for line in open(os.path.join(VOICE, "work", voice_id, f"{voice_id}.list"), encoding="utf-8"):
        wav, _, lang, text = line.rstrip("\n").split("|", 3)
        with wave.open(wav) as w:
            sec = w.getnframes() / w.getframerate()
        if 4 <= sec <= 9 and len(text) >= 8:
            score = -abs(sec - 6.5)  # 6~7초 근처가 가장 무난하다
            if best is None or score > best[0]:
                best = (score, {"wav": wav, "text": text, "lang": lang.lower()})
    if best is None:
        raise SystemExit("4~9초짜리 참고 음성을 찾지 못했습니다")
    json.dump(best[1], open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return best[1]


def main() -> None:
    voice_id, texts = sys.argv[1], sys.argv[2:]
    model = os.path.join(VOICE, "models", voice_id)
    ref = pick_ref(voice_id)
    os.chdir(SOVITS)
    sys.path[:0] = [SOVITS, os.path.join(SOVITS, "GPT_SoVITS")]
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio

    # PyTorch 2.11의 torchaudio.load는 torchcodec을 거치는데, Windows에서는 FFmpeg 공유 DLL이 없으면 못 연다.
    # 참고 음성(wav)만 읽으면 되므로 soundfile로 대신한다
    def _load(path, *args, **kwargs):
        data, sr = sf.read(path, dtype="float32", always_2d=True)
        return torch.from_numpy(data.T.copy()), sr

    torchaudio.load = _load
    from TTS_infer_pack.TTS import TTS, TTS_Config

    cfg = TTS_Config({"custom": {
        "device": "cuda", "is_half": True, "version": "v2",
        "t2s_weights_path": os.path.join(model, "gpt.ckpt"),
        "vits_weights_path": os.path.join(model, "sovits.pth"),
        "bert_base_path": "GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large",
        "cnhuhbert_base_path": "GPT_SoVITS/pretrained_models/chinese-hubert-base",
    }})
    tts = TTS(cfg)
    out = os.path.join(VOICE, "samples", voice_id)
    os.makedirs(out, exist_ok=True)
    for i, text in enumerate(texts, 1):
        sr, audio = next(tts.run({
            "text": text, "text_lang": "ko",
            "ref_audio_path": ref["wav"], "prompt_text": ref["text"], "prompt_lang": ref["lang"],
            "text_split_method": "cut5", "speed_factor": 1.0, "top_k": 15, "top_p": 1.0, "temperature": 1.0,
        }))
        path = os.path.join(out, f"{i:02d}.wav")
        with wave.open(path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(np.asarray(audio, dtype=np.int16).tobytes())
        print(f"{path}  ({len(audio) / sr:.1f}초)  {text}")


if __name__ == "__main__":
    main()

# Qwen3-TTS를 리눅스(WSL2 위 Docker)에서 돌려 속도를 재기 위한 이미지.
# 윈도우에서는 flash-attn·torch.compile(triton)을 쓸 수 없어 한 문장 만드는 데 소리 길이의 3.3배가 걸렸다.
#   docker build -t myagent-qwen scripts/voice/docker/qwen
FROM pytorch/pytorch:2.7.1-cuda12.6-cudnn9-runtime

ENV DEBIAN_FRONTEND=noninteractive PYTHONUTF8=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends sox libsndfile1 git && rm -rf /var/lib/apt/lists/*

RUN pip install "transformers==4.57.3" "accelerate==1.12.0" librosa soundfile sox onnxruntime einops
# flash-attn: 미리 빌드된 파일(직접 빌드는 몇 시간 걸린다)
RUN pip install https://github.com/Dao-AILab/flash-attention/releases/download/v2.8.3/flash_attn-2.8.3+cu12torch2.7cxx11abiTRUE-cp311-cp311-linux_x86_64.whl \
 || pip install https://github.com/Dao-AILab/flash-attention/releases/download/v2.8.3/flash_attn-2.8.3+cu12torch2.7cxx11abiFALSE-cp311-cp311-linux_x86_64.whl

WORKDIR /work

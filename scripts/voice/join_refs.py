"""짧은 조각 여러 개를 이어 긴 참고 음성 하나로 만든다(CosyVoice는 10~15초짜리 참고 음성이 더 안정적이다).

    python join_refs.py <출력.wav> <조각1.wav> <조각2.wav> ...
조각 사이에 0.3초 쉼을 넣고 32kHz 모노로 맞춘다.
"""

import sys

import librosa
import numpy as np
import soundfile as sf

out, parts = sys.argv[1], sys.argv[2:]
gap = np.zeros(int(32000 * 0.3), dtype=np.float32)
chunks = []
for p in parts:
    y, _ = librosa.load(p, sr=32000, mono=True)
    chunks += [y, gap]
y = np.concatenate(chunks[:-1])
y = y / max(1e-6, np.abs(y).max()) * 0.9
sf.write(out, y, 32000)
print(f"{out}: {len(y) / 32000:.1f}초")

"""잔향(방 울림) 제거. UVR5 DeEcho 모델(GPT-SoVITS에 들어 있음)로 wav 파일·폴더를 처리한다.

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/dereverb.py <입력 wav 또는 폴더> <출력 폴더> [--model DeReverb|Aggressive|Normal]

학습 데이터에 방 울림이 있으면 학습한 목소리도 울린다. 참고 음성에 울림이 있으면 더 그렇다(GPT-SoVITS는 참고 음성의 녹음 상태를 따라간다).
출력: <출력 폴더>/<원래 이름>.wav (울림을 뺀 목소리, 32kHz 모노로 맞춰 둔다)
"""

import argparse
import glob
import os
import shutil
import subprocess
import sys
import tempfile

SOVITS = r"C:\Dev\GPT-SoVITS"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("out")
    ap.add_argument("--model", choices=["DeReverb", "Aggressive", "Normal"], default="DeReverb")
    a = ap.parse_args()
    files = sorted(glob.glob(os.path.join(a.src, "*.wav"))) if os.path.isdir(a.src) else [a.src]
    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)

    sys.path[:0] = [SOVITS, os.path.join(SOVITS, "tools", "uvr5")]
    os.chdir(SOVITS)
    from vr import AudioPreDeEcho

    name = {"DeReverb": "VR-DeEchoDeReverb", "Aggressive": "VR-DeEchoAggressive", "Normal": "VR-DeEchoNormal"}[a.model]
    pre = AudioPreDeEcho(agg=10, model_path=os.path.join(SOVITS, "tools", "uvr5", "uvr5_weights", f"{name}.pth"), device="cuda", is_half=True)
    ffmpeg = os.path.join(SOVITS, "ffmpeg.exe")
    with tempfile.TemporaryDirectory() as tmp:
        for f in files:
            base = os.path.splitext(os.path.basename(f))[0]
            dst = os.path.join(out, base + ".wav")
            if os.path.exists(dst):  # 이어서 돌릴 때 이미 한 것은 건너뛴다
                continue
            st = os.path.join(tmp, base + ".wav")
            subprocess.run([ffmpeg, "-v", "error", "-y", "-i", f, "-ac", "2", "-ar", "44100", st], check=True)  # UVR은 44.1kHz 스테레오를 받는다
            voc, ins = os.path.join(tmp, "voc"), os.path.join(tmp, "ins")
            try:
                pre._path_audio_(st, ins, voc, "wav", False)
                made = glob.glob(os.path.join(voc, "*.wav"))
            except Exception as e:  # 아주 드물게 계산이 깨진다(NaN). 그 조각은 원본을 그대로 쓴다(목록이 어긋나지 않게)
                print(f"  잔향 제거 실패, 원본 사용: {base} ({e})", flush=True)
                made = [st]
            if not made:
                made = [st]
            subprocess.run([ffmpeg, "-v", "error", "-y", "-i", made[0], "-ac", "1", "-ar", "32000", dst], check=True)
            shutil.rmtree(voc, ignore_errors=True)
            shutil.rmtree(ins, ignore_errors=True)
            os.remove(st)
            print(f"  {base}", flush=True)
    print(f"완료: {len(files)}개 → {out}")


if __name__ == "__main__":
    main()

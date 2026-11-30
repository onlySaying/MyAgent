"""노이·시안 목소리 학습 데이터 준비 (GPT-SoVITS 전처리를 명령 한 줄로).

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/prepare.py sian [--skip-uvr]

  1. 배경음 분리: raw/{id}/의 녹음에서 목소리만(UVR5 HP5_only_main_vocal). 파일 이름에 "song"·"노래"가 있으면 뺀다
  2. 자르기: 쉬는 곳에서 2~10초 조각으로(GPT-SoVITS slice_audio, 32kHz)
  3. 정리: 1초 미만은 버리고, 전체 몇 분인지 센다
  4. 받아쓰기: Faster Whisper large-v3, 언어 자동(처음 한 번 모델 약 3GB를 받는다)

녹음·결과는 저장소 밖 ~/.myagent/voice/ 에만 둔다(개인용 음성, 배포·커밋 금지).
  raw/{id}/          넣은 녹음
  work/{id}/vocals/  배경음을 뺀 목소리
  work/{id}/sliced/  자른 조각
  work/{id}/{id}.list  받아쓰기 결과(경로|이름|언어|글)
"""

import argparse
import os
import shutil
import subprocess
import sys
import wave

SOVITS = r"C:\Dev\GPT-SoVITS"
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
SKIP_WORDS = ("song", "노래", "sing")


def run_uvr(src_dir: str, out_dir: str) -> None:
    sys.path[:0] = [SOVITS, os.path.join(SOVITS, "tools", "uvr5")]
    os.chdir(SOVITS)
    import torch
    from vr import AudioPre

    os.makedirs(out_dir, exist_ok=True)
    ins_dir = os.path.join(os.path.dirname(out_dir), "instrument")
    pre = AudioPre(agg=10, model_path=os.path.join(SOVITS, "tools", "uvr5", "uvr5_weights", "HP5_only_main_vocal.pth"), device="cuda", is_half=True)
    for name in sorted(os.listdir(src_dir)):
        path = os.path.join(src_dir, name)
        if not os.path.isfile(path):
            continue
        if any(w in name.lower() for w in SKIP_WORDS):
            print(f"  건너뜀(노래): {name}")
            continue
        # UVR은 44.1kHz 스테레오를 받는다. 아니면 ffmpeg로 맞춘다
        tmp = os.path.join(os.path.dirname(out_dir), "_in_" + os.path.splitext(name)[0] + ".wav")
        subprocess.run([os.path.join(SOVITS, "ffmpeg.exe"), "-v", "error", "-y", "-i", path, "-vn", "-ac", "2", "-ar", "44100", tmp], check=True)
        print(f"  배경음 분리: {name}")
        pre._path_audio_(tmp, ins_dir, out_dir, "wav", False)
        os.remove(tmp)
    del pre
    torch.cuda.empty_cache()


def run_slice(in_dir: str, out_dir: str) -> None:
    # slice_audio.py는 import하면 바로 명령줄로 돈다. 그래서 따로 실행한다
    if os.path.isdir(out_dir):
        shutil.rmtree(out_dir)
    py = os.path.join(SOVITS, ".venv", "Scripts", "python.exe")
    env = dict(os.environ, PATH=SOVITS + os.pathsep + os.environ.get("PATH", ""))
    # WebUI 기본값: 소리 -34dB 아래를 쉬는 곳으로, 조각 최소 4초, 쉬는 곳 최소 0.3초, hop 10ms, 남기는 침묵 0.5초
    args = [in_dir, out_dir, "-34", "4000", "300", "10", "500", "0.9", "0.25", "0", "1"]
    subprocess.run([py, os.path.join("tools", "slice_audio.py"), *args], cwd=SOVITS, env=env, check=True)


def tidy(sliced: str) -> float:
    total = 0.0
    dropped = 0
    for name in sorted(os.listdir(sliced)):
        path = os.path.join(sliced, name)
        with wave.open(path) as w:
            sec = w.getnframes() / w.getframerate()
        if sec < 1.0:
            os.remove(path)
            dropped += 1
        else:
            total += sec
    kept = len(os.listdir(sliced))
    print(f"  조각 {kept}개, 합계 {total / 60:.1f}분 (1초 미만 {dropped}개 버림)")
    return total


def run_asr(sliced: str, out_dir: str) -> str:
    py = os.path.join(SOVITS, ".venv", "Scripts", "python.exe")
    env = dict(os.environ, PATH=SOVITS + os.pathsep + os.environ.get("PATH", ""))
    subprocess.run([py, os.path.join("tools", "asr", "fasterwhisper_asr.py"), "-i", sliced, "-o", out_dir, "-s", "large-v3", "-l", "auto", "-p", "float16"], cwd=SOVITS, env=env, check=True)
    return os.path.join(out_dir, os.path.basename(sliced) + ".list")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("id", choices=["noi", "sian"])
    ap.add_argument("--skip-uvr", action="store_true", help="배경음이 없는 깨끗한 녹음이면 분리를 건너뛴다")
    ap.add_argument("--start", choices=["uvr", "slice", "asr"], default="uvr", help="중간부터 다시(앞 단계 결과를 그대로 쓴다)")
    a = ap.parse_args()

    raw = os.path.join(VOICE, "raw", a.id)
    work = os.path.join(VOICE, "work", a.id)
    vocals = os.path.join(work, "vocals")
    sliced = os.path.join(work, "sliced")
    os.makedirs(work, exist_ok=True)

    print("[1/4] 배경음 분리")
    if a.start != "uvr":
        print("  앞 단계 결과를 그대로 씀")
    elif a.skip_uvr:
        os.makedirs(vocals, exist_ok=True)
        for name in os.listdir(raw):
            if not any(w in name.lower() for w in SKIP_WORDS):
                shutil.copy(os.path.join(raw, name), vocals)
    else:
        run_uvr(raw, vocals)
    if a.start in ("uvr", "slice"):
        print("[2/4] 자르기")
        run_slice(vocals, sliced)
        print("[3/4] 정리")
    tidy(sliced)
    print("[4/4] 받아쓰기")
    out = run_asr(sliced, work)
    # 받아쓰기 목록의 이름 칸을 캐릭터 id로
    lines = [l.rstrip("\n").split("|") for l in open(out, encoding="utf-8") if l.strip()]
    with open(os.path.join(work, f"{a.id}.list"), "w", encoding="utf-8") as f:
        for p in lines:
            if len(p) >= 4 and p[3].strip():
                f.write(f"{p[0]}|{a.id}|{p[2]}|{p[3].strip()}\n")
    print(f"완료: {os.path.join(work, a.id + '.list')}")


if __name__ == "__main__":
    main()

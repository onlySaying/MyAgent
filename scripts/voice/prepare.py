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
import re
import shutil
import subprocess
import sys
import wave

SOVITS = r"C:\Dev\GPT-SoVITS"
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
SKIP_WORDS = ("song", "노래", "sing")


def run_uvr(src_dir: str, out_dir: str, sep: str = "hp5") -> None:
    sys.path[:0] = [SOVITS, os.path.join(SOVITS, "tools", "uvr5")]
    os.chdir(SOVITS)
    import torch
    from vr import AudioPre

    os.makedirs(out_dir, exist_ok=True)
    ins_dir = os.path.join(os.path.dirname(out_dir), "instrument")
    weights = os.path.join(SOVITS, "tools", "uvr5", "uvr5_weights")
    if sep == "roformer":
        # BS-Roformer: 느리지만 훨씬 깨끗하다. 배경음악이 목소리만큼 큰 녹음에서 HP5는 잔여물이 남아 학습한 목소리가 지지직거렸다
        from bsroformer import Roformer_Loader

        ckpt = os.path.join(weights, "model_bs_roformer_ep_317_sdr_12.9755.ckpt")
        loader = Roformer_Loader(model_path=ckpt, config_path=ckpt[:-5] + ".yaml", device="cuda", is_half=True)

        class _Pre:  # VR(AudioPre)와 같은 모양으로: (입력, 배경 폴더, 목소리 폴더)
            def _path_audio_(self, inp, ins, voc, fmt, _hp3=False):
                loader._path_audio_(inp, ins, voc, fmt)

        pre = _Pre()
    else:
        pre = AudioPre(agg=10, model_path=os.path.join(weights, "HP5_only_main_vocal.pth"), device="cuda", is_half=True)
    for name in sorted(os.listdir(src_dir)):
        path = os.path.join(src_dir, name)
        if not os.path.isfile(path):
            continue
        if any(w in name.lower() for w in SKIP_WORDS):
            print(f"  건너뜀(노래): {name}")
            continue
        # UVR은 파일 전체를 메모리에 올린다(3시간 반이면 11.7GB가 필요해 실패했다). 10분 조각으로 나눠서 한다.
        # 아주 긴 녹음(방송)은 학습에 25분 정도만 쓰므로 전부 할 필요가 없다. 전체에 고르게 퍼진 조각 몇 개만
        dur = probe_seconds(path)
        starts = [s * CHUNK for s in range(max(1, int(dur // CHUNK) + (1 if dur % CHUNK > 30 else 0)))]
        if len(starts) > LONG_CHUNKS:
            starts = [starts[round(i * (len(starts) - 1) / (LONG_CHUNKS - 1))] for i in range(LONG_CHUNKS)]
            print(f"  {name}: {dur / 3600:.1f}시간 → 고르게 {CHUNK // 60}분 조각 {LONG_CHUNKS}개만")
        for k, st in enumerate(starts):
            # UVR은 44.1kHz 스테레오를 받는다
            tmp = os.path.join(os.path.dirname(out_dir), f"_in_{os.path.splitext(name)[0]}_{k:02d}.wav")
            subprocess.run([os.path.join(SOVITS, "ffmpeg.exe"), "-v", "error", "-y", "-ss", str(st), "-t", str(CHUNK), "-i", path, "-vn", "-ac", "2", "-ar", "44100", tmp], check=True)
            print(f"  배경음 분리: {name} [{st // 60:.0f}분~]", flush=True)
            pre._path_audio_(tmp, ins_dir, out_dir, "wav", False)
            os.remove(tmp)
    del pre
    torch.cuda.empty_cache()


CHUNK = 300  # 초. 조각이 길수록 배경음 분리의 메모리가 커진다(10분 조각에서 약 7GB를 잡았다)
LONG_CHUNKS = 16  # 아주 긴 녹음에서 쓸 5분 조각 수(80분 → 정리 후 학습용 25분을 고르기에 충분)


def probe_seconds(path: str) -> float:
    out = subprocess.run([os.path.join(SOVITS, "ffprobe.exe"), "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path], capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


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
    ap.add_argument("id")  # noi, sian, 또는 새 목소리를 따로 만들 때 sian2 같은 이름
    ap.add_argument("--skip-uvr", action="store_true", help="배경음이 없는 깨끗한 녹음이면 분리를 건너뛴다")
    ap.add_argument("--start", choices=["uvr", "slice", "asr"], default="uvr", help="중간부터 다시(앞 단계 결과를 그대로 쓴다)")
    ap.add_argument("--max-minutes", type=float, default=25, help="학습에 쓸 최대 분량(넘으면 전체에서 고르게 뽑는다)")
    ap.add_argument("--sep", choices=["hp5", "roformer"], default="hp5", help="배경음 분리 모델. roformer: 느리지만 깨끗(배경음악이 큰 녹음)")
    ap.add_argument("--uvr-worker", action="store_true", help=argparse.SUPPRESS)
    a = ap.parse_args()

    raw = os.path.join(VOICE, "raw", a.id)
    work = os.path.join(VOICE, "work", a.id)
    vocals = os.path.join(work, "vocals")
    sliced = os.path.join(work, "sliced")
    os.makedirs(work, exist_ok=True)
    if a.uvr_worker:
        run_uvr(raw, vocals, a.sep)
        return

    print("[1/4] 배경음 분리")
    if a.start != "uvr":
        print("  앞 단계 결과를 그대로 씀")
    elif a.skip_uvr:
        os.makedirs(vocals, exist_ok=True)
        for name in os.listdir(raw):
            if not any(w in name.lower() for w in SKIP_WORDS):
                shutil.copy(os.path.join(raw, name), vocals)
    else:
        # 배경음 분리는 따로 프로세스로: 끝나면 모델·버퍼 메모리가 바로 반환된다(같은 프로세스에서 하면 받아쓰기 내내 7GB를 쥐고 있었다)
        subprocess.run([sys.executable, os.path.abspath(__file__), a.id, "--uvr-worker", "--sep", a.sep], check=True)
    if a.start in ("uvr", "slice"):
        print("[2/4] 자르기")
        run_slice(vocals, sliced)
        print("[3/4] 정리")
    tidy(sliced)
    print("[4/4] 받아쓰기")
    out = run_asr(sliced, work)
    # 받아쓰기 목록의 이름 칸을 캐릭터 id로. 글이 없거나, 노래로 받아써진 조각(♪)은 뺀다
    lines = [l.rstrip("\n").split("|") for l in open(out, encoding="utf-8") if l.strip()]
    keep = [p for p in lines if len(p) >= 4 and p[3].strip() and not MUSIC.search(p[3]) and p[2] in LANGS]  # 엉뚱한 언어로 판정된 조각도 뺀다
    music = sum(1 for p in lines if len(p) >= 4 and MUSIC.search(p[3]))
    with open(os.path.join(work, f"{a.id}.all.list"), "w", encoding="utf-8") as f:
        for p in keep:
            f.write(f"{p[0]}|{a.id}|{p[2]}|{p[3].strip()}\n")
    # 너무 많으면(방송 몇 시간짜리) 전체에서 고르게 max-minutes만큼. 많이 넣어도 결과는 비슷하고 학습만 길어진다
    chosen = spread(keep, a.max_minutes * 60)
    with open(os.path.join(work, f"{a.id}.list"), "w", encoding="utf-8") as f:
        for p in chosen:
            f.write(f"{p[0]}|{a.id}|{p[2]}|{p[3].strip()}\n")
    print(f"  노래로 보이는 조각 {music}개 뺌. 학습용 {len(chosen)}개 / 전체 {len(keep)}개")
    print(f"완료: {os.path.join(work, a.id + '.list')}")


LANGS = {"JA", "KO", "EN", "ZH", "YUE"}  # GPT-SoVITS가 말하는 언어
MUSIC = re.compile(r"[♪♫♬🎵🎶]")


def seconds(path: str) -> float:
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()


def spread(items: list, limit_sec: float) -> list:
    secs = [seconds(p[0]) for p in items]
    total = sum(secs)
    if total <= limit_sec:
        return items
    # 순서(녹음 안의 시간 순)를 유지하며 일정 간격으로 고른다. 한 장면에 몰리지 않게
    step = total / limit_sec
    out, acc, next_at = [], 0.0, 0.0
    for p, s in zip(items, secs):
        if acc >= next_at:
            out.append(p)
            next_at += s * step
        acc += s
    return out


if __name__ == "__main__":
    main()

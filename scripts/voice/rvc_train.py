"""노이·시안 음색 학습(RVC, Applio). 발음은 MeloTTS(한국어)가 맡고, 목소리 색깔만 이 모델이 바꾼다.

    C:\\Dev\\Applio\\.venv\\Scripts\\python.exe scripts/voice/rvc_train.py sian [--epochs 150]

- 학습 자료: prepare.py·select_speaker.py가 고른 조각(~/.myagent/voice/work/{id}/{id}.list). 언어는 상관없다(음색만 배운다)
- 40kHz, 음 높이 추출 rmvpe, 내용 인코더 contentvec, HiFi-GAN, 사전학습 모델에서 이어서
- 결과: ~/.myagent/voice/rvc/{id}/model.pth, model.index (저장소 밖, 개인용·배포 금지)
"""

import argparse
import glob
import os
import shutil
import sys

APPLIO = r"C:\Dev\Applio"
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
SR = 40000


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("id", choices=["noi", "sian"])
    ap.add_argument("--epochs", type=int, default=150)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--skip-prep", action="store_true", help="전처리·특징 추출을 건너뛰고 학습만")
    a = ap.parse_args()

    name = f"{a.id}_rvc"
    data = os.path.join(VOICE, "rvc", a.id, "dataset")
    if not a.skip_prep:
        # 고른 조각만 데이터셋 폴더로
        if os.path.isdir(data):
            shutil.rmtree(data)
        os.makedirs(data)
        for i, line in enumerate(open(os.path.join(VOICE, "work", a.id, f"{a.id}.list"), encoding="utf-8")):
            wav = line.split("|", 1)[0]
            if os.path.exists(wav):
                shutil.copy(wav, os.path.join(data, f"{i:04d}.wav"))
        print(f"데이터셋: {len(os.listdir(data))}개", flush=True)

    os.chdir(APPLIO)
    sys.path.insert(0, APPLIO)
    import core

    cores = max(2, (os.cpu_count() or 4) - 2)
    if not a.skip_prep:
        print("[1/3] 전처리", flush=True)
        print(core.run_preprocess_script(name, data, SR, cores, "Automatic", False, 3.0, 0.3, "none"), flush=True)
        print("[2/3] 특징 추출(rmvpe·contentvec)", flush=True)
        print(core.run_extract_script(name, "rmvpe", cores, 0, SR, "contentvec", None, 2), flush=True)
    print(f"[3/3] 학습 {a.epochs}에폭", flush=True)
    print(core.run_train_script(name, save_every_epoch=25, save_only_latest=True, save_every_weights=True, total_epoch=a.epochs,
                                sample_rate=SR, batch_size=a.batch, gpu=0, pretrained=True, cleanup=False, index_algorithm="Auto"), flush=True)

    out = os.path.join(VOICE, "rvc", a.id)
    pths = sorted(glob.glob(os.path.join(APPLIO, "logs", name, f"{name}_*e_*s.pth")), key=os.path.getmtime)
    idx = glob.glob(os.path.join(APPLIO, "logs", name, "*.index"))
    if not pths:
        raise SystemExit("학습 결과(.pth)를 찾지 못했습니다")
    shutil.copy(pths[-1], os.path.join(out, "model.pth"))
    if idx:
        shutil.copy(max(idx, key=os.path.getmtime), os.path.join(out, "model.index"))
    print(f"완료: {out} ({os.path.basename(pths[-1])})")


if __name__ == "__main__":
    main()

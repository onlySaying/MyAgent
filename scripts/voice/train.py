"""노이·시안 목소리 학습 (GPT-SoVITS v2를 명령 한 줄로). prepare.py 다음에 돌린다.

    C:\\Dev\\GPT-SoVITS\\.venv\\Scripts\\python.exe scripts/voice/train.py sian [--sovits-epochs 8] [--gpt-epochs 15]

WebUI의 1A(데이터 정리) → 1B(학습)와 같은 일을 한다.
  1. 글 → 발음(1-get-text), 소리 → 특징(2-get-hubert-wav32k), 특징 → 의미 토큰(3-get-semantic)
  2. SoVITS(음색) 학습 → GPT(말투·억양) 학습
  3. 결과 가중치를 ~/.myagent/voice/models/{id}/ 로 복사(저장소 밖. 개인용, 배포 금지)

v2를 쓴다(v2Pro 사전학습 모델은 받지 않았다). v2는 일본어·한국어·영어·중국어를 말한다.
RTX 3060 Ti(8GB) 기준 배치 4.
"""

import argparse
import glob
import json
import os
import shutil
import subprocess

import yaml

SOVITS = r"C:\Dev\GPT-SoVITS"
VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice")
PY = os.path.join(SOVITS, ".venv", "Scripts", "python.exe")
PRE = os.path.join(SOVITS, "GPT_SoVITS", "pretrained_models")
VERSION = "v2"  # --version로 바꾼다(v2ProPlus: 같은 데이터로 음질·닮은 정도가 나은 버전, 화자 특징(sv)을 하나 더 뽑는다)
SV = os.path.join(PRE, "sv", "pretrained_eres2netv2w24s4ep4.ckpt")


def pre_s2(kind: str) -> str:
    # SoVITS 사전학습 가중치(G·D)
    if VERSION in ("v2Pro", "v2ProPlus"):
        return os.path.join(PRE, "v2Pro", f"s2{kind}{VERSION}.pth")
    return os.path.join(PRE, "gsv-v2final-pretrained", f"s2{kind}2333k.pth")


def s2_config() -> str:
    return f"GPT_SoVITS/configs/s2{VERSION}.json" if VERSION in ("v2Pro", "v2ProPlus") else "GPT_SoVITS/configs/s2.json"


def pre_s1() -> str:
    return os.path.join(PRE, "s1v3.ckpt") if VERSION in ("v2Pro", "v2ProPlus") else os.path.join(PRE, "gsv-v2final-pretrained", "s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt")


def run(script: str, env_extra: dict[str, str]) -> None:
    env = dict(os.environ, PATH=SOVITS + os.pathsep + os.environ.get("PATH", ""), version=VERSION, is_half="True", _CUDA_VISIBLE_DEVICES="0", i_part="0", all_parts="1", PYTHONIOENCODING="utf-8")
    env.update(env_extra)
    print(f"  > {script}", flush=True)
    subprocess.run([PY, "-s", script], cwd=SOVITS, env=env, check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("id", choices=["noi", "sian"])
    ap.add_argument("--sovits-epochs", type=int, default=8)
    ap.add_argument("--gpt-epochs", type=int, default=15)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--version", choices=["v2", "v2ProPlus"], default="v2")
    ap.add_argument("--skip-format", action="store_true", help="1단계(데이터 정리)를 건너뛴다")
    ap.add_argument("--only", choices=["sovits", "gpt"], help="한 가지 학습만(나머지는 앞의 결과를 쓴다)")
    a = ap.parse_args()
    global VERSION
    VERSION = a.version

    work = os.path.join(VOICE, "work", a.id)
    inp_text = os.path.join(work, f"{a.id}.list")
    inp_wav = os.path.join(work, "sliced_dry") if os.path.isdir(os.path.join(work, "sliced_dry")) else os.path.join(work, "sliced")  # 잔향 제거본이 있으면 그것으로
    exp = f"{a.id}_voice" if VERSION == "v2" else f"{a.id}_{VERSION}"  # 버전마다 학습 기록을 따로
    opt_dir = os.path.join(SOVITS, "logs", exp)
    os.makedirs(opt_dir, exist_ok=True)
    common = {"inp_text": inp_text, "inp_wav_dir": inp_wav, "exp_name": exp, "opt_dir": opt_dir}

    if a.only:
        a.skip_format = True
    if not a.skip_format:
        print("[1/3] 데이터 정리")
        run("GPT_SoVITS/prepare_datasets/1-get-text.py", {**common, "bert_pretrained_dir": os.path.join(PRE, "chinese-roberta-wwm-ext-large")})
        os.replace(os.path.join(opt_dir, "2-name2text-0.txt"), os.path.join(opt_dir, "2-name2text.txt"))
        run("GPT_SoVITS/prepare_datasets/2-get-hubert-wav32k.py", {**common, "cnhubert_base_dir": os.path.join(PRE, "chinese-hubert-base"), "sv_path": SV})
        if VERSION in ("v2Pro", "v2ProPlus"):
            run("GPT_SoVITS/prepare_datasets/2-get-sv.py", {**common, "sv_path": SV})
        run("GPT_SoVITS/prepare_datasets/3-get-semantic.py", {**common, "pretrained_s2G": pre_s2("G"), "s2config_path": s2_config()})
        sem = os.path.join(opt_dir, "6-name2semantic-0.tsv")
        with open(sem, encoding="utf-8") as f:
            body = f.read().strip("\n")
        with open(os.path.join(opt_dir, "6-name2semantic.tsv"), "w", encoding="utf-8") as f:
            f.write("item_name\tsemantic_audio\n" + body + "\n")
        os.remove(sem)

    tmp = os.path.join(SOVITS, "TEMP")
    os.makedirs(tmp, exist_ok=True)

    env = dict(os.environ, PATH=SOVITS + os.pathsep + os.environ.get("PATH", ""), _CUDA_VISIBLE_DEVICES="0", PYTHONIOENCODING="utf-8")
    if a.only != "gpt":
        train_sovits(a, opt_dir, exp, tmp, env)
    if a.only != "sovits":
        train_gpt(a, opt_dir, exp, tmp, env)
    copy_out(a.id, exp)


def train_sovits(a, opt_dir: str, exp: str, tmp: str, env: dict) -> None:
    print(f"[2/3] SoVITS(음색) 학습 {a.sovits_epochs}에폭")
    with open(os.path.join(SOVITS, s2_config()), encoding="utf-8") as f:
        s2 = json.load(f)
    s2["train"].update(
        batch_size=a.batch, epochs=a.sovits_epochs, text_low_lr_rate=0.4,
        pretrained_s2G=pre_s2("G"),
        pretrained_s2D=pre_s2("D"),
        if_save_latest=True, if_save_every_weights=True, save_every_epoch=4, gpu_numbers="0", grad_ckpt=False, lora_rank=32,
    )
    s2["model"]["version"] = VERSION
    s2["data"]["exp_dir"] = s2["s2_ckpt_dir"] = opt_dir
    s2["save_weight_dir"] = f"SoVITS_weights_{VERSION}"
    s2["name"] = exp
    s2["version"] = VERSION
    os.makedirs(os.path.join(opt_dir, f"logs_s2_{VERSION}"), exist_ok=True)
    cfg2 = os.path.join(tmp, f"{exp}_s2.json")
    with open(cfg2, "w", encoding="utf-8") as f:
        json.dump(s2, f)
    subprocess.run([PY, "-s", "GPT_SoVITS/s2_train.py", "--config", cfg2], cwd=SOVITS, env=env, check=True)


def train_gpt(a, opt_dir: str, exp: str, tmp: str, env: dict) -> None:
    print(f"[3/3] GPT(말투) 학습 {a.gpt_epochs}에폭")
    with open(os.path.join(SOVITS, "GPT_SoVITS", "configs", "s1longer-v2.yaml"), encoding="utf-8") as f:
        s1 = yaml.safe_load(f)
    s1["train"].update(
        batch_size=a.batch, epochs=a.gpt_epochs, save_every_n_epoch=5, if_save_every_weights=True, if_save_latest=True,
        if_dpo=False, half_weights_save_dir=f"GPT_weights_{VERSION}", exp_name=exp,
    )
    s1["data"]["num_workers"] = 0  # Windows에서 데이터 로더 worker가 죽는다(0xC0000005). 데이터가 작아서 0이어도 느리지 않다
    s1["pretrained_s1"] = pre_s1()
    s1["train_semantic_path"] = os.path.join(opt_dir, "6-name2semantic.tsv")
    s1["train_phoneme_path"] = os.path.join(opt_dir, "2-name2text.txt")
    s1["output_dir"] = os.path.join(opt_dir, f"logs_s1_{VERSION}")
    cfg1 = os.path.join(tmp, f"{exp}_s1.yaml")
    with open(cfg1, "w", encoding="utf-8") as f:
        yaml.dump(s1, f, default_flow_style=False)
    subprocess.run([PY, "-s", "GPT_SoVITS/s1_train.py", "--config_file", cfg1], cwd=SOVITS, env=dict(env, hz="25hz"), check=True)


def copy_out(voice_id: str, exp: str) -> None:
    # 마지막 가중치를 저장소 밖 모델 폴더로
    out = os.path.join(VOICE, "models", voice_id)
    os.makedirs(out, exist_ok=True)
    sov = max(glob.glob(os.path.join(SOVITS, f"SoVITS_weights_{VERSION}", f"{exp}_e*.pth")), key=os.path.getmtime)
    gpt = max(glob.glob(os.path.join(SOVITS, f"GPT_weights_{VERSION}", f"{exp}-e*.ckpt")), key=os.path.getmtime)
    shutil.copy(sov, os.path.join(out, "sovits.pth"))
    shutil.copy(gpt, os.path.join(out, "gpt.ckpt"))
    with open(os.path.join(out, "version"), "w", encoding="utf-8") as f:  # 목소리 서버가 이 버전으로 불러온다
        f.write(VERSION)
    print(f"완료: {out}  (SoVITS {os.path.basename(sov)}, GPT {os.path.basename(gpt)})")


if __name__ == "__main__":
    main()

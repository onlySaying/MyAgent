"""노이·시안 목소리 묶음 바꾸기. 목소리 서버(:9880)가 켜져 있으면 바로 반영(/reload).

    python scripts/voice/switch_voices.py portfolio   # 공개용: 노이=KSS, 시안=감정 음성 데이터(AI 허브)
    python scripts/voice/switch_voices.py personal    # 개인용: 방송 녹음으로 만든 목소리(공개 금지)
    python scripts/voice/switch_voices.py             # 지금 어느 쪽인지

포트폴리오 영상·데모는 portfolio로 찍는다. 개인용 목소리는 저장소에도, 공개 자료에도 넣지 않는다.
묶음마다 models/{원본}/ref.json + lora/best.pt 를 models/noi, models/sian 으로 복사한다.
"""

import json
import os
import shutil
import sys
import urllib.request

VOICE = os.path.join(os.path.expanduser("~"), ".myagent", "voice", "models")
SETS = {
    "portfolio": {"noi": "noi_kss", "sian": "acriil"},
    "personal": {"noi": "noi_stream", "sian": "sian_stream2"},
}


def same(a: str, b: str) -> bool:
    return os.path.exists(a) and os.path.exists(b) and open(a, "rb").read() == open(b, "rb").read()


def current() -> str:
    for name, s in SETS.items():
        if all(same(os.path.join(VOICE, dst, "ref.json"), os.path.join(VOICE, src, "ref.json")) for dst, src in s.items()):
            return name
    return "(섞여 있음)"


if len(sys.argv) < 2:
    print("지금:", current())
    sys.exit(0)
name = sys.argv[1]
if name not in SETS:
    sys.exit(f"portfolio 또는 personal: {name}")
for dst, src in SETS[name].items():
    s, d = os.path.join(VOICE, src), os.path.join(VOICE, dst)
    shutil.copyfile(os.path.join(s, "ref.json"), os.path.join(d, "ref.json"))
    os.makedirs(os.path.join(d, "lora"), exist_ok=True)
    shutil.copyfile(os.path.join(s, "lora", "best.pt"), os.path.join(d, "lora", "best.pt"))
    print(f"{dst} ← {src}")
try:
    r = urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:9880/reload", data=b"{}", headers={"content-type": "application/json"}), timeout=120)
    print("목소리 서버 반영:", json.loads(r.read())["voices"])
except Exception:
    print("목소리 서버가 꺼져 있음(다음에 켤 때 반영)")

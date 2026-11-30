# 리그(rig.json)를 조립해 PNG로 그려 봅니다. Unity의 RigBody와 같은 계산을 한다(관절 위치를 맞출 때 빌드 없이 확인용).
#   python scripts/rig-preview.py noi out.png [pose.json]
# pose.json: {"뼈 이름": 각도(도), ..., "_head": "happy", "_side": "r"}
import json
import math
import sys
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent


def load(cid):
    d = ROOT / "assets" / "characters" / "rig" / cid
    rig = json.loads((d / "rig.json").read_text(encoding="utf-8"))
    return d, rig


def solve(rig, pose):
    # 뼈마다 월드 변환(위치 P, 각도 θ, 배율 s). 부품 픽셀 q → P + R(θ)·s·(q − pivot)
    bones = {b["name"]: b for b in rig["bones"]}
    world = {}

    def get(name):
        if name in world:
            return world[name]
        b = bones[name]
        ang = b.get("angle", 0) + pose.get(name, 0)
        if not b["parent"]:
            P, th = (0.0, 0.0), ang
        else:
            pP, pth, ps, pb = get(b["parent"])
            q = pb["points"][b["at"]]
            P = apply(pP, pth, ps, pb["pivot"], q)
            th = pth + ang
        world[name] = (P, th, b["scale"], b)
        return world[name]

    for n in bones:
        get(n)
    return world


def apply(P, th, s, pivot, q):
    r = math.radians(th)
    x, y = (q[0] - pivot[0]) * s, (q[1] - pivot[1]) * s
    return (P[0] + x * math.cos(r) - y * math.sin(r), P[1] + x * math.sin(r) + y * math.cos(r))


def render(cid, pose, size=(900, 1400), origin=(450, 720), dots=False):
    d, rig = load(cid)
    world = solve(rig, pose)
    canvas = Image.new("RGBA", size, (40, 44, 58, 255))
    head = pose.get("_head", "neutral")
    for name, (P, th, s, b) in sorted(world.items(), key=lambda kv: kv[1][3]["z"]):
        part = b["part"]
        img = Image.open(d / (f"head_{head}_r.png" if part == "head" else f"{part}.png")).convert("RGBA")
        # 출력 픽셀 → 부품 픽셀: q = pivot + R(−θ)·(o − P − origin)/s
        r = math.radians(th)
        c, si = math.cos(r), math.sin(r)
        ox, oy = P[0] + origin[0], P[1] + origin[1]
        a, bb = c / s, si / s
        dd, e = -si / s, c / s
        px, py = b["pivot"]
        coeffs = (a, bb, px - a * ox - bb * oy, dd, e, py - dd * ox - e * oy)
        layer = img.transform(size, Image.AFFINE, coeffs, resample=Image.BICUBIC)
        canvas.alpha_composite(layer)
    if dots:
        dr = ImageDraw.Draw(canvas)
        for name, (P, th, s, b) in world.items():
            x, y = P[0] + origin[0], P[1] + origin[1]
            dr.ellipse((x - 4, y - 4, x + 4, y + 4), outline=(255, 255, 0))
    return canvas


if __name__ == "__main__":
    cid, out = sys.argv[1], sys.argv[2]
    args = [a for a in sys.argv[3:] if not a.startswith("--")]
    pose = json.loads(Path(args[0]).read_text(encoding="utf-8")) if args else {}
    render(cid, pose, dots="--dots" in sys.argv).convert("RGB").save(out)

# 부품(컷아웃) 시트와 표정 머리 시트를 리그용 PNG로 자릅니다.
#   python scripts/cut-rig.py
# 부품 시트: 4×4칸(칸 하나 320px). 노이·시안이 같은 배치다
#   0행: 머리(얼굴), 뒷머리, 몸통, 치마
#   1행: 위팔1, 아래팔1, 손1, 위팔2
#   2행: 아래팔2, 손2, 허벅지1, 정강이1
#   3행: 신발1, 허벅지2, 정강이2, 신발2
#   그림은 모두 오른쪽을 보는 3/4 각도(신발 앞코가 오른쪽)
# 표정 시트: 5×2칸(칸 하나 320px). 순서는 표정 목록과 같다
#   -right: 오른쪽을 보는 머리. 부품 시트의 머리와 같은 자리에 그려져 있다
#   -left-corrected: 왼쪽을 보는 머리(머리핀이 제자리에 있게 다시 그린 것)
# 결과: assets/characters/rig/{id}/{부품}.png, head_{표정}_{r|l}.png
#   부품은 불투명한 부분만 남기고 자른다. 자른 위치(칸 안에서의 왼쪽 위)를 rig/{id}/crop.json에 남긴다
#   머리는 같은 방향끼리 같은 상자로 자른다(표정을 바꿔도 머리가 제자리에 있게)
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "characters" / "source"
OUT = ROOT / "assets" / "characters" / "rig"
PREFIX = {"noi": "noi", "sian": "cyan"}
PARTS = [["head", "hair_back", "torso", "skirt"],
         ["upperarm1", "forearm1", "hand1", "upperarm2"],
         ["forearm2", "hand2", "thigh1", "shin1"],
         ["boot1", "thigh2", "shin2", "boot2"]]
EXPRESSIONS = ["neutral", "happy", "sulky", "surprised", "flustered", "worried", "shocked", "mischief", "proud", "sleepy"]
CELL = 320


def clean(img):
    # 희미한 가장자리(알파 24 이하)를 지우고, 불투명한 부분의 상자를 돌려준다
    a = img.split()[3].point(lambda v: 255 if v > 24 else 0)
    img.putalpha(Image.composite(img.split()[3], Image.new("L", img.size, 0), a))
    return img, a.getbbox()


def main():
    for cid, pre in PREFIX.items():
        out = OUT / cid
        out.mkdir(parents=True, exist_ok=True)
        crop = {}
        sheet = Image.open(SRC / f"{pre}-anime-cutout-parts.png").convert("RGBA")
        for r, row in enumerate(PARTS):
            for c, name in enumerate(row):
                cell, box = clean(sheet.crop((c * CELL, r * CELL, (c + 1) * CELL, (r + 1) * CELL)))
                cell.crop(box).save(out / f"{name}.png", optimize=True)
                crop[name] = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
        for side, suffix in (("r", "right"), ("l", "left-corrected")):
            heads = Image.open(SRC / f"{pre}-cutout-expressions-{suffix}.png").convert("RGBA")
            cells = []
            for i in range(10):
                c, r = i % 5, i // 5
                cells.append(clean(heads.crop((c * CELL, r * CELL, (c + 1) * CELL, (r + 1) * CELL))))
            boxes = [b for _, b in cells]
            u = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
            for e, (img, _) in zip(EXPRESSIONS, cells):
                img.crop(u).save(out / f"head_{e}_{side}.png", optimize=True)
            crop[f"head_{side}"] = [u[0], u[1], u[2] - u[0], u[3] - u[1]]
        (out / "crop.json").write_text(json.dumps(crop, indent=1), encoding="utf-8")
        print(cid, "부품 16 + 머리 20")


if __name__ == "__main__":
    main()

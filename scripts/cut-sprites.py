# SD 동작 시트(6×5칸, 칸 하나 512px)를 마스코트가 읽는 프레임 PNG로 자릅니다.
#   python scripts/cut-sprites.py
# 시트 구성(그림 작가가 정한 순서): 왼쪽 3열 = 오른쪽을 보는 15장, 오른쪽 3열 = 왼쪽을 보는 15장(좌우 반전본)
#   행 우선으로 읽는다. 13~15번째 장(오르기2, 착지1, 착지2)은 5행
# 결과: assets/characters/body/{id}_{동작}_{r|l}.png  (r = 오른쪽을 본다)
#   - 모든 프레임이 같은 크기(352×400)이고, 칸 가운데(x=256)가 그림 가운데, 발(불투명 영역의 아래)이 그림 맨 아래
#     → Unity에서 피벗을 (0.5, 0)으로 두면 프레임을 바꿔도 발이 제자리에 있다
#   - 가로 위치는 칸 기준을 그대로 둔다. 벽 타기 프레임은 칸의 한쪽(벽)에 붙어 그려져 있어서, 가운데로 옮기면 벽에서 떨어진다
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "characters" / "source"
OUT = ROOT / "assets" / "characters" / "body"
SHEETS = {"noi": "noi-sd-15-both.png", "sian": "cyan-sd-15-both.png"}
FRAMES = ["stand", "walk1", "walk2", "walk3", "walk4", "sit", "hang", "flail", "droop",
          "cling1", "cling2", "climb1", "climb2", "land1", "land2"]
CELL, X0, W, H, PAD = 512, 80, 352, 400, 2  # 가로 80~432: 착지 때 휘날리는 머리카락까지 들어간다


def cells(flip_half):
    # 반쪽(0 = 왼쪽 3열, 1 = 오른쪽 3열)의 15칸 (열, 행)
    out = [(c + flip_half * 3, r) for r in range(4) for c in range(3)]
    out += [(flip_half * 3 + i, 4) for i in range(3)]  # 5행: 오르기 2, 착지 1·2
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for cid, name in SHEETS.items():
        sheet = Image.open(SRC / name).convert("RGBA")
        for half, d in ((0, "r"), (1, "l")):
            for frame, (c, r) in zip(FRAMES, cells(half)):
                cell = sheet.crop((c * CELL, r * CELL, (c + 1) * CELL, (r + 1) * CELL))
                alpha = cell.split()[3].point(lambda v: 255 if v > 24 else 0)
                box = alpha.getbbox()
                if box is None:
                    raise SystemExit(f"빈 칸: {name} ({c},{r})")
                # 희미한 가장자리 픽셀(알파 24 이하)은 지운다. 클릭 판정·외곽선이 깔끔해진다
                cell.putalpha(Image.composite(cell.split()[3], Image.new("L", cell.size, 0), alpha))
                canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                top = H - PAD - box[3]  # 발을 맨 아래에
                canvas.paste(cell, (-X0, top), cell)
                canvas.save(OUT / f"{cid}_{frame}_{d}.png", optimize=True)
        print(f"{cid}: {len(FRAMES) * 2}장")


if __name__ == "__main__":
    main()

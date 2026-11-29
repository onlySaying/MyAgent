# 던전 러너 기획 작업 지침

## 아이템 표(`data/Items.csv`)

- 아이템 ID는 `ITM_[이름]` 형식으로 짓는다. 이름은 영어 PascalCase다. 예: `ITM_IronSword`, `ITM_SmallPotion`.
- `Type`은 `Weapon`, `Armor`, `Consumable` 가운데 하나만 쓴다.
- 가격(`Price`)은 10 단위로 맞춘다.
- 있던 줄을 지우지 않는다. 지워야 할 것 같으면 사용자에게 먼저 묻는다.

## 기획 문서(`docs/`)

- 새 문서는 `docs/` 아래에 마크다운으로 쓴다. 파일 이름은 영어 PascalCase다. 예: `docs/Weapons.md`.
- `docs/GameDesign.md`는 사용자가 요청할 때만 고친다.

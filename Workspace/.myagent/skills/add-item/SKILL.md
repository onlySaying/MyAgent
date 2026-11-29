---
name: add-item
description: "아이템 표에 아이템을 하나 더한다. /add-item 뒤에 영어 이름, 종류, 가격을 적는다(예: /add-item Iron Axe Weapon 520)."
disable-model-invocation: true
---

사용자가 준 아이템을 `data/Items.csv`에 한 줄 더한다. 파일을 고치는 일이라 시안이 한다.

## 절차

1. ARGUMENTS에서 이름, 종류, 가격을 읽는다. 마지막 두 낱말이 종류와 가격이고, 그 앞이 이름이다.
2. `read_file`로 `data/Items.csv`를 읽는다.
3. 이름으로 ID를 만든다. 낱말을 붙여 PascalCase로 쓰고 앞에 `ITM_`을 붙인다(`Iron Axe` → `ITM_IronAxe`). 같은 ID가 이미 있으면 더하지 않고 알린다.
4. 가격은 10 단위로 반올림한다(525 → 530).
5. `edit_file`로 마지막 줄 뒤에 `ID,이름,종류,가격` 한 줄을 더하고, 더한 줄을 보여 주며 보고한다.

## 참고

- 종류는 `Weapon`, `Armor`, `Consumable` 가운데 하나다. 다른 값이면 가장 가까운 것을 고르고, 그렇게 했다고 말한다.
- 이름에 쉼표가 있으면 CSV가 깨지므로 쉼표를 뺀다.

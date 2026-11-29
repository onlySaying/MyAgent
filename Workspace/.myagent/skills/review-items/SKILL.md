---
name: review-items
description: 아이템 표(data/Items.csv)가 MYAGENT.md의 규칙을 지키는지 점검해 요약한다. 사용자가 아이템 표에 문제가 없는지 물을 때 쓴다.
user-invocable: false
---

아이템 표가 작업 폴더의 규칙을 지키는지 점검하고 결과를 보고한다.

## 절차

1. `read_file`로 `data/Items.csv`를 읽는다.
2. 줄마다 확인한다. ID가 `ITM_`으로 시작하고 뒤가 영어 PascalCase인가, `Type`이 `Weapon`, `Armor`, `Consumable` 가운데 하나인가, 가격이 10 단위인가, 같은 ID가 두 번 나오지 않는가.
3. 문제가 있는 줄만 표(줄 번호, ID, 문제, 고칠 값)로 보여 준다. 문제가 없으면 없다고 한 줄로 말한다.

## 주의

- 점검만 한다. 파일을 고치지 않는다. 고칠지는 사용자가 정한다.

#!/usr/bin/env bash
# 목소리를 깨끗한 데이터로 다시 학습한다(노이·시안). 개인용, 결과는 ~/.myagent/voice 밖으로 내보내지 않는다.
#   1. (노이) 배경음을 BS-Roformer로 다시 분리 → 자르기 → 받아쓰기 → 같은 사람 고르기 → 한국어 조각만
#   2. (둘 다) 조각 전체의 잔향·에코 제거(DeEcho-DeReverb) → 목록 경로를 sliced_dry로
#   3. 더 길게 학습(SoVITS 16, GPT 20)
# 전에 있던 작업 폴더·모델은 *_prev 로 옮겨 둔다.
set -e
V=/c/Users/user/.myagent/voice
S=/c/Dev/GPT-SoVITS
P=$S/.venv/Scripts/python.exe
export PYTHONIOENCODING=utf-8 PYTHONUTF8=1 PATH="$S:$PATH"
cd /c/Dev/MyAgent

stamp=$(date +%H%M)
if [ "$1" != "--skip-noi-prep" ]; then
  echo "[노이] 배경음 다시 분리"
  mv $V/work/noi $V/work/noi_prev_$stamp
  $P -u scripts/voice/prepare.py noi --sep roformer --max-minutes 60 > $V/work/prep_noi_clean.log 2>&1
  $P scripts/voice/select_speaker.py noi --max-minutes 45 > $V/work/sel_noi_clean.log 2>&1
  tail -2 $V/work/sel_noi_clean.log
  cp $V/work/noi/noi.list $V/work/noi/noi.mixed.list
  grep "|KO|" $V/work/noi/noi.mixed.list > $V/work/noi/noi.list
fi

for v in noi sian; do
  echo "[$v] 잔향 제거"
  $P scripts/voice/dereverb.py $V/work/$v/sliced $V/work/$v/sliced_dry > $V/work/dry_$v.log 2>&1
  tail -1 $V/work/dry_$v.log
  cp $V/work/$v/$v.list $V/work/$v/$v.wet.list
  sed 's#\\sliced\\#\\sliced_dry\\#' $V/work/$v/$v.wet.list > $V/work/$v/$v.list
  echo "[$v] 학습 ($(wc -l < $V/work/$v/$v.list)개)"
  [ -d $S/logs/${v}_voice ] && mv $S/logs/${v}_voice $S/logs/${v}_voice_prev_$stamp
  cp -r $V/models/$v $V/models/${v}_prev_$stamp
  $P -u scripts/voice/train.py $v --sovits-epochs 16 --gpt-epochs 20 > $V/work/train_${v}_clean.log 2>&1
  grep -a "완료" $V/work/train_${v}_clean.log | tail -1
done
echo done

#!/usr/bin/env bash
# 새 녹음으로 목소리 하나를 처음부터: 분리(BS-Roformer) → 자르기·받아쓰기 → 같은 사람 → 한국어만 → 잔향 제거 → v2ProPlus 학습
#   bash scripts/voice/new_voice.sh sian [--no-train]   (--no-train: CosyVoice 참고 음성용으로 정리만)
# 전에 있던 work/{id}·logs/{id}_v2ProPlus는 *_prev_시각 으로 옮겨 둔다. 개인용, 결과는 ~/.myagent/voice 밖으로 내보내지 않는다.
set -e
id=$1
V=/c/Users/user/.myagent/voice
S=/c/Dev/GPT-SoVITS
P=$S/.venv/Scripts/python.exe
export PYTHONIOENCODING=utf-8 PYTHONUTF8=1 PATH="$S:$PATH"
cd /c/Dev/MyAgent
stamp=$(date +%H%M)
[ -d $V/work/$id ] && mv $V/work/$id $V/work/${id}_prev_$stamp
[ -d $S/logs/${id}_v2ProPlus ] && mv $S/logs/${id}_v2ProPlus $S/logs/${id}_v2ProPlus_prev_$stamp
echo "[$id] 분리·자르기·받아쓰기"
$P -u scripts/voice/prepare.py $id --sep roformer --max-minutes 60 > $V/work/prep_${id}_new.log 2>&1
grep -a "조각" $V/work/prep_${id}_new.log | tail -1
$P scripts/voice/select_speaker.py $id --max-minutes 45 > $V/work/sel_${id}_new.log 2>&1
tail -2 $V/work/sel_${id}_new.log
cp $V/work/$id/$id.list $V/work/$id/$id.mixed.list
grep "|KO|" $V/work/$id/$id.mixed.list > $V/work/$id/$id.list
echo "[$id] 잔향 제거"
$P scripts/voice/dereverb.py $V/work/$id/sliced $V/work/$id/sliced_dry > $V/work/dry_${id}_new.log 2>&1
tail -1 $V/work/dry_${id}_new.log
cp $V/work/$id/$id.list $V/work/$id/$id.wet.list
sed 's#\\sliced\\#\\sliced_dry\\#' $V/work/$id/$id.wet.list > $V/work/$id/$id.list
[ "$2" = "--no-train" ] && { echo "학습 없이 끝(참고 음성용)"; exit 0; }
echo "[$id] v2ProPlus 학습 ($(wc -l < $V/work/$id/$id.list)개)"
$P -u scripts/voice/train.py $id --version v2ProPlus --sovits-epochs 16 --gpt-epochs 20 > $V/work/train_${id}_new.log 2>&1
grep -a "완료" $V/work/train_${id}_new.log | tail -1
echo done

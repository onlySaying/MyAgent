import { BadRequestException } from '@nestjs/common';

const weekdays = '일월화수목금토';
const hours: Record<string, number> = {
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
  열한: 11,
  열두: 12,
};
const timePattern =
  /(?:(오전|오후|아침|저녁|밤|새벽)\s*)?(?:(\d{1,2})\s*:\s*(\d{2})|(\d{1,2}|열\s*두|열\s*한|다섯|여섯|일곱|여덟|아홉|한|두|세|네|열)\s*시(?:\s*(반|\d{1,2}\s*분))?)/g;
const dayPattern =
  /(?:(이번\s*주|다음\s*주)\s*)?([월화수목금토일])\s*요일|오늘|내일|모레|(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
const negative =
  /안\s*(?:좋|맞|괜찮)|못\s*맞|안\s*(?:되|돼|됩|될)|불가|불가능|어려|힘들|못\s*(?:해|하|돼|가)|취소|빼|제외|말고|대신|가능하지\s*않/;
const onlyTime = /만(?=\s*(?:가능|돼|되|됩|괜찮|좋|할|비어|$|[.,!]))/;
const affirmative =
  /가능|괜찮|좋|돼|되[고는요지겠]|됩|맞아|비어|추가|바꿔|변경|할게|하자|어때/;
const confirmation =
  /확정\s*(?:해|하자|할게|해주세요|부탁)|잡아\s*(?:줘|주세요)|예약해|정해\s*(?:줘|주세요)/;
const fail = (
  message = '요일과 시간을 알려 주세요. 예를 들어 “화요일 오후 세 시만 가능해”라고 말할 수 있어요.',
): never => {
  throw new BadRequestException(message);
};
export function seoulNow(now = Date.now()) {
  return new Date(now + 9 * 3600000).toISOString().slice(0, 16);
}
function dateOf(match: RegExpMatchArray, today: string) {
  const day = new Date(today.slice(0, 10) + 'T00:00:00Z');
  if (match[3]) {
    const month = +match[3],
      date = +match[4];
    const target = new Date(Date.UTC(day.getUTCFullYear(), month - 1, date));
    if (target.getUTCMonth() !== month - 1 || target.getUTCDate() !== date)
      fail('날짜를 다시 확인해 주세요.');
    if (target < day) target.setUTCFullYear(target.getUTCFullYear() + 1);
    return target.toISOString().slice(0, 10);
  }
  let advance = 0;
  if (match[2]) {
    const weekday = weekdays.indexOf(match[2]);
    const dow = day.getUTCDay();
    advance = match[1]
      ? ((weekday + 6) % 7) -
        ((dow + 6) % 7) +
        (match[1].startsWith('다음') ? 7 : 0)
      : (weekday - dow + 7) % 7;
  } else advance = match[0] === '내일' ? 1 : match[0] === '모레' ? 2 : 0;
  day.setUTCDate(day.getUTCDate() + advance);
  return day.toISOString().slice(0, 10);
}
export type MeetingIntent = {
  add: Set<string>;
  remove: Set<string>;
  only: boolean;
  book: boolean;
};
export function interpret(
  text: string,
  known: string[],
  now = Date.now(),
): MeetingIntent {
  const input = text.normalize('NFKC').trim(),
    today = seoulNow(now);
  const out: MeetingIntent = {
    add: new Set(),
    remove: new Set(),
    only: false,
    book: false,
  };
  if (!input || input.length > 500) fail();
  if (/(?:모두|전부|다)\s*(?:취소|빼|안\s*돼|불가능)[.!요\s]*$/.test(input)) {
    out.only = true;
    return out;
  }
  if (
    /(?:확정|예약|잡)[^,.!?]{0,5}(?:하지\s*마|말아|말자|않|할까|할래\?)|(?:확정|예약)\s*(?:취소|안)/.test(
      input,
    )
  )
    fail('제외할 요일과 시간을 말해 주세요.');
  out.book = confirmation.test(input);
  if (!out.book && !negative.test(input) && !affirmative.test(input)) fail();
  const days = Array.from(input.matchAll(dayPattern));
  if (!days.length) fail();
  if (/부터|까지|사이|쯤|정도/.test(input))
    fail('회의를 시작할 시각 하나를 정확히 알려 주세요.');
  if (/아마|아직\s*모르|미정|모르겠/.test(input))
    fail('참석 가능한 시간이 정해지면 알려 주세요.');
  for (const [index, day] of days.entries()) {
    const date = dateOf(day, today);
    const part = input.slice(
      day.index! + day[0].length,
      days[index + 1]?.index,
    );
    const times = Array.from(part.matchAll(timePattern));
    const exclude = negative.test(part);
    if (
      !times.length &&
      !exclude &&
      !affirmative.test(part) &&
      !out.book &&
      !onlyTime.test(part)
    )
      continue;
    if (times.length > 1 && exclude)
      fail('각 시간을 요일과 함께 따로 말해 주세요.');
    const values = times.map((t) => {
      let h = t[2] ? +t[2] : (hours[t[4].replace(/\s/g, '')] ?? +t[4]);
      const minute = t[3]
        ? +t[3]
        : t[5] === '반'
          ? 30
          : t[5]
            ? parseInt(t[5], 10)
            : 0;
      if (h > 23 || minute > 59 || (t[1] && (h > 12 || h === 0)))
        return fail('시각을 다시 확인해 주세요.');
      const head = date + 'T',
        pad = (n: number) => String(n).padStart(2, '0');
      if (t[1]) h = (h % 12) + (/오후|저녁|밤/.test(t[1]) ? 12 : 0);
      else if (!t[2] && h > 0 && h <= 12) {
        const matching = known.filter(
          (s) =>
            s.startsWith(head) &&
            Number(s.slice(11, 13)) % 12 === h % 12 &&
            Number(s.slice(14)) === minute,
        );
        if (matching.length > 1) return fail('오전인지 오후인지 알려 주세요.');
        h = matching.length
          ? Number(matching[0].slice(11, 13))
          : h <= 7
            ? h + 12
            : h;
      }
      return head + pad(h) + ':' + pad(minute);
    });
    if (!values.length) {
      const candidates = known.filter((v) => v.startsWith(date + 'T'));
      if (
        !candidates.length ||
        (candidates.length > 1 && !exclude && !/모두|전부/.test(part))
      )
        fail('그 요일의 시간을 시각까지 알려 주세요.');
      values.push(...candidates);
    }
    if (!exclude && onlyTime.test(part)) out.only = true;
    for (const v of values) {
      if (!exclude && v <= today) fail('앞으로 가능한 시간을 알려 주세요.');
      (exclude ? out.remove : out.add).add(v);
    }
  }
  if (!out.add.size && !out.remove.size) fail();
  if (out.book && (out.add.size !== 1 || out.remove.size))
    fail('확정할 시간 하나를 알려 주세요.');
  if ([...out.remove].some((v) => out.add.has(v))) fail();
  return out;
}

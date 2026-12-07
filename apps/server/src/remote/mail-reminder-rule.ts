import {
  AssistantSpan,
  type MessageSpan,
} from '../conversation/conversation.js';
import { z } from 'zod';

// The assistant's calendar uses Asia/Seoul. Store a wall-clock time relative to the local deadline date.
const dayMs = 86_400_000;
const minuteMs = 60_000;
const seoulOffset = 9 * 60 * minuteMs;
const ruleShape = z.object({
  daysBefore: z.number().int().min(0).max(365),
  minuteOfDay: z.number().int().min(0).max(1439),
});
export type ReminderRule = z.infer<typeof ruleShape>;
const localDay = (ms: number) => Math.floor((ms + seoulOffset) / dayMs);

export function ruleFromTimes(
  deadline: string | null,
  reminder: string | null,
): ReminderRule | undefined {
  if (!deadline || !reminder) return;
  const due = Date.parse(deadline),
    at = Date.parse(reminder);
  if (at > due) return;
  const rule = ruleShape.safeParse({
    daysBefore: localDay(due) - localDay(at),
    minuteOfDay: Math.floor(((at + seoulOffset) % dayMs) / minuteMs),
  });
  return rule.success ? rule.data : undefined;
}

export function reminderFor(
  rule: ReminderRule,
  deadline: string,
  now = Date.now(),
): string | null {
  const due = Date.parse(deadline);
  const at =
    (localDay(due) - rule.daysBefore) * dayMs +
    rule.minuteOfDay * minuteMs -
    seoulOffset;
  return at > now && at <= due ? new Date(at).toISOString() : null;
}

export function offerQuestion(rule: ReminderRule): string {
  const day =
    rule.daysBefore === 0
      ? '당일'
      : rule.daysBefore === 1
        ? '전날'
        : `${rule.daysBefore}일 전`;
  const hour = Math.floor(rule.minuteOfDay / 60);
  const minutes = rule.minuteOfDay % 60;
  return `다음 메일 마감도 ${day} ${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}시${minutes ? ' ' + minutes + '분' : ''}에 알려줄까?`;
}

function lastOffer(span: MessageSpan): ReminderRule | undefined {
  for (const step of [...span.assistantSpans].reverse()) {
    for (const tool of [...step.toolExecutions].reverse()) {
      if (tool.name !== 'mail_task' || tool.isError) continue;
      let result;
      try {
        result = JSON.parse(tool.output);
      } catch {
        return;
      }
      const rule = ruleShape.safeParse(result?.defaultOffer?.rule);
      return rule.success ? rule.data : undefined;
    }
  }
}

// Add the same question to the streamed message and the saved conversation, so it can be answered after a restart.
export function appendOfferQuestion(span: MessageSpan): string | undefined {
  const rule = lastOffer(span);
  if (!rule) return;
  const question = offerQuestion(rule);
  const block = span.assistantSpans
    .at(-1)
    ?.assistantBlocks.findLast((b) => b.type === 'text');
  if (block?.content.trimEnd().endsWith(question)) return;
  if (block) block.content = block.content.trimEnd() + '\n' + question;
  else
    span.assistantSpans.push(
      new AssistantSpan([{ type: 'text', content: question }]),
    );
  return '\n' + question;
}

// Accept a direct reply to Sian's actual, visible offer. Previous spans survive restarts.
// Quoted mail, another assistant's words and model-generated tool arguments cannot grant consent.
export function answerToOffer(
  span: MessageSpan,
  visible: string,
  reply: string,
) {
  const answer = reply
    .trim()
    .replace(/^@시안\s+/, '')
    .replace(/[.!~。]+$/u, '')
    .trim();
  const yes =
    /^(?:(?:응|네|예|그래|좋아(?:요)?|yes)(?=$|[ ,])[, ]*)?(?:좋아(?:요)?|(?:다음(?:부터|에도)|앞으로도)?\s*(?:그렇게 )?(?:해\s?줘(?:요)?|알려\s?줘(?:요)?))?$/iu.test(
      answer,
    ) && answer.length > 0;
  if (
    !yes &&
    !/^(아니|아니요|아냐|됐어|이번만|이번만 해\s?줘|아니[, ]+이번만|no)$/iu.test(
      answer,
    )
  )
    return;
  const rule = lastOffer(span);
  if (rule && visible.trimEnd().endsWith(offerQuestion(rule)))
    return { rule, accepted: yes };
}

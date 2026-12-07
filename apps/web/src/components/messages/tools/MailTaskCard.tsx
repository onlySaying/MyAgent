import type { ToolBlockData } from './ToolBlock'

type Task = {
  id: string
  title: string
  subject: string
  evidence: string
  deadline: string | null
  reminder: string | null
}
const format = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
export function MailTaskCard({ block }: { block: ToolBlockData }) {
  if (!block.result || block.isError) return null
  let tasks: Task[]
  try {
    const parsed: unknown = JSON.parse(block.result)
    tasks = (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (t): t is Task =>
        t &&
        typeof t.id === 'string' &&
        typeof t.title === 'string' &&
        typeof t.evidence === 'string',
    )
  } catch {
    return null
  }
  return tasks.map((t) => (
    <article
      key={t.id}
      className="w-full rounded-lg border border-sky-300/20 bg-sky-950/30 p-3 text-sm"
    >
      <strong>{t.title}</strong>
      <p>
        제출 마감 · {t.deadline ? format.format(new Date(t.deadline)) : '미정'}
      </p>
      <p>
        알림 · {t.reminder ? format.format(new Date(t.reminder)) : '설정 전'}
      </p>
      <blockquote className="mt-2 border-l-2 border-sky-300/40 pl-2 text-white/70">
        {t.evidence}
      </blockquote>
      <p className="mt-1 text-xs text-white/55">원본 메일 · {t.subject}</p>
    </article>
  ))
}

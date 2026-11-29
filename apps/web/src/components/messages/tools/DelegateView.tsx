import type { ToolView } from './ToolBlock'

// delegate_task(노이가 시안에게 일을 맡김)의 렌더러입니다.
// 시안의 작업과 보고는 바로 아래 시안의 말풍선에 나오므로, 여기서는 맡긴 요청문만 보여 줍니다.

const parse = (input: string): { to?: string; task?: string } => {
  try {
    return JSON.parse(input || '{}') as { to?: string; task?: string }
  } catch {
    return {}
  }
}

export const DelegateView: ToolView = {
  title: (b) => `→ ${parse(b.input).to ?? ''}`,
  body: (b) => <div className="whitespace-pre-wrap text-xs text-white/70">{parse(b.input).task ?? b.input}</div>,
}

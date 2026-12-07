import type { ToolBlockData } from './ToolBlock'
import { parseInput } from './ToolBlock'

// 도구 칩에 쓸 사람 말. mcp__gtasks__list_tasks 같은 날것 이름 대신 "할 일 목록 확인".
// 표에 없는 도구는 mcp__서버__ 앞부분만 떼고 그대로 보여 준다(개발자 보기에서는 원래 이름).

const VERB: [RegExp, string][] = [
  [/list|get|search|find|query|read/, '확인'],
  [/create|insert|add|new/, '추가'],
  [/complete|done|finish/, '완료 처리'],
  [/update|patch|edit|move|modify/, '수정'],
  [/delete|remove|clear/, '삭제'],
]
const verb = (n: string, fallback: string) => VERB.find(([re]) => re.test(n))?.[1] ?? fallback

export function toolLabel(b: ToolBlockData): string {
  const n = b.name.toLowerCase()
  const input = parseInput(b)
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  const file = (p: string) => p.split(/[\/]/).filter(Boolean).at(-1) ?? p
  switch (n) {
    case 'web_search': return `웹 검색 · ${str('query')}`.replace(/ · $/, '')
    case 'web_fetch': return '웹 페이지 읽기'
    case 'work_checkpoint': return input.action === 'save' ? '작업 중단 지점 저장' : input.action === 'list' ? '저장한 작업 목록' : '작업 이어하기'
    case 'reopen_work': return '작업 파일 다시 열기'
    case 'assistant_folder': return '작업 폴더 연결'
    case 'find_personal_files': return '단서로 파일 찾기'
    case 'compare_documents': return '문서 변경점 비교'
    case 'plan_downloads': return '다운로드 정리 미리보기'
    case 'organize_downloads': return input.action === 'undo' ? '다운로드 정리 되돌리기' : '다운로드 정리'
    case 'purchase_record': return '영수증과 기한 챙기기'
    case 'reply_followup': return '메일 답장 기다리기'
    case 'job_postings': return ({ compare: '채용공고 비교', watch: '공고 변경 알림 등록', list: '관심 공고 확인', remove: '공고 알림 해제' })[str('action')] ?? '채용공고 확인'
    case 'read_file': return `파일 읽기 · ${file(str('path'))}`.replace(/ · $/, '')
    case 'write_file': return `파일 만들기 · ${file(str('path'))}`.replace(/ · $/, '')
    case 'edit_file': return `파일 고치기 · ${file(str('path'))}`.replace(/ · $/, '')
    case 'list_files': return '폴더 보기'
    case 'memory_note': return '기억 노트에 적기'
    case 'recall': return '기억 떠올리기'
    case 'skill': return `스킬 · ${str('name')}`.replace(/ · $/, '')
    case 'team': return '팀원에게 맡기기'
    case 'office': return `${input.edit ? '문서 고치기' : '문서 읽기'} · ${file(str('path'))}`.replace(/ · $/, '')
    case 'mail': return input.action === 'read' ? '메일 읽기' : `메일 찾기 · ${str('query')}`.replace(/ · $/, '')
    case 'mail_task': return '메일 할 일 · 마감과 알림'
    case 'mail_draft': return `답장 초안 · ${str('subject')}`.replace(/ · $/, '')
    case 'watch': return input.action === 'add' ? `조건 알림 넣기 · ${str('label')}`.replace(/ · $/, '') : input.action === 'remove' ? '조건 알림 지우기' : '조건 알림 보기'
    case 'route': return input.action === 'plan' ? '동선 확인' : `장소 찾기 · ${str('query')}`.replace(/ · $/, '')
    case 'pc': return input.action === 'screen' ? '화면 보기' : input.action === 'volume' ? `소리 ${input.mute === true ? '끄기' : input.mute === false ? '켜기' : `${String(input.level ?? '')}%`}` : `열기 · ${str('target')}`
  }
  const short = n.replace(/^mcp__[^_]+__/, '')
  if (/tasks?/.test(n) && /gtasks|task/.test(n)) return /tasklist/.test(short) ? `할 일 목록 ${verb(short, '확인')}` : /list/.test(short) ? '할 일 목록 확인' : `할 일 ${verb(short, '처리')}`
  if (/gcal|calendar|event/.test(n)) return `일정 ${verb(short, '처리')}`
  if (/gmail|mail/.test(n)) return `메일 ${verb(short, '처리')}`
  return short.replace(/_/g, ' ')
}

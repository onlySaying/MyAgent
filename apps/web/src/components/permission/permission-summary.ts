// Tool 입력을 한 줄로 요약합니다. (교재 10.2절 GetPermissionSummary)
// "무엇을 하려는지"를 사람이 한눈에 보고 허락할지 정할 수 있게 합니다.

export function permissionSummary(name: string, inputJson: string): string {
  let input: Record<string, unknown> = {}
  try {
    input = JSON.parse(inputJson || '{}') as Record<string, unknown>
  } catch {
    /* 그대로 */
  }

  switch (name) {
    case 'write_file':
      return `파일 쓰기: ${String(input.path ?? '')}`
    case 'edit_file':
      return `파일 고치기: ${String(input.path ?? '')}`
    case 'read_file':
      return `파일 읽기: ${String(input.path ?? '')}`
    case 'web_fetch':
      return `웹 페이지 읽기: ${String(input.url ?? '')}` // 허락할 때는 도메인만이 아니라 경로까지 보는 편이 낫다
    case 'web_search':
      return `웹 검색: "${String(input.query ?? '')}"`
    default: {
      if (name.startsWith('mcp__')) {
        const [, server, tool] = name.split('__')
        return `MCP ${server} · ${tool}`
      }
      return name
    }
  }
}

import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/github-dark.css'
import { useMemo } from 'react'

// 코드 블록입니다. 파일 이름의 확장자를 보고 언어를 정해 색을 입힙니다. (교재 8.5절 CodeBlock과 highlight.js)
// 교재는 JS Interop으로 highlight.js를 부르지만, React에서는 그냥 import해서 씁니다.

const EXTENSION_LANGUAGE: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', json: 'json',
  cs: 'csharp', cpp: 'cpp', h: 'cpp', hpp: 'cpp', py: 'python', md: 'markdown',
  yaml: 'yaml', yml: 'yaml', xml: 'xml', html: 'xml', css: 'css', sh: 'bash', ps1: 'powershell',
  csv: 'plaintext', txt: 'plaintext', ini: 'ini', sql: 'sql', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
}

export function languageOf(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSION_LANGUAGE[ext] ?? 'plaintext'
}

export function CodeBlock({ code, filePath, tone }: { code: string; filePath?: string; tone?: 'add' | 'remove' }) {
  const language = filePath ? languageOf(filePath) : 'plaintext'

  const html = useMemo(() => {
    // highlight.js는 글을 HTML 조각(<span class=...>)으로 바꿉니다. 원문의 <, > 같은 글자는 안전하게 바꿔서 돌려주므로
    // dangerouslySetInnerHTML로 넣어도 파일 안의 스크립트가 실행되지 않습니다.
    if (language === 'plaintext' || !hljs.getLanguage(language)) return hljs.highlight(code, { language: 'plaintext' }).value
    return hljs.highlight(code, { language, ignoreIllegals: true }).value
  }, [code, language])

  const border = tone === 'add' ? 'border-l-2 border-emerald-500/60' : tone === 'remove' ? 'border-l-2 border-red-500/60' : ''

  return (
    <pre className={`max-h-80 overflow-auto rounded-md bg-[#0d1117] p-3 text-xs leading-relaxed ${border}`}>
      <code className={`hljs language-${language}`} dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  )
}

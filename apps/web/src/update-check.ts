// 새 빌드가 나오면 화면을 알아서 새로 고친다.
// 아이폰 홈 화면 앱은 껐다 켜도 메모리에 남은 예전 화면을 그대로 이어 보여 줄 때가 많다(새로고침 버튼도 없다).
// 화면으로 돌아올 때마다(visibilitychange)와 5분마다 index.html을 새로 받아, 들어 있는 JS 파일 이름(내용 해시)이
// 지금 화면의 것과 다르면 새로 고친다. 입력 중인 글이 있으면 잃지 않게 기다린다.

const pattern = /\/assets\/index-[\w-]+\.js/

function current(): string | undefined {
  const s = [...document.scripts].find((x) => pattern.test(x.src))
  return s?.src.match(pattern)?.[0]
}

async function check(): Promise<void> {
  const mine = current()
  if (!mine) return // 개발 서버(Vite)에서는 하지 않는다
  try {
    const html = await (await fetch('/', { cache: 'no-store', headers: { accept: 'text/html' } })).text()
    const latest = html.match(pattern)?.[0]
    const typing = [...document.querySelectorAll('textarea')].some((t) => (t as HTMLTextAreaElement).value.trim())
    if (latest && latest !== mine && !typing) location.reload()
  } catch {
    /* 오프라인이면 다음에 */
  }
}

export function startUpdateCheck(): void {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check()
  })
  window.addEventListener('pageshow', () => void check()) // Safari가 예전 페이지를 기억에서 꺼내 보여 줄 때(bfcache)
  setInterval(() => void check(), 5 * 60_000)
}

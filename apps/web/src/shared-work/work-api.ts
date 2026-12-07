const base = '/api/workboard'
export async function post(url: string, body: object = {}) {
  const res = await fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-myagent-work': 'board' },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok)
    throw new Error(
      typeof data.message === 'string' ? data.message : '처리하지 못했어요.',
    )
  return data
}

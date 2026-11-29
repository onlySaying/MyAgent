import type { DeviceKind } from '@myagent/protocol'

// 이 기기가 누구인지 정합니다. (실시간 동기화 B단계)
// - id: 처음 열 때 한 번 만들어 localStorage에 둔다. 같은 브라우저의 탭들은 같은 기기다
// - 이름·종류: User-Agent로 짐작한다. localStorage의 myagent.deviceName이 있으면 그 이름을 쓴다(나중에 설정에서 바꿀 수 있게)

export interface DeviceIdentity {
  deviceId: string
  deviceName: string
  deviceKind: DeviceKind
}

function guess(): { name: string; kind: DeviceKind } {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return { name: 'iPhone', kind: 'phone' }
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return { name: 'iPad', kind: 'tablet' }
  // iPadOS의 Safari는 스스로를 Mac이라고 소개한다. 터치가 되는 Mac은 없으니 iPad로 본다
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? { name: 'Android 폰', kind: 'phone' } : { name: 'Android 태블릿', kind: 'tablet' }
  return { name: 'PC', kind: 'pc' }
}

export function deviceIdentity(): DeviceIdentity {
  let id = localStorage.getItem('myagent.deviceId')
  if (!id) {
    id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : fallbackId()
    // randomUUID는 HTTPS(보안 컨텍스트)에서만 있다. http://로 열었을 때를 위해 getRandomValues로 만든다
    localStorage.setItem('myagent.deviceId', id)
  }
  const g = guess()
  return { deviceId: id, deviceName: localStorage.getItem('myagent.deviceName') || g.name, deviceKind: g.kind }
}

function fallbackId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
}

// 노이·시안 목소리 재생기입니다. 서버가 문장마다 보내는 wav(/voice/…)를 받은 순서대로 이어서 튼다.
//   - 소리 켜기/끄기: 이 기기만의 설정(localStorage). 끄면 받은 것도 바로 멈춘다
//   - 브라우저(특히 iPhone Safari)는 사용자가 화면을 한 번 누르기 전에는 소리를 못 낸다. 처음 누를 때 같은 <audio>를
//     소리 없이 한 번 재생해 두면(unlock) 그 뒤로는 코드에서 틀 수 있다. 그래서 <audio> 하나를 계속 다시 쓴다
//   - 지금 말하는 캐릭터를 알린다(캐릭터 띠가 그 캐릭터를 들썩이게)
//   - 같은 기기에 노이·시안 화면이 여러 개 열려 있으면 하나만 소리를 낸다(마지막으로 보거나 누른 화면).
//     전에는 화면마다 같은 목소리를 거의 동시에 틀어서 "동굴처럼 울리고 두 목소리가 겹치는" 소리가 났다

type Listener = (agentId: string | undefined) => void

const KEY = 'myagent.voice'
const audio = typeof Audio !== 'undefined' ? new Audio() : undefined
const queue: { url: string; agentId: string }[] = []
const listeners = new Set<Listener>()
let playing: string | undefined
let unlocked = false

// 같은 기기의 화면끼리 "지금은 내가 말한다"를 알린다(BroadcastChannel은 같은 브라우저의 같은 주소끼리만 통한다)
const me = Math.random().toString(36).slice(2)
let speaker = true
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('myagent-voice') : undefined
channel?.addEventListener('message', (e: MessageEvent<{ claim?: string }>) => {
  if (e.data?.claim && e.data.claim !== me) {
    speaker = false
    stop() // 다른 화면이 맡았으면 이 화면은 바로 조용히
  }
})
function claim(): void {
  speaker = true
  channel?.postMessage({ claim: me })
}
if (typeof window !== 'undefined') {
  claim() // 새로 연 화면이 맡는다
  window.addEventListener('focus', claim)
  window.addEventListener('pointerdown', claim)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') claim()
  })
}

export function voiceEnabled(): boolean {
  return localStorage.getItem(KEY) !== '0'
}

export function setVoiceEnabled(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0')
  if (!on) stop()
}

export function onSpeaking(l: Listener): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function enqueueVoice(url: string, agentId: string): void {
  if (!audio || !voiceEnabled() || !speaker) return
  queue.push({ url, agentId })
  if (!playing) next()
}

export function stop(): void {
  queue.length = 0
  audio?.pause()
  setPlaying(undefined)
}

function setPlaying(id: string | undefined): void {
  playing = id
  for (const l of listeners) l(id)
}

function next(): void {
  const item = queue.shift()
  if (!audio || !item) return setPlaying(undefined)
  setPlaying(item.agentId)
  audio.src = item.url
  audio.play().catch(() => next()) // 아직 화면을 한 번도 안 눌렀으면 거절된다. 다음 것으로
}

if (audio) {
  audio.addEventListener('ended', next)
  audio.addEventListener('error', next)
  const unlock = () => {
    if (unlocked) return
    unlocked = true
    // 소리 없는 아주 짧은 wav. 사용자가 누른 순간에 한 번 틀어서 이 <audio>를 쓸 수 있게 만든다
    audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='
    audio.play().catch(() => (unlocked = false))
  }
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })
}

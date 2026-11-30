// 노이·시안 목소리 재생기입니다. 서버가 문장마다 보내는 wav(/voice/…)를 받은 순서대로 이어서 튼다.
//   - 소리 켜기/끄기: 이 기기만의 설정(localStorage). 끄면 받은 것도 바로 멈춘다
//   - 브라우저(특히 iPhone Safari)는 사용자가 화면을 한 번 누르기 전에는 소리를 못 낸다. 처음 누를 때 같은 <audio>를
//     소리 없이 한 번 재생해 두면(unlock) 그 뒤로는 코드에서 틀 수 있다. 그래서 <audio> 하나를 계속 다시 쓴다
//   - 지금 말하는 캐릭터를 알린다(캐릭터 띠가 그 캐릭터를 들썩이게)

type Listener = (agentId: string | undefined) => void

const KEY = 'myagent.voice'
const audio = typeof Audio !== 'undefined' ? new Audio() : undefined
const queue: { url: string; agentId: string }[] = []
const listeners = new Set<Listener>()
let playing: string | undefined
let unlocked = false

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
  if (!audio || !voiceEnabled()) return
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

import { useEffect, useRef, useState } from 'react'

// 음성 입력(1단계: 브라우저 내장 음성 인식, Web Speech API).
//   - 아이폰·아이패드 Safari: Apple 음성 인식(Siri와 같은 엔진). 처음 한 번 마이크·음성 인식 허락을 묻는다
//   - PC Chrome·Edge: Google·Microsoft 서버 인식. 소리가 그 회사 서버로 간다(PC에서 로컬로 하려면 다음 단계의 Whisper)
//   - Firefox 등 지원하지 않는 브라우저에서는 마이크 버튼을 숨긴다
// 말을 멈추면 인식이 끝나고, 끝난 글을 onFinal로 넘긴다(입력창이 받아서 바로 보낸다). 말하는 동안의 글은 interim으로 보여 준다.

interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

type Ctor = new () => Recognition
const RecognitionCtor: Ctor | undefined =
  (window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: Ctor }).webkitSpeechRecognition

export const speechSupported = !!RecognitionCtor

const ERRORS: Record<string, string> = {
  'not-allowed': '마이크 허락이 필요해요. 설정에서 이 사이트(또는 Safari)의 마이크·음성 인식을 허용해 주세요.',
  'service-not-allowed': '이 화면에서는 음성 인식을 쓸 수 없어요. Safari로 열거나, 설정 → Siri에서 음성 인식을 켜 주세요.',
  'audio-capture': '마이크를 찾지 못했어요.',
  network: '음성 인식 서버에 연결하지 못했어요.',
  'language-not-supported': '한국어 음성 인식을 지원하지 않는 브라우저예요.',
}

export function useSpeech(onFinal: (text: string) => void, onError: (message: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const rec = useRef<Recognition | null>(null)
  const finalText = useRef('')
  const final = useRef(onFinal)
  final.current = onFinal
  const fail = useRef(onError)
  fail.current = onError

  useEffect(() => () => {
    const current = rec.current
    rec.current = null
    current?.abort()
  }, [])

  const start = () => {
    if (!RecognitionCtor || listening) return
    const r = new RecognitionCtor()
    r.lang = 'ko-KR'
    r.interimResults = true
    r.continuous = false // 말을 멈추면 끝난다
    finalText.current = ''
    r.onresult = (e) => {
      if (rec.current !== r) return
      // Rebuild from the latest snapshot. Some browsers revise earlier segments.
      const results = Array.from(e.results)
      finalText.current = results.filter(part => part.isFinal).map(part => part[0].transcript.trim()).join(' ')
      setInterim(results.map(part => part[0].transcript.trim()).join(' '))
    }
    r.onerror = (e) => {
      finalText.current = ''
      if (e.error !== 'no-speech' && e.error !== 'aborted') fail.current(ERRORS[e.error] ?? `음성 인식 오류: ${e.error}`)
    }
    r.onend = () => {
      if (rec.current !== r) return
      setListening(false)
      setInterim('')
      rec.current = null
      const text = finalText.current.trim()
      if (text) final.current(text)
    }
    rec.current = r
    try {
      r.start()
      setListening(true)
    } catch (err) {
      fail.current(err instanceof Error ? err.message : String(err))
    }
  }

  const stop = () => rec.current?.stop() // 지금까지 들은 것으로 끝낸다(onend에서 보낸다)
  const cancel = () => {
    const current = rec.current
    rec.current = null
    finalText.current = ''
    setInterim('')
    setListening(false)
    current?.abort()
  }

  return { listening, interim, start, stop, cancel }
}

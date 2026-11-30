import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../../store'
import { agentStyle } from '../agent-style'
import { CommandPopup, matchCommands } from './CommandPopup'
import { ContextMeter } from './ContextMeter'
import { MAX_IMAGES, prepareImage, type PendingImage } from './image-prepare'
import { MentionPopup, mentionQuery } from './MentionPopup'
import { ModeSwitcher } from './ModeSwitcher'
import { ModelSelector } from './ModelSelector'

// 입력 영역입니다. Enter로 보내고 Shift+Enter로 줄을 바꿉니다. (교재 6.4·6.7~6.9절 ChatInput)
// 아래 줄에 Permission Mode와 에이전트마다의 Model 선택기가 붙습니다. 생각·Effort는 설정 패널에 있습니다.

export function ChatInput() {
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const sendChat = useApp((s) => s.sendChat)
  const cancel = useApp((s) => s.cancel)
  const busy = useApp((s) => s.busy)
  const queued = useApp((s) => s.queued)
  const agents = useApp((s) => s.settings?.agents)
  const connected = useApp((s) => s.connection === 'open')
  // ── 이미지 첨부 (교재 17장) ──
  // 📎 버튼으로 고르거나, 입력창에 붙여넣기(Ctrl+V)하거나, 화면에 끌어다 놓습니다. 보내기 전에 긴 변 1568px로 줄입니다(image-prepare.ts).
  const [images, setImages] = useState<PendingImage[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const setError = (message: string) => useApp.setState({ lastError: message })
  const addFiles = async (files: File[]) => {
    const room = MAX_IMAGES - images.length
    if (files.length > room) setError(`이미지는 한 번에 ${MAX_IMAGES}장까지예요.`)
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        const img = await prepareImage(file)
        setImages((prev) => (prev.length < MAX_IMAGES ? [...prev, img] : prev))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e)) // 형식이 다르거나 너무 크면 까닭을 알린다
      }
    }
  }

  // ── 끌어다 놓기 ──
  // 탐색기에서 이미지를 화면 아무 데나 끌어다 놓으면 첨부한다. 이게 없으면 브라우저가 기본 동작으로 그 파일을 새 탭에서 열어 버린다.
  // 창 전체에서 받는다(입력창만 노리기는 어렵다). 파일이 아닌 것(글자 끌기)은 건드리지 않는다.
  const addRef = useRef(addFiles)
  addRef.current = addFiles // 리스너는 한 번만 달고, 늘 최신 addFiles(지금 몇 장 있는지)를 부른다
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    let depth = 0 // dragenter/dragleave는 자식 요소를 지날 때마다 오므로 깊이로 센다
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault() // 이걸 해야 drop이 온다
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault() // 브라우저가 파일을 열지 않게
      depth = 0
      setDragging(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      const imgs = files.filter((f) => f.type.startsWith('image/'))
      if (imgs.length > 0) void addRef.current(imgs)
      else if (files.length > 0) useApp.setState({ lastError: '이미지 파일(PNG, JPEG, GIF, WebP)만 첨부할 수 있어요.' })
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const canSend = connected && (text.trim().length > 0 || images.length > 0)
  // 응답 중에도 보낼 수 있다. 서버 대기열에 들어가 차례가 오면 처리된다(교재 7.3·7.4절).

  const send = (override?: string) => {
    const value = (override ?? text).trim()
    if (!connected || (!value && images.length === 0)) return
    sendChat(value, images.map(({ mediaType, data }) => ({ mediaType, data })))
    setText('')
    setImages([])
    area.current?.focus()
  }

  const cycleMode = useApp((s) => s.cycleMode)

  // ── Command 팝업 (교재 13.6절) ──
  const commands = useApp((s) => s.settings?.commands)
  const [selected, setSelected] = useState(0)
  const [popupClosed, setPopupClosed] = useState(false) // Esc로 닫으면 입력이 바뀔 때까지 닫아 둔다
  const matches = popupClosed ? [] : matchCommands(text, commands)
  const pick = (name: string, run: boolean) => {
    if (run) send(name) //               Enter: 바로 실행
    else setText(name + ' ') //          Tab: 이름만 채우고 뒤에 지시를 이어 쓴다
    setSelected(0)
  }

  // ── @ Mention 팝업 (교재 15.2절) ──
  // 목록은 서버가 작업 폴더를 훑어 만든다. 입력이 바뀔 때마다 mention.query로 묻는다.
  const mention = useApp((s) => s.mention)
  const queryMention = useApp((s) => s.queryMention)
  const clearMention = useApp((s) => s.clearMention)
  const [mentionClosed, setMentionClosed] = useState(false)
  const mq = matches.length === 0 && !mentionClosed ? mentionQuery(text) : undefined
  const mentionOpen = !!mq && mention?.query === mq.query // 지금 쿼리에 대한 답이 와 있을 때만 그린다
  const mentionIndex = mention ? Math.min(selected, Math.max(mention.items.length - 1, 0)) : 0

  useEffect(() => {
    if (mq) queryMention(mq.query)
    else clearMention()
  }, [mq?.query]) // eslint-disable-line react-hooks/exhaustive-deps

  const replaceMention = (replacement: string) => {
    // 마지막 @부터 끝까지를 바꾼다.
    if (!mq) return
    setText(text.slice(0, mq.at) + replacement)
    setSelected(0)
    area.current?.focus()
  }
  const pickMention = (index: number, intoFolder: boolean) => {
    const item = mention?.items[index]
    if (!item) return
    if (intoFolder && item.kind === 'folder') replaceMention(`@${item.path}/`) // Tab: 폴더 안으로
    else replaceMention(`@${item.path} `)
    // Enter: "@경로 "를 넣고 닫는다. Claude Code처럼 @를 남겨서, 서버가 이 파일의 내용을 첨부한다(MentionMiddleware).
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen && mention && !e.nativeEvent.isComposing) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && mention.items.length > 0) {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setSelected((mentionIndex + step + mention.items.length) % mention.items.length)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && mention.items.length > 0) {
        e.preventDefault()
        pickMention(mentionIndex, false)
        return
      }
      if (e.key === 'Tab' && !e.shiftKey && mention.items.length > 0) {
        e.preventDefault()
        pickMention(mentionIndex, true)
        return
      }
      if (e.key === 'ArrowLeft' && mention.basePath) {
        // ←: 한 단계 위 폴더로. docs/weapons → docs/, docs → (맨 위)
        e.preventDefault()
        const up = mention.basePath.includes('/') ? mention.basePath.slice(0, mention.basePath.lastIndexOf('/')) + '/' : ''
        replaceMention(`@${up}`)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMentionClosed(true)
        return
      }
    }
    if (matches.length > 0 && !e.nativeEvent.isComposing) {
      const item = matches[Math.min(selected, matches.length - 1)]
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setSelected((selected + step + matches.length) % matches.length)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        pick(item.name, true)
        return
      }
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault()
        pick(item.name, false)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setPopupClosed(true)
        return
      }
    }
    if (e.key === 'Tab' && e.shiftKey) {
      // Shift+Tab: Permission Mode를 다음 것으로 돌린다(Claude Code와 같은 단축키). 교재는 JS Interop으로 잡는다.
      // "다음"은 서버가 정한다. 빠르게 여러 번 눌러도 정확하게 돈다.
      e.preventDefault()
      cycleMode()
      return
    }
    // 한글 입력 중(조합 중)에 누른 Enter는 글자를 확정하는 Enter라서 보내면 안 된다.
    // 교재 6.4절이 JS Interop으로 풀던 문제를 여기서는 isComposing 한 줄로 막는다.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="border-t border-white/10 px-4 py-3">
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center border-4 border-dashed border-sky-400/70 bg-sky-500/10">
          <span className="rounded-xl bg-black/70 px-5 py-3 text-lg text-white">여기에 놓으면 이미지를 첨부해요</span>
        </div>
      )}
      <div className="mx-auto w-full max-w-3xl">
        <CommandPopup items={matches} selected={Math.min(selected, matches.length - 1)} onPick={(c) => pick(c.name, true)} />
        {mentionOpen && mention && <MentionPopup data={mention} selected={mentionIndex} onPick={(i) => pickMention(i, true)} />}
      </div>
      <div className="mx-auto w-full max-w-3xl rounded-2xl border border-white/15 bg-white/5 p-2">
        {images.length > 0 && (
          // 미리보기(교재 17.3절 ImagePreview). ✕로 뺀다
          <div className="flex flex-wrap gap-2 px-2 pt-1">
            {images.map((img, i) => (
              <div key={i} className="relative">
                <img src={img.previewUrl} alt={img.name} title={img.name} className="h-16 w-16 rounded-md border border-white/15 object-cover" />
                <button
                  className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-black/80 text-xs text-white/80 hover:text-white"
                  title="빼기"
                  onClick={() => setImages(images.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          onPaste={(e) => {
            // 붙여넣은 것 중 이미지가 있으면 첨부한다(스크린샷을 바로 붙일 때 편하다)
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
            if (files.length > 0) {
              e.preventDefault()
              void addFiles(files)
            }
          }}
          ref={area}
          className="max-h-48 min-h-[44px] w-full resize-none bg-transparent px-2 py-1.5 outline-none placeholder:text-white/30"
          placeholder={connected ? `${agents?.map((a) => a.name).join('·') ?? ''}에게 말 걸기` : '서버에 연결하는 중…'}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setPopupClosed(false)
            setMentionClosed(false)
            setSelected(0)
          }}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="rounded-md border border-white/15 px-2 py-1 text-xs text-white/70 hover:bg-white/10 disabled:opacity-30"
              title={`이미지 첨부 (PNG, JPEG, GIF, WebP · ${MAX_IMAGES}장까지 · 붙여넣기도 됩니다)`}
              disabled={images.length >= MAX_IMAGES}
              onClick={() => fileInput.current?.click()}
            >
              📎
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              hidden
              onChange={(e) => {
                void addFiles([...(e.target.files ?? [])])
                e.target.value = '' // 같은 파일을 다시 고를 수 있게
              }}
            />
            <ModeSwitcher />
            {agents?.map((a) => (
              // 에이전트마다 Model을 고른다. 생각·Effort는 설정 패널에서.
              <span key={a.id} className="flex items-center gap-1">
                <span className={`text-xs ${agentStyle(a.id).text}`}>{a.name}</span>
                <ModelSelector agentId={a.id} />
                <ContextMeter agentId={a.id} />
              </span>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {busy && (
              <button
                className="rounded-lg border border-white/20 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10"
                title={queued > 0 ? `지금 응답을 멈추고 대기 중인 ${queued}개도 취소합니다` : '지금 응답을 멈춥니다'}
                onClick={cancel}
              >
                중지
              </button>
            )}
            <button
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium disabled:opacity-30"
              disabled={!canSend}
              onClick={() => send()}
            >
              {busy ? '대기열에 추가' : '보내기'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

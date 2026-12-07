import { useEffect, useEffectEvent, useRef } from 'react'
import type { CourseControls } from '@myagent/protocol'
import { post } from './work-api'

export function useCourseControls(
  id: string,
  enabled: boolean,
  serverSeq: number,
  generation: string | undefined,
  report: (s: string) => void,
) {
  const ref = useRef<HTMLDivElement>(null)
  const latestSeq = useEffectEvent(() => serverSeq)
  const message = useEffectEvent(report)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [id])
  useEffect(() => {
    const board = ref.current
    if (!enabled || !board) return
    let seq = latestSeq(),
      active = true,
      sending = false,
      dirty = false,
      jump = false,
      down = false
    const held = new Set<'ArrowLeft' | 'ArrowRight'>()
    function direction(): CourseControls['dir'] {
      const last = Array.from(held).at(-1)
      return last === 'ArrowLeft' ? -1 : last === 'ArrowRight' ? 1 : 0
    }
    async function flush() {
      if (sending) return
      sending = true
      try {
        while (dirty) {
          dirty = false
          if (active) seq = Math.max(seq, latestSeq())
          const controls = { dir: direction(), jump, down }
          jump = down = false
          try {
            const result = await post('/games/' + id + '/input', {
              seq,
              generation,
              controls,
            })
            seq = Math.max(seq, result.seq)
            if (active) message('')
          } catch (error) {
            if (active)
              message(
                error instanceof Error
                  ? error.message
                  : '입력을 전송하지 못했어요.',
              )
          }
        }
      } finally {
        sending = false
      }
    }
    function send() {
      dirty = true
      void flush()
    }
    function release() {
      const moving = held.size > 0
      held.clear()
      jump = down = false
      if (moving) send()
    }
    function key(e: KeyboardEvent) {
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
      const k = e.key
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(k))
        return
      e.preventDefault()
      if (e.repeat) return
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        if (e.type === 'keydown') held.add(k)
        else held.delete(k)
      } else if (e.type === 'keydown') {
        if (k === 'ArrowDown') down = true
        else jump = true
      } else return
      send()
    }
    const visibility = () => {
      if (document.hidden) release()
    }
    const heartbeat = setInterval(() => {
      if (held.size) send()
    }, 200)
    board.addEventListener('keydown', key)
    board.addEventListener('keyup', key)
    board.addEventListener('blur', release)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      active = false
      clearInterval(heartbeat)
      release()
      board.removeEventListener('keydown', key)
      board.removeEventListener('keyup', key)
      board.removeEventListener('blur', release)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [id, enabled, generation])
  return ref
}

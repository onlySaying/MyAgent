import { useEffect, useEffectEvent, useRef } from 'react'

type Direction = 'left' | 'right'
export type StageMove = Direction | 'hopLeft' | 'hopRight'

// The core accepts one move per 260 ms. Leave room for it to publish the new position.
const stepMs = 275
const chordMs = 35

export function useStageKeyboard(
  enabled: boolean,
  facing: number,
  move: (action: StageMove) => Promise<void>,
) {
  const scene = useRef<HTMLDivElement>(null)
  const sendMove = useEffectEvent(move)
  const lastFacing = useEffectEvent((): Direction =>
    facing < 0 ? 'left' : 'right',
  )

  useEffect(() => {
    scene.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const board = scene.current
    if (!board || !enabled) return
    const held = new Set<Direction>()
    let tap: Direction | undefined
    let jump: Direction | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let ready = 0
    let sending = false
    let disposed = false

    function direction() {
      return Array.from(held).at(-1)
    }
    function schedule(delay = 0) {
      if (
        disposed ||
        sending ||
        timer !== undefined ||
        (!held.size && !tap && !jump)
      )
        return
      timer = setTimeout(step, Math.max(delay, ready - performance.now(), 0))
    }
    async function step() {
      timer = undefined
      const dir = jump ?? tap ?? direction()
      if (!dir) return
      const action = jump ? (dir === 'left' ? 'hopLeft' : 'hopRight') : dir
      tap = jump = undefined
      sending = true
      try {
        await sendMove(action)
      } finally {
        sending = false
        ready = performance.now() + stepMs
        schedule()
      }
    }
    function reset() {
      held.clear()
      tap = jump = undefined
      clearTimeout(timer)
      timer = undefined
    }
    function keydown(e: KeyboardEvent) {
      if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
      const dir =
        e.key === 'ArrowLeft'
          ? 'left'
          : e.key === 'ArrowRight'
            ? 'right'
            : undefined
      const jumping = e.code === 'Space' || e.key === ' ' || e.key === 'ArrowUp'
      if (!dir && !jumping) return
      e.preventDefault()
      if (e.repeat) return
      if (dir) {
        held.add(dir)
        tap = dir
        if (jump) jump = dir
      } else {
        jump = direction() ?? tap ?? lastFacing()
      }
      // Give a direction and jump pressed together a chance to become one hop.
      schedule(chordMs)
    }
    function keyup(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') held.delete('left')
      if (e.key === 'ArrowRight') held.delete('right')
    }
    function visibility() {
      if (document.hidden) reset()
    }

    board.addEventListener('keydown', keydown)
    board.addEventListener('keyup', keyup)
    board.addEventListener('blur', reset)
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      reset()
      board.removeEventListener('keydown', keydown)
      board.removeEventListener('keyup', keyup)
      board.removeEventListener('blur', reset)
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [enabled])
  return scene
}

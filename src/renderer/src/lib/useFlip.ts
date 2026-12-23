import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)'

type Box = { x: number; y: number }

/**
 * FLIP for a grid of keyed children (`data-key`): after every render in which `deps` changed,
 * children that moved slide from their old spot to the new one, and children that appeared fade
 * up with a short stagger. Positions are measured relative to the host, so scrolling between
 * renders does not read as movement. Transforms only; nothing reflows twice.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, deps: unknown[]): void {
  const last = useRef<Map<string, Box>>(new Map())

  const measure = (host: HTMLElement): Map<string, { el: HTMLElement; box: Box }> => {
    const origin = host.getBoundingClientRect()
    const out = new Map<string, { el: HTMLElement; box: Box }>()
    for (const el of host.querySelectorAll<HTMLElement>(':scope > [data-key]')) {
      const key = el.dataset.key
      if (!key) continue
      const r = el.getBoundingClientRect()
      out.set(key, { el, box: { x: r.left - origin.left, y: r.top - origin.top } })
    }
    return out
  }

  useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    const now = measure(host)
    const quick = reducedMotion()
    let fresh = 0
    for (const [key, { el, box }] of now) {
      const prev = last.current.get(key)
      if (quick) continue
      if (prev) {
        const dx = prev.x - box.x
        const dy = prev.y - box.y
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 520, easing: SPRING })
        }
      } else {
        el.animate(
          [
            { opacity: 0, transform: 'translateY(14px) scale(0.985)' },
            { opacity: 1, transform: 'none' }
          ],
          { duration: 420, delay: Math.min(fresh, 14) * 26, easing: SPRING, fill: 'backwards' }
        )
        fresh++
      }
    }
    last.current = new Map([...now].map(([k, v]) => [k, v.box]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  // Resizes move everything without a state change: resync silently.
  useEffect(() => {
    const host = ref.current
    if (!host) return
    const ro = new ResizeObserver(() => {
      last.current = new Map([...measure(host)].map(([k, v]) => [k, v.box]))
    })
    ro.observe(host)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

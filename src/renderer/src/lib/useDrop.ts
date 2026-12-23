import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

type Box = { start: number; size: number }
export type DropAxis = 'x' | 'y'

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Drives a "water drop" selection indicator: an absolutely positioned element that sits
 * behind a row (axis 'x') or column (axis 'y') of options and slides to the active one with a
 * stretch-then-squash motion (the leading edge reaches out, the tail catches up, the body
 * bulges and settles).
 *
 * The drop element must be a child of the options' container, and each option must carry
 * `data-key="<value>"`. An `active` key that matches nothing hides the drop.
 * Returns the ref to attach to the drop element.
 */
export function useDrop(active: string, axis: DropAxis = 'x'): RefObject<HTMLDivElement | null> {
  const dropRef = useRef<HTMLDivElement>(null)
  const prev = useRef<Box | null>(null)
  const anim = useRef<Animation | null>(null)
  const horizontal = axis === 'x'

  const measure = (key: string): Box | null => {
    if (!key) return null
    const host = dropRef.current?.parentElement
    const el = host?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
    if (!el) return null
    return horizontal ? { start: el.offsetLeft, size: el.offsetWidth } : { start: el.offsetTop, size: el.offsetHeight }
  }

  const place = (box: Box): void => {
    const drop = dropRef.current
    if (!drop) return
    if (horizontal) {
      drop.style.left = `${box.start}px`
      drop.style.width = `${box.size}px`
    } else {
      drop.style.top = `${box.start}px`
      drop.style.height = `${box.size}px`
    }
    drop.style.opacity = '1'
  }

  useLayoutEffect(() => {
    const drop = dropRef.current
    if (!drop) return
    const to = measure(active)
    if (!to) {
      drop.style.opacity = '0'
      prev.current = null
      return
    }
    const from = prev.current
    prev.current = to
    place(to)
    if (!from || (from.start === to.start && from.size === to.size)) return
    anim.current?.cancel()
    if (reducedMotion()) return

    const lo = Math.min(from.start, to.start)
    const hi = Math.max(from.start + from.size, to.start + to.size)
    const px = (n: number): string => `${n}px`
    const frame = (start: number, size: number): Record<string, string> =>
      horizontal ? { left: px(start), width: px(size) } : { top: px(start), height: px(size) }
    // Thin along the cross axis while stretched, bulge on arrival.
    const thin = horizontal ? 'scaleY(0.78)' : 'scaleX(0.84)'
    const bulge = horizontal ? 'scaleY(1.14) scaleX(0.94)' : 'scaleX(1.08) scaleY(0.94)'
    const settle = horizontal ? 'scaleY(0.96) scaleX(1.03)' : 'scaleX(0.97) scaleY(1.03)'
    // Scale the duration a little with the distance so short hops stay snappy.
    const dist = Math.abs(to.start - from.start)
    const duration = Math.round(Math.min(680, Math.max(420, 380 + dist * 0.8)))
    anim.current = drop.animate(
      [
        // reach: the leading edge shoots out and the body thins
        { ...frame(from.start, from.size), transform: 'none', offset: 0, easing: 'cubic-bezier(0.25, 0.9, 0.35, 1)' },
        // fully stretched across both options
        { ...frame(lo, hi - lo), transform: thin, offset: 0.4, easing: 'cubic-bezier(0.45, 0, 0.2, 1)' },
        // the tail catches up and the body bulges on arrival
        { ...frame(to.start, to.size), transform: bulge, offset: 0.76, easing: 'cubic-bezier(0.3, 0.6, 0.4, 1)' },
        { ...frame(to.start, to.size), transform: settle, offset: 0.9, easing: 'ease-out' },
        { ...frame(to.start, to.size), transform: 'none', offset: 1 }
      ],
      { duration, easing: 'linear', fill: 'none' }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // Re-align without animating when the host resizes (window resize, font load, label change).
  useEffect(() => {
    const host = dropRef.current?.parentElement
    if (!host) return
    const ro = new ResizeObserver(() => {
      const box = measure(active)
      if (box) {
        prev.current = box
        place(box)
      }
    })
    ro.observe(host)
    for (const child of host.children) ro.observe(child)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  return dropRef
}

/**
 * Squash-and-stretch for a switch knob travelling between two positions.
 * Sets the final transform synchronously, then plays the overshoot animation.
 */
export function animateKnob(knob: HTMLElement, fromX: number, toX: number): void {
  knob.style.transform = `translateX(${toX}px)`
  if (reducedMotion()) return
  const dir = toX >= fromX ? 1 : -1
  const mid = (fromX + toX) / 2
  knob.animate(
    [
      { transform: `translateX(${fromX}px) scale(1)`, offset: 0, easing: 'cubic-bezier(0.3, 0.9, 0.4, 1)' },
      { transform: `translateX(${mid}px) scaleX(1.5) scaleY(0.78)`, offset: 0.42, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
      { transform: `translateX(${toX + dir * 1.5}px) scaleX(0.88) scaleY(1.12)`, offset: 0.74, easing: 'ease-out' },
      { transform: `translateX(${toX}px) scaleX(1.04) scaleY(0.97)`, offset: 0.9, easing: 'ease-out' },
      { transform: `translateX(${toX}px) scale(1)`, offset: 1 }
    ],
    { duration: 420, easing: 'linear', fill: 'none' }
  )
}

/**
 * Liquid entrance for a tab pane: each card squashes in from the direction of travel
 * (`dir` is +1 when moving to a tab on the right, -1 for the left), overshoots and settles,
 * with a short stagger so the pane appears to flow in behind the nav drop.
 */
export function animateEnter(host: HTMLElement, dir: number, axis: DropAxis = 'x'): void {
  const kids = Array.from(host.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && !el.hasAttribute('data-no-enter')
  )
  for (const el of kids) for (const a of el.getAnimations()) a.cancel()
  if (reducedMotion()) return
  // With the rail, tabs sit in a column, so the pane flows in from above or below instead.
  const vertical = axis === 'y'
  const from = vertical ? `translate(0, ${dir * 26 - 8}px)` : `translate(${dir * 30}px, -12px)`
  const over = vertical ? `translate(0, ${-dir * 4}px)` : `translate(${-dir * 5}px, 3px)`
  const settle = vertical ? `translate(0, ${dir * 1.2}px)` : `translate(${dir * 1.5}px, 0)`
  kids.forEach((el, i) => {
    el.style.transformOrigin = '50% 0%'
    el.animate(
      [
        // arrives compressed and stretched sideways, like the drop reaching out
        { opacity: 0, transform: `${from} scaleX(1.07) scaleY(0.84)`, offset: 0, easing: 'cubic-bezier(0.25, 0.9, 0.35, 1)' },
        // lands past its mark and bulges tall
        { opacity: 1, transform: `${over} scaleX(0.985) scaleY(1.045)`, offset: 0.6, easing: 'cubic-bezier(0.3, 0.6, 0.4, 1)' },
        { opacity: 1, transform: `${settle} scaleX(1.004) scaleY(0.985)`, offset: 0.84, easing: 'ease-out' },
        { opacity: 1, transform: 'none', offset: 1 }
      ],
      { duration: 540, delay: i * 55, easing: 'linear', fill: 'backwards' }
    )
  })
}

/**
 * Opening/closing motion for a dropdown menu. The menu drops out of its trigger squashed,
 * overshoots past full height and settles; closing is the same shape in reverse, faster.
 * `up` flips the travel direction for menus that open above the trigger.
 */
export function animateMenu(el: HTMLElement, mode: 'open' | 'close', up = false): Animation {
  const oy = up ? 1 : -1
  const quick = reducedMotion()
  if (mode === 'open') {
    return el.animate(
      [
        { opacity: 0, transform: `translateY(${oy * 10}px) scaleY(0.55) scaleX(1.06)`, offset: 0, easing: 'cubic-bezier(0.25, 0.9, 0.35, 1)' },
        { opacity: 1, transform: `translateY(${-oy * 3}px) scaleY(1.06) scaleX(0.985)`, offset: 0.6, easing: 'cubic-bezier(0.3, 0.6, 0.4, 1)' },
        { opacity: 1, transform: 'translateY(0) scaleY(0.985) scaleX(1.004)', offset: 0.84, easing: 'ease-out' },
        { opacity: 1, transform: 'none', offset: 1 }
      ],
      { duration: quick ? 1 : 440, easing: 'linear', fill: 'both' }
    )
  }
  return el.animate(
    [
      { opacity: 1, transform: 'none', offset: 0, easing: 'ease-out' },
      { opacity: 1, transform: `translateY(${-oy * 2}px) scaleY(1.04) scaleX(0.99)`, offset: 0.3, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
      { opacity: 0, transform: `translateY(${oy * 8}px) scaleY(0.6) scaleX(1.05)`, offset: 1 }
    ],
    { duration: quick ? 1 : 200, easing: 'linear', fill: 'forwards' }
  )
}

import type { JSX } from 'react'
import { useLayoutEffect, useMemo, useRef } from 'react'

/**
 * A tiny inline-SVG line of view counts. When the points change the stroke draws itself in
 * (stroke-dashoffset), so a refresh reads as growth rather than a swap.
 */
export function Sparkline({ points, height = 28, className = '' }: { points: number[]; height?: number; className?: string }): JSX.Element | null {
  const pathRef = useRef<SVGPathElement>(null)
  const W = 100
  const d = useMemo(() => {
    if (points.length < 2) return { line: '', area: '' }
    const min = Math.min(...points)
    const max = Math.max(...points)
    const span = max - min || 1
    const pad = 2
    const xs = points.map((_, i) => (i / (points.length - 1)) * W)
    const ys = points.map((p) => pad + (1 - (p - min) / span) * (height - pad * 2))
    // Catmull-Rom → cubic Bézier for a soft line.
    let line = `M${xs[0].toFixed(2)},${ys[0].toFixed(2)}`
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = i > 0 ? i - 1 : i
      const p3 = i + 2 < points.length ? i + 2 : i + 1
      const c1x = xs[i] + (xs[i + 1] - xs[p0]) / 6
      const c1y = ys[i] + (ys[i + 1] - ys[p0]) / 6
      const c2x = xs[i + 1] - (xs[p3] - xs[i]) / 6
      const c2y = ys[i + 1] - (ys[p3] - ys[i]) / 6
      line += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${xs[i + 1].toFixed(2)},${ys[i + 1].toFixed(2)}`
    }
    const area = `${line} L${W},${height} L0,${height} Z`
    return { line, area }
  }, [points, height])

  useLayoutEffect(() => {
    const el = pathRef.current
    if (!el || !d.line) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const len = el.getTotalLength()
    el.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }], {
      duration: 420,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
    })
  }, [d.line])

  if (!d.line) return null
  return (
    <svg className={`spark ${className}`} viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="spark__fill" d={d.area} />
      <path ref={pathRef} className="spark__line" d={d.line} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

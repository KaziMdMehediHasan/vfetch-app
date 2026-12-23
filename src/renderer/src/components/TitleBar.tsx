import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'

/**
 * The mark: a large play triangle with a small wedge tucked at its lower left, pointing in.
 * `duo` (on Gunmetal): lime wedge, white triangle. `red`: Signal Red, for light grounds.
 * `mono`: currentColor, for use inside buttons. At 24 px and below the gap widens so the two
 * pieces stay distinct.
 */
export function Logo({ size = 18, variant = 'red' }: { size?: number; variant?: 'duo' | 'red' | 'mono' }): JSX.Element {
  // Geometry traced from the sheet, in a 24-unit box: the big triangle's vertical left edge spans
  // the full height with its apex on the mid-line; the small piece is a right triangle filling the
  // lower-left quadrant (flat top on the mid-line, vertical right edge, hypotenuse to the baseline).
  // Measured from the supplied 248 px logo: white x 123–194 / y 68–179, lime x 49–115 / y 124–179.
  const top = 2.8
  const bottom = 21.2
  const mid = 12
  const bigLeft = 12.16
  const gap = size <= 24 ? 1.9 : 1.31 // wider cut at small sizes so the pieces stay distinct
  const smallRight = bigLeft - gap
  const big = `M${bigLeft} ${top} L24 ${mid} L${bigLeft} ${bottom} Z`
  const small = `M0 ${mid} L${smallRight.toFixed(2)} ${mid} L${smallRight.toFixed(2)} ${bottom} Z`
  // Duo follows the theme: lime wedge + white play on dark, all Red on light (see global.css).
  const wedge = variant === 'duo' ? 'var(--logo-wedge, #D2F542)' : variant === 'red' ? '#E5383B' : 'currentColor'
  const tri = variant === 'duo' ? 'var(--logo-tri, #FFFFFF)' : variant === 'red' ? '#E5383B' : 'currentColor'
  // A thin same-colour stroke with round joins gives the softened corners of the original.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={small} style={{ fill: wedge, stroke: wedge }} strokeWidth={0.6} strokeLinejoin="round" />
      <path d={big} style={{ fill: tri, stroke: tri }} strokeWidth={0.6} strokeLinejoin="round" />
    </svg>
  )
}

export function TitleBar(): JSX.Element {
  const isMac = window.api.platform === 'darwin'
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void window.api.windowIsMaximized().then(setMaximized)
    return window.api.onWindowMaximized(setMaximized)
  }, [])

  const [full, setFull] = useState(false)
  useEffect(() => {
    void window.api.windowIsFullscreen().then(setFull)
    return window.api.onWindowFullscreen(setFull)
  }, [])

  return (
    <header className={`titlebar${isMac && !full ? ' titlebar--mac' : ''}`}>
      <div className="titlebar__brand">
        <span className="titlebar__logo">
          <Logo variant="duo" />
        </span>
        VFetch
        <span className="titlebar__tag">Download videos, record streams, transcribe, and convert.</span>
      </div>
      {!isMac && (
        <div className="winctl">
          <button className="winctl__btn" title="Minimize" onClick={() => void window.api.windowMinimize()}>
            <Minus size={15} />
          </button>
          <button
            className="winctl__btn"
            title={maximized ? 'Restore' : 'Maximize'}
            onClick={() => void window.api.windowToggleMaximize()}
          >
            {maximized ? <Copy size={13} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} />}
          </button>
          <button className="winctl__btn winctl__btn--close" title="Close" onClick={() => void window.api.windowClose()}>
            <X size={16} />
          </button>
        </div>
      )}
    </header>
  )
}

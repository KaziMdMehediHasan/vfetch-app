import type { JSX } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from 'react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { animateKnob, animateMenu, useDrop } from '../lib/useDrop'
import { Check, ChevronDown } from 'lucide-react'

type GlassProps = HTMLAttributes<HTMLDivElement> & {
  liquid?: boolean
  lg?: boolean
  pill?: boolean
  flat?: boolean
  ref?: Ref<HTMLDivElement>
}

export function Glass({ liquid, lg, pill, flat, className = '', ...rest }: GlassProps): JSX.Element {
  const cls = [
    'glass',
    liquid ? 'glass--liquid' : '',
    lg ? 'glass--lg' : '',
    pill ? 'glass--pill' : '',
    flat ? 'glass--flat' : '',
    className
  ]
    .filter(Boolean)
    .join(' ')
  return <div className={cls} {...rest} />
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  icon?: boolean
  danger?: boolean
  ok?: boolean
}

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  danger,
  ok,
  className = '',
  ...rest
}: ButtonProps): JSX.Element {
  const cls = [
    'btn',
    variant !== 'default' ? `btn--${variant}` : '',
    size !== 'md' ? `btn--${size}` : '',
    icon ? 'btn--icon' : '',
    danger ? 'btn--danger' : '',
    ok ? 'btn--ok' : '',
    className
  ]
    .filter(Boolean)
    .join(' ')
  return <button type="button" className={cls} {...rest} />
}

export interface SegOption<T extends string> {
  value: T
  label: ReactNode
  disabled?: boolean
}

/**
 * Segmented control. Default: a sunken track with a thumb that travels on Bouncy.
 * `chips`: separate outlined pills where the selected one is Glass / Accent (formats, quality).
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  small,
  chips
}: {
  value: T
  options: SegOption<T>[]
  onChange: (v: T) => void
  small?: boolean
  chips?: boolean
}): JSX.Element {
  const dropRef = useDrop(chips ? '' : value)
  return (
    <div className={`seg${small ? ' seg--sm' : ''}${chips ? ' seg--chips' : ''}`} role="radiogroup">
      <div ref={dropRef} className="drop" aria-hidden="true" />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          data-key={o.value}
          aria-checked={o.value === value}
          disabled={o.disabled}
          className={`seg__opt${o.value === value ? ' is-active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const KNOB_TRAVEL = 18

export function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }): JSX.Element {
  const knob = useRef<HTMLSpanElement>(null)
  const prev = useRef(on)
  useLayoutEffect(() => {
    const el = knob.current
    if (!el) return
    if (prev.current !== on) animateKnob(el, prev.current ? KNOB_TRAVEL : 0, on ? KNOB_TRAVEL : 0)
    else el.style.transform = `translateX(${on ? KNOB_TRAVEL : 0}px)`
    prev.current = on
  }, [on])
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`switch${on ? ' is-on' : ''}`}
      onClick={() => onChange(!on)}
    >
      <span ref={knob} className="switch__knob" aria-hidden="true" />
    </button>
  )
}

export function Toggle({
  label,
  on,
  onChange
}: {
  label: ReactNode
  on: boolean
  onChange: (v: boolean) => void
}): JSX.Element {
  return (
    <label className="toggle" onClick={(e) => e.preventDefault()}>
      <Switch on={on} onChange={onChange} />
      <span onClick={() => onChange(!on)}>{label}</span>
    </label>
  )
}

export function Progress({
  value,
  state = 'active'
}: {
  value: number
  state?: 'active' | 'done' | 'paused' | 'err' | 'indeterminate'
}): JSX.Element {
  return (
    <div className={`prog${state !== 'active' ? ` prog--${state}` : ''}`}>
      <div className="prog__fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function Chip({
  children,
  tone,
  className = '',
  title
}: {
  children: ReactNode
  tone?: 'accent' | 'warn' | 'ok' | 'err' | 'solid'
  className?: string
  title?: string
}): JSX.Element {
  return (
    <span className={`chip${tone ? ` chip--${tone}` : ''} ${className}`} title={title}>
      {children}
    </span>
  )
}

export function Spinner(): JSX.Element {
  return <span className="spin" />
}

export function Checkbox({ on }: { on: boolean }): JSX.Element {
  return <span className={`check${on ? ' is-on' : ''}`}>{on && <Check size={13} strokeWidth={3} />}</span>
}

export function Empty({ icon, title, sub, action }: { icon: ReactNode; title: string; sub?: string; action?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      <div className="empty__icon">{icon}</div>
      <p className="empty__title">{title}</p>
      {sub && <p className="empty__sub">{sub}</p>}
      {action}
    </div>
  )
}

export type SelectOption<T extends string> = { value: T; label: string }

type MenuPos = { left: number; width: number; top?: number; bottom?: number; up: boolean }

/**
 * A glass dropdown. The menu opens with the squash-and-stretch motion and the highlight is the
 * same sliding water drop used by the nav, following the hovered or keyboard-focused option.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  minWidth = 150
}: {
  value: T
  options: SelectOption<T>[]
  onChange: (v: T) => void
  minWidth?: number
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState<T>(value)
  const [pos, setPos] = useState<MenuPos | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const closing = useRef<Animation | null>(null)
  const dropRef = useDrop(open ? hi : '', 'y')
  const current = options.find((o) => o.value === value)

  const openMenu = (): void => {
    const el = trigger.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const width = Math.max(r.width, minWidth, 200)
    const estimate = options.length * 36 + 12
    const below = window.innerHeight - r.bottom - 12
    const up = below < estimate && r.top > below
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
    setPos(up ? { left, width, bottom: window.innerHeight - r.top + 6, up } : { left, width, top: r.bottom + 6, up })
    setHi(value)
    closing.current?.cancel()
    closing.current = null
    setOpen(true)
  }

  const closeMenu = (): void => {
    const el = menu.current
    if (!el || closing.current) {
      if (!el) setOpen(false)
      return
    }
    const a = animateMenu(el, 'close', pos?.up ?? false)
    closing.current = a
    a.onfinish = () => {
      closing.current = null
      setOpen(false)
    }
  }

  const choose = (v: T): void => {
    if (v !== value) onChange(v)
    closeMenu()
    trigger.current?.focus()
  }

  // Play the open motion once the menu is in the DOM.
  useLayoutEffect(() => {
    if (open && menu.current) animateMenu(menu.current, 'open', pos?.up ?? false)
  }, [open, pos?.up])

  // Close on outside press, Escape, scroll or resize.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (menu.current?.contains(t) || trigger.current?.contains(t)) return
      closeMenu()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        closeMenu()
        trigger.current?.focus()
      }
    }
    const onAway = (): void => closeMenu()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    document.addEventListener('scroll', onAway, true)
    window.addEventListener('resize', onAway)
    window.addEventListener('blur', onAway)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('scroll', onAway, true)
      window.removeEventListener('resize', onAway)
      window.removeEventListener('blur', onAway)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const onTriggerKey = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      openMenu()
      return
    }
    if (!open) return
    const i = options.findIndex((o) => o.value === hi)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHi(options[Math.min(options.length - 1, i + 1)].value)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHi(options[Math.max(0, i - 1)].value)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      choose(hi)
    } else if (e.key === 'Tab') {
      closeMenu()
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`select${open ? ' is-open' : ''}`}
        style={{ minWidth }}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onTriggerKey}
      >
        <span className="select__label">{current?.label ?? value}</span>
        <ChevronDown size={15} className="select__chev" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menu}
            className={`menu glass glass--lg${pos.up ? ' menu--up' : ''}`}
            role="listbox"
            style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}
          >
            <div ref={dropRef} className="drop" aria-hidden="true" />
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={o.value === value}
                data-key={o.value}
                className={`menu__item${o.value === hi ? ' is-hi' : ''}${o.value === value ? ' is-selected' : ''}`}
                onMouseEnter={() => setHi(o.value)}
                onClick={() => choose(o.value)}
              >
                <span>{o.label}</span>
                {o.value === value && <Check size={14} />}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}

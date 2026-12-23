import type { JSX } from 'react'
import { AlertCircle, Check, Info } from 'lucide-react'
import { Glass } from './ui'
import type { ToastKind } from '../store'

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
}

export function Toasts({ items }: { items: ToastItem[] }): JSX.Element {
  return (
    <div className="toasts">
      {items.map((t) => (
        <Glass liquid key={t.id} className={`toast toast--${t.kind}`}>
          {t.kind === 'ok' ? (
            <span className="state-ico state-ico--ok">
              <Check size={15} strokeWidth={3} />
            </span>
          ) : t.kind === 'err' ? (
            <span className="state-ico state-ico--err">
              <AlertCircle size={15} />
            </span>
          ) : (
            <Info size={16} />
          )}
          {t.message}
        </Glass>
      ))}
    </div>
  )
}

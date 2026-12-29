import type { InputHTMLAttributes } from 'react'
import { firstLine } from '../../lib/search'

/** Dłuższego wersu nie przyjmie baza. */
const MAX = 120

interface LineInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string
  value: string
  onChange: (text: string) => void
}

/** Pole na jeden wers. Z wklejonej zwrotki zostaje pierwszy, bo całego tekstu nie wolno nam trzymać. */
export function LineInput({ label, value, onChange, ...input }: LineInputProps) {
  return (
    <label style={{ display: 'block', marginBottom: 14 }}>
      <span className="t-label" style={{ display: 'block', marginBottom: 6 }}>{label}</span>
      <input className="field" style={{ paddingLeft: 14 }} maxLength={MAX} autoComplete="off" enterKeyHint="done" {...input}
        value={value}
        onChange={e => onChange(e.target.value)}
        onPaste={e => {
          const text = e.clipboardData.getData('text')
          if (!/[\r\n]/.test(text)) return
          e.preventDefault()
          const field = e.currentTarget
          field.setRangeText(firstLine(text), field.selectionStart ?? 0, field.selectionEnd ?? value.length, 'end')
          onChange(field.value.slice(0, MAX))
        }} />
    </label>
  )
}

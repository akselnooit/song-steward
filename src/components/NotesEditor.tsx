import { useEffect, useRef, useState } from 'react'
import { Bold, Check } from 'lucide-react'
import { NotesStatus } from './NotesStatus'
import type { NotesSaveState } from '../hooks/useNotesAutosave'
import { useVisualViewport } from '../hooks/useVisualViewport'
import { listStart, notesHtml, notesText } from '../lib/notesFormat'

const lineOf = (node: Node | null): HTMLElement | null =>
  (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('li, div') ?? null

/** „- " albo „1. " na początku wiersza zamienia się w listę. */
function startList(root: HTMLElement) {
  const caret = window.getSelection()
  const text = caret?.anchorNode
  if (!caret?.isCollapsed || text?.nodeType !== Node.TEXT_NODE || !root.contains(text)) return
  const before = text.previousSibling
  if ((before && before.nodeName !== 'BR') || lineOf(text)?.nodeName === 'LI') return
  // Klawiatura z podpowiedziami oddaje cały wyraz naraz, więc za znakiem listy może już coś stać.
  const at = caret.anchorOffset
  const list = listStart((text.nodeValue ?? '').slice(0, at))
  if (!list) return
  caret.setBaseAndExtent(text, 0, text, list.length)
  document.execCommand('delete')
  document.execCommand(list.from === null ? 'insertUnorderedList' : 'insertOrderedList')
  const item = lineOf(caret.anchorNode)
  // Przeglądarka bywa, że przepisuje wiersz do nowego węzła, a kursor zostawia na początku.
  let start: Node | null | undefined = item
  while (start && start.nodeType !== Node.TEXT_NODE) start = start.firstChild
  if (start && at > list.length) caret.collapse(start, Math.min(at - list.length, start.nodeValue!.length))
  if (list.from !== null && item?.nodeName === 'LI' && list.from !== numberOf(item)) item.setAttribute('value', String(list.from))
}

function numberOf(item: Element): number {
  const before = item.previousElementSibling
  return Number(item.getAttribute('value')) || (before ? numberOf(before) + 1 : 1)
}

/** Enter powiela punkt razem z jego numerem, a następny ma mieć następny. */
function continueList() {
  const item = lineOf(window.getSelection()?.anchorNode ?? null)
  if (item?.nodeName === 'LI' && item.previousElementSibling?.hasAttribute('value')) item.removeAttribute('value')
}

/**
 * Pełnoekranowy edytor notatki — wzorzec z Notatek iOS i Google Keep.
 *
 * Pole zajmuje całą dostępną wysokość i przewija się SAMO, natywnie, a treścią
 * i karetką w całości zarządza przeglądarka: React wstawia notatkę raz, przy
 * otwarciu, i potem już tylko ją odczytuje. Dawniejsze przeliczanie wysokości
 * pola na każde naciśnięcie klawisza rozjeżdżało karetkę z tekstem w WebKicie.
 * Jedyne, co liczymy, to wysokość warstwy — żeby pole kończyło się nad klawiaturą.
 */
export function NotesEditor({ value, onChange, state, onClose }: {
  value: string
  onChange: (v: string) => void
  state: NotesSaveState
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const first = useRef(value)
  const box = useVisualViewport(true)
  const [bold, setBold] = useState(false)

  // Raz, przy otwarciu: treść, kursor na końcu notatki i widok jej końca, bo
  // dopisywanie to najczęstszy powód wejścia w notatkę.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = notesHtml(first.current)
    document.execCommand('defaultParagraphSeparator', false, 'div')
    document.execCommand('styleWithCSS', false, 'false')
    el.focus()
    let end: Node = el
    while (end.lastChild && end.lastChild.nodeName !== 'BR') end = end.lastChild
    window.getSelection()?.collapse(end, end.nodeType === Node.TEXT_NODE ? end.nodeValue!.length : 0)
    el.scrollTop = el.scrollHeight

    const showBold = () => { if (document.activeElement === el) setBold(document.queryCommandState('bold')) }
    // Telefon sam proponuje kursywę i podkreślenie, a tych notatka nie zna.
    const onlyBold = (e: InputEvent) => {
      if (e.inputType.startsWith('format') && e.inputType !== 'formatBold') e.preventDefault()
    }
    document.addEventListener('selectionchange', showBold)
    el.addEventListener('beforeinput', onlyBold)
    return () => {
      document.removeEventListener('selectionchange', showBold)
      el.removeEventListener('beforeinput', onlyBold)
    }
  }, [])

  const read = () => { if (ref.current) onChange(notesText(ref.current)) }

  const onInput = (e: React.FormEvent<HTMLDivElement>) => {
    const { inputType, isComposing } = e.nativeEvent as InputEvent
    if (inputType === 'insertParagraph') continueList()
    else if (inputType.startsWith('insert') && !isComposing) startList(e.currentTarget)
    read()
  }

  // Wklejamy sam tekst: bez cudzych krojów, kolorów i obrazków.
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    if (text.includes('\n')) document.execCommand('insertHTML', false, notesHtml(text))
    else document.execCommand('insertText', false, text)
  }

  const toggleBold = () => {
    ref.current?.focus()
    document.execCommand('bold')
    setBold(document.queryCommandState('bold'))
  }

  return (
    <div
      className="note-edit-layer"
      style={box ? { top: box.top, height: box.height } : { top: 0, bottom: 0 }}
    >
      <div className="note-edit-head">
        <span className="note-edit-title">Notatki</span>
        <span className="note-edit-state"><NotesStatus state={state} /></span>
        {/* `pointerdown` bez domyślnej akcji: przycisk nie zabiera zaznaczenia ani klawiatury. */}
        <button className={`icon-btn note-edit-bold${bold ? ' on' : ''}`} aria-label="Pogrubienie" aria-pressed={bold}
          onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()} onClick={toggleBold}>
          <Bold size={19} strokeWidth={2.4} />
        </button>
        <button className="btn btn-primary note-edit-done" onClick={onClose}>
          <Check size={16} strokeWidth={2} /> Gotowe
        </button>
      </div>
      <div
        ref={ref}
        className={`note-edit-area notes-text${state === 'error' ? ' err' : ''}`}
        contentEditable
        role="textbox"
        aria-multiline
        aria-label="Notatka do nabożeństwa"
        data-placeholder={value ? undefined : 'Notatka do nabożeństwa…'}
        onInput={onInput}
        onCompositionEnd={e => { startList(e.currentTarget); read() }}
        onPaste={onPaste}
        onDrop={e => e.preventDefault()}
        onKeyDown={e => { if (e.key === 'Escape') onClose() }}
      />
    </div>
  )
}

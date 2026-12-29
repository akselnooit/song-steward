import { useState } from 'react'
import { Sheet } from './ui'
import { useSaveSongLines } from '../lib/queries'
import type { SongLine } from '../lib/search'

const FIELDS: { part: SongLine['part']; language: SongLine['language']; label: string }[] = [
  { part: 'chorus', language: 'pl', label: 'Refren po polsku' },
  { part: 'chorus', language: 'no', label: 'Refren po norwesku' },
  { part: 'verse', language: 'no', label: 'Początek po norwesku' },
  { part: 'verse', language: 'pl', label: 'Początek po polsku, jeśli inny niż tytuł' },
]

function LinesForm({ songId, title, lines, onSaved }: { songId: string; title: string; lines: SongLine[]; onSaved: () => void }) {
  const save = useSaveSongLines()
  const [saved] = useState(() =>
    FIELDS.map(f => lines.find(l => l.part === f.part && l.language === f.language)?.text ?? ''))
  const [texts, setTexts] = useState(saved)

  return (
    <form onSubmit={e => {
      e.preventDefault()
      const changed = FIELDS.map(({ part, language }, i) => ({ part, language, text: texts[i].trim() })).filter((l, i) => l.text !== saved[i])
      if (changed.length > 0) save.mutate({ song_id: songId, lines: changed })
      onSaved()
    }}>
      <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 6px' }}>{title}</h2>
      <p className="hint" style={{ margin: '0 0 16px', lineHeight: 1.45 }}>
        Po tych wersach znajdzie pieśń wyszukiwarka. Wpisz tylko pierwszy wers, nie cały tekst.
      </p>
      {FIELDS.map((f, i) => (
        <label key={f.label} style={{ display: 'block', marginBottom: 14 }}>
          <span className="t-label" style={{ display: 'block', marginBottom: 6 }}>{f.label}</span>
          <input className="field" style={{ paddingLeft: 14 }} lang={f.language} maxLength={120} autoComplete="off" enterKeyHint="done"
            value={texts[i]} onChange={e => setTexts(all => all.map((t, j) => j === i ? e.target.value : t))} />
        </label>
      ))}
      <button className="btn btn-primary btn-block" style={{ marginTop: 6 }}>Zapisz</button>
    </form>
  )
}

/** Wersy do szukania. Nie widać ich nigdzie poza tym arkuszem i wynikami wyszukiwania. */
export function SearchLinesSheet({ open, onClose, ...form }: {
  open: boolean; onClose: () => void; songId: string; title: string; lines: SongLine[]; onSaved: () => void
}) {
  return <Sheet open={open} onClose={onClose}><LinesForm {...form} /></Sheet>
}

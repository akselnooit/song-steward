import type { LineHit } from '../../lib/search'

const LABELS = {
  verse: { pl: 'Pierwszy wers', no: 'Po norwesku' },
  chorus: { pl: 'Refren', no: 'Refren po norwesku' },
}

/** Wers, dzięki któremu pieśń jest w wynikach, choć jej tytuł nie pasuje do wpisanego tekstu. */
export function LineMatch({ hit }: { hit: LineHit | null }) {
  if (!hit) return null
  return (
    <div className="line-hit">
      {LABELS[hit.part][hit.language]}: <span lang={hit.language}>
        {hit.pieces.map((p, i) => p.hit ? <mark key={i}>{p.text}</mark> : p.text)}
      </span>
    </div>
  )
}

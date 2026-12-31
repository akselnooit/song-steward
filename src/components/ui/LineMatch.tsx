import type { LineHit } from '../../lib/search'

const LABELS: Record<LineHit['part'], Record<string, string>> = {
  verse: { pl: 'Pierwszy wers', no: 'Po norwesku', en: 'Po angielsku', de: 'Po niemiecku', nl: 'Po niderlandzku' },
  chorus: { pl: 'Refren', no: 'Refren po norwesku', en: 'Refren po angielsku', de: 'Refren po niemiecku', nl: 'Refren po niderlandzku' },
  lyrics: { pl: 'W tekście', no: 'W tekście po norwesku', en: 'W tekście po angielsku', de: 'W tekście po niemiecku', nl: 'W tekście po niderlandzku' },
}
const FALLBACK: Record<LineHit['part'], string> = { verse: 'Pierwszy wers', chorus: 'Refren', lyrics: 'W tekście' }

/** Wers, dzięki któremu pieśń jest w wynikach, choć jej tytuł nie pasuje do wpisanego tekstu. */
export function LineMatch({ hit }: { hit: LineHit | null }) {
  if (!hit) return null
  return (
    <div className="line-hit">
      {LABELS[hit.part][hit.language] ?? FALLBACK[hit.part]}: <span lang={hit.language}>
        {hit.pieces.map((p, i) => p.hit ? <mark key={i}>{p.text}</mark> : p.text)}
      </span>
    </div>
  )
}

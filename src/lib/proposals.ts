// Decyzje o propozycjach AI. Czyste funkcje na liście pieśni z propozycjami.

interface Proposal { id: string }
interface WithProposals { id: string; tag_proposals: Proposal[] }

/** Lista po podjęciu decyzji: znikają rozstrzygnięte propozycje, a z nimi pieśni, którym nic nie zostało. */
export function withoutProposals<T extends WithProposals>(songs: T[], decided: ReadonlySet<string>): T[] {
  return songs
    .map(s => ({ ...s, tag_proposals: s.tag_proposals.filter(p => !decided.has(p.id)) }))
    .filter(s => s.tag_proposals.length > 0)
}

/** Odwrotność: przywraca wskazane propozycje z listy sprzed decyzji, w dawnej kolejności. */
export function withProposalsBack<T extends WithProposals>(songs: T[], before: T[], ids: ReadonlySet<string>): T[] {
  const now = new Map(songs.map(s => [s.id, new Set(s.tag_proposals.map(p => p.id))]))
  const known = new Set(before.map(s => s.id))
  return [
    ...before
      .map(s => ({ ...s, tag_proposals: s.tag_proposals.filter(p => ids.has(p.id) || now.get(s.id)?.has(p.id)) }))
      .filter(s => s.tag_proposals.length > 0),
    ...songs.filter(s => !known.has(s.id)),
  ]
}

/** Napis na przycisku mówi dokładnie, co się stanie. */
export function decisionLabel(accepted: number, rejected: number): string {
  if (accepted === 0) return rejected === 1 ? 'Odrzuć' : 'Odrzuć wszystko'
  if (rejected === 0) return accepted === 1 ? 'Zatwierdź' : `Zatwierdź wszystko (${accepted})`
  return `Zatwierdź ${accepted}, odrzuć ${rejected}`
}

export interface SongLyric {
  language: string
  body: string
}

const LYRIC_LANG_ORDER = ['pl', 'no', 'en', 'de', 'nl']

/** Porządkuje języki tekstu: najpierw polski, norweski, angielski, niemiecki, niderlandzki, potem reszta alfabetycznie. */
export function sortLyrics(rows: SongLyric[]): SongLyric[] {
  const rank = (lang: string) => {
    const i = LYRIC_LANG_ORDER.indexOf(lang)
    return i === -1 ? LYRIC_LANG_ORDER.length : i
  }
  return [...rows].sort((a, b) => rank(a.language) - rank(b.language) || a.language.localeCompare(b.language))
}

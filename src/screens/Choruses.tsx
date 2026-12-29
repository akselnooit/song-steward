import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { LineInput, Waiting } from '../components/ui'
import { SongTreasuresLink } from '../components/SongTreasuresLink'
import { UndoToast, useUndoToast } from '../components/UndoToast'
import { useCurrentUser } from '../hooks/useCurrentUser'
import {
  useAllSongsForSearch, useSaveSongLines, useServices, useSetNeedsChorus, useSongStats, useSungServiceSongs, type SongForSearch,
} from '../lib/queries'
import type { SongLine } from '../lib/search'
import { chorusQueue } from '../lib/songList'
import { collectionClass } from '../lib/utils'

const LANGUAGES: { language: SongLine['language']; label: string }[] = [
  { language: 'pl', label: 'Refren po polsku' },
  { language: 'no', label: 'Refren po norwesku' },
]
const EMPTY = LANGUAGES.map(() => '')

const SKIPPED = 'ss-chorus-skipped'
function readSkipped(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SKIPPED) ?? '[]')
  } catch {
    return []
  }
}

/** Na komputerze można pisać od razu. Na telefonie klawiatura zasłoniłaby przycisk do Song Treasures. */
const hasMouse = matchMedia('(pointer: fine)').matches

const sungLabel = (count: number) => count === 0 ? 'Jeszcze nieśpiewana' : `Śpiewana ${count} ${count === 1 ? 'raz' : 'razy'}`

function ChorusForm({ song, sung, initial, onlyOne, onSave, onNotNeeded, onSkip }: {
  song: SongForSearch; sung: number; initial: string[]; onlyOne: boolean
  onSave: (texts: string[]) => void; onNotNeeded: () => void; onSkip: () => void
}) {
  const [texts, setTexts] = useState(initial)
  const norwegian = song.lines.find(l => l.part === 'verse' && l.language === 'no')?.text
  const short = song.collection.short_name

  return (
    <form onSubmit={e => { e.preventDefault(); onSave(texts.map(t => t.trim())) }}>
      <div className="card" style={{ padding: 16, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <span className={`badge-col ${collectionClass(short)}`}>{short} {song.number}</span>
          <span className="count-line">{sungLabel(sung)}</span>
        </div>
        <h2 className="t-title" style={{ fontSize: 20, margin: 0 }}>{song.title}</h2>
        {norwegian && <p lang="no" style={{ margin: '4px 0 0', fontSize: 15, color: 'var(--text-2)' }}>{norwegian}</p>}
      </div>
      <div style={{ marginBottom: 18 }}><SongTreasuresLink collection={short} number={song.number} /></div>

      {LANGUAGES.map(({ language, label }, i) => (
        <LineInput key={language} label={label} lang={language} autoFocus={hasMouse && i === 0}
          value={texts[i]} onChange={text => setTexts(all => all.map((t, j) => j === i ? text : t))}
          enterKeyHint={i < LANGUAGES.length - 1 ? 'next' : 'done'}
          onKeyDown={e => {
            const below = e.currentTarget.form?.querySelectorAll('input')[i + 1]
            if (e.key === 'Enter' && below) { e.preventDefault(); below.focus() }
          }} />
      ))}
      <button className="btn btn-primary btn-block" style={{ marginTop: 6 }} disabled={!texts.some(t => t.trim())}>Zapisz i dalej</button>
      <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
        <button type="button" className="btn btn-ghost" style={{ flex: 1 }} onClick={onNotNeeded}>Nie trzeba</button>
        <button type="button" className="btn btn-ghost" style={{ flex: 1 }} disabled={onlyOne} onClick={onSkip}>Później</button>
      </div>
      <p className="hint" style={{ margin: '14px 2px 0', lineHeight: 1.45 }}>
        „Nie trzeba” wybierz, gdy pieśń nie ma refrenu albo refren zaczyna się tak jak tytuł.
      </p>
    </form>
  )
}

/** Dopisywanie refrenów do szukania, pieśń po pieśni. Porządki, których reszta zespołu nie musi widzieć. */
export function Choruses() {
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const { data: songs } = useAllSongsForSearch()
  const { data: services } = useServices()
  const { data: sung } = useSungServiceSongs()
  const stats = useSongStats()
  const save = useSaveSongLines()
  const setNeedsChorus = useSetNeedsChorus()
  const [last, showLast] = useUndoToast()

  const [skipped, setSkipped] = useState(readSkipped)
  useEffect(() => {
    try { localStorage.setItem(SKIPPED, JSON.stringify(skipped)) } catch { /* tryb prywatny: pamięta do zamknięcia */ }
  }, [skipped])

  // Bez statystyk kolejność byłaby inna, więc lista czeka na komplet danych.
  const queue = useMemo(() => songs && services && sung && chorusQueue(songs, stats, skipped), [songs, services, sung, stats, skipped])

  // Pieśń zostaje na ekranie do decyzji, nawet jeśli świeże dane zmienią kolejność w trakcie pisania.
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [reopened, setReopened] = useState<{ song: SongForSearch; texts: string[] } | null>(null)
  const next = queue?.find(s => s.id === currentId) ?? queue?.[0]
  if (next && next.id !== currentId) setCurrentId(next.id)
  const song = reopened?.song ?? next

  if (!user?.isAdmin) return <Navigate to="/settings" replace />

  /** Zamyka pieśń z ekranu. Cofnięcie przywraca ją razem z tym, co było wpisane. */
  const finish = (done: SongForSearch, what: string, texts: string[], undo: () => void) => {
    setReopened(null)
    showLast({
      text: `${done.collection.short_name} ${done.number}: ${what}`,
      undo: () => { undo(); setReopened({ song: done, texts }) },
    })
  }

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div className="sticky-head" style={{ paddingTop: 'calc(10px + env(safe-area-inset-top))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} strokeWidth={1.7} />
          </button>
          <h1 className="t-title" style={{ fontSize: 24, margin: 0, flex: 1 }}>Refreny</h1>
          {!!queue?.length && <span className="count-line">Zostało <b>{queue.length}</b></span>}
        </div>
      </div>

      <div className="screen-pad" style={{ paddingTop: 14 }}>
        {!queue && <Waiting />}
        {queue && !song && (
          <div className="card" style={{ padding: 30, textAlign: 'center' }}>
            <div className="t-title" style={{ fontSize: 18, marginBottom: 4 }}>Wszystko dopisane</div>
            <div className="count-line">Każdą pieśń można już znaleźć po refrenie.</div>
          </div>
        )}
        {queue && song && (
          <ChorusForm key={`${song.id}:${!!reopened}`} song={song} sung={stats.get(song.id)?.count ?? 0}
            initial={reopened?.texts ?? EMPTY} onlyOne={queue.length < 2}
            onSave={texts => {
              const lines = LANGUAGES.map(({ language }, i) => ({ part: 'chorus' as const, language, text: texts[i] })).filter(l => l.text)
              save.mutate({ song_id: song.id, lines })
              finish(song, 'refren zapisany', texts, () => save.mutate({ song_id: song.id, lines: lines.map(l => ({ ...l, text: '' })) }))
            }}
            onNotNeeded={() => {
              setNeedsChorus.mutate({ song_id: song.id, needs_chorus: false })
              finish(song, 'refren niepotrzebny', EMPTY, () => setNeedsChorus.mutate({ song_id: song.id, needs_chorus: true }))
            }}
            onSkip={() => {
              setSkipped(ids => [...ids.filter(id => id !== song.id), song.id])
              if (!reopened) setCurrentId(null)
              finish(song, 'odłożona na koniec', EMPTY, () => setSkipped(skipped))
            }} />
        )}
      </div>

      <UndoToast last={last} onClose={() => showLast(null)} />
    </div>
  )
}

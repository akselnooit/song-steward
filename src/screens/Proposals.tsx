import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, ChevronDown, ChevronRight, ChevronUp, FileText, Info, Sparkles } from 'lucide-react'
import { HRow, Sheet } from '../components/ui'
import { TagInfoSheet } from '../components/TagInfo'
import { UndoToast, useUndoToast } from '../components/UndoToast'
import { useSongOverlay } from '../contexts/SongOverlayContext'
import {
  useDecideProposals, useProposalSongs, useReopenProposals, useSongLyrics,
  type Decision, type ProposalSong, type TagProposal,
} from '../lib/queries'
import { decisionLabel } from '../lib/proposals'
import { collectionClass } from '../lib/utils'

const PAGE = 20

const decisionOn = (song: ProposalSong, p: TagProposal, accept: boolean): Decision =>
  ({ id: p.id, song_id: song.id, tag_id: p.tag_id, action: p.action, accept })

function SongLyricsPreview({ songId }: { songId: string }) {
  const [open, setOpen] = useState(false)
  const [selectedLang, setSelectedLang] = useState<string | null>(null)
  const { data: lyrics = [], isPending, isError } = useSongLyrics(songId, open)
  const active = lyrics.find(l => l.language === selectedLang) ?? lyrics[0]

  return (
    <div>
      <button type="button" className="prop-lyrics-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <FileText size={16} strokeWidth={1.7} />
        <span style={{ flex: 1 }}>{open ? 'Ukryj tekst pieśni' : 'Pokaż tekst pieśni'}</span>
        {open ? <ChevronUp size={17} strokeWidth={1.7} /> : <ChevronDown size={17} strokeWidth={1.7} />}
      </button>
      {open && (
        <div className="prop-lyrics-box">
          {isPending && <span className="count-line">Ładowanie tekstu…</span>}
          {!isPending && isError && <span className="count-line">Nie udało się wczytać tekstu.</span>}
          {!isPending && !isError && lyrics.length === 0 && <span className="count-line">Brak tekstu w bazie.</span>}
          {!isPending && !isError && active && (
            <>
              {lyrics.length > 1 && (
                <div className="prop-lyrics-langs">
                  {lyrics.map(l => (
                    <button key={l.language} type="button"
                      className={`tag${active.language === l.language ? ' include' : ''}`}
                      onClick={() => setSelectedLang(l.language)}>
                      {l.language.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
              <pre className="prop-lyrics-body" lang={active.language}>{active.body}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ProposalCard({ song, onDecide, onOpen, onInfo }: {
  song: ProposalSong
  onDecide: (decisions: Decision[]) => void
  onOpen: () => void
  onInfo: (p: TagProposal) => void
}) {
  // Domyślnie wszystko przyjęte: najczęstsza decyzja ma być jednym dotknięciem.
  const [rejected, setRejected] = useState<ReadonlySet<string>>(new Set())
  const proposals = song.tag_proposals
  const accepted = proposals.filter(p => !rejected.has(p.id)).length
  const leaving = new Set(proposals.filter(p => p.action === 'remove').map(p => p.tag_id))
  const adding = new Set(song.tag_proposals.filter(p => p.action === 'add').map(p => p.tag_id))
  const current = song.song_tags.filter(t => !adding.has(t.tag_id))

  const toggle = (id: string) => setRejected(now => {
    const next = new Set(now)
    if (!next.delete(id)) next.add(id)
    return next
  })

  return (
    <article className="card" style={{ padding: '14px 14px 16px', marginBottom: 12 }}>
      <button className="prop-song" onClick={onOpen}>
        <span className={`badge-col ${collectionClass(song.collection.short_name)}`}>{song.collection.short_name} {song.number}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="t-title" style={{ display: 'block', fontSize: 18, lineHeight: 1.2 }}>{song.title}</span>
          {song.author && <span className="count-line">{song.author}</span>}
        </span>
        <ChevronRight size={18} strokeWidth={1.7} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
      </button>

      <div className="t-label" style={{ margin: '10px 0 7px' }}>Obecne tagi</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {current.length === 0 && <span className="count-line">Brak</span>}
        {current.map(t => (
          <span key={t.tag_id} className={`tag${leaving.has(t.tag_id) ? ' ai-out' : ''}`} style={{ cursor: 'default' }}>{t.tag.name}</span>
        ))}
      </div>

      <div className="t-label" style={{ margin: '16px 0 4px' }}>Propozycje</div>
      {proposals.map(p => {
        const on = !rejected.has(p.id)
        return (
          <div key={p.id} className={`prop-row${on ? '' : ' off'}`}>
            <button className="prop-toggle" role="checkbox" aria-checked={on} onClick={() => toggle(p.id)}>
              <span className="prop-box">{on && <Check size={17} strokeWidth={2.6} />}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="prop-what">
                  {p.action === 'add' ? 'Dodaj' : 'Zabierz'}
                  <span className={`tag ${p.action === 'add' ? 'src-ai' : 'ai-out'}`}>{p.tag.name}</span>
                </span>
                <span className="prop-why">{p.reason}</span>
              </span>
            </button>
            <button className="prop-info" aria-label={`Co znaczy tag ${p.tag.name}`} onClick={() => onInfo(p)}>
              <Info size={19} strokeWidth={1.7} />
            </button>
          </div>
        )
      })}

      <SongLyricsPreview songId={song.id} />

      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        {proposals.length > 1 && (
          <button className="btn btn-ghost" onClick={() => setRejected(accepted ? new Set(proposals.map(p => p.id)) : new Set())}>
            {accepted ? 'Odznacz' : 'Zaznacz'}
          </button>
        )}
        <button className={`btn ${accepted ? 'btn-primary' : 'btn-danger'}`} style={{ flex: 1 }}
          onClick={() => onDecide(proposals.map(p => decisionOn(song, p, !rejected.has(p.id))))}>
          {decisionLabel(accepted, proposals.length - accepted)}
        </button>
      </div>
    </article>
  )
}

/** Przegląd zmian w tagach, które proponuje AI. Osobny od moderacji zmian użytkowników. */
export function Proposals() {
  const navigate = useNavigate()
  const { openSong } = useSongOverlay()
  const { data: songs = [], isPending } = useProposalSongs()
  const decide = useDecideProposals()
  const reopen = useReopenProposals()

  const [tagId, setTagId] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [info, setInfo] = useState<TagProposal | null>(null)
  const [confirmTag, setConfirmTag] = useState<string | null>(null)
  const [last, showLast] = useUndoToast()

  const byTag = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>()
    for (const s of songs) for (const p of s.tag_proposals) {
      counts.set(p.tag_id, { name: p.tag.name, count: (counts.get(p.tag_id)?.count ?? 0) + 1 })
    }
    return [...counts].sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name, 'pl'))
  }, [songs])

  // Wybrany tag zawęża też propozycje w pieśni, więc decyzja dotyczy tylko tego, co widać.
  const active = tagId && byTag.some(([id]) => id === tagId) ? tagId : null
  const shown = useMemo(() => active
    ? songs.map(s => ({ ...s, tag_proposals: s.tag_proposals.filter(p => p.tag_id === active) })).filter(s => s.tag_proposals.length)
    : songs, [songs, active])
  const total = shown.reduce((n, s) => n + s.tag_proposals.length, 0)

  useEffect(() => { setLimit(PAGE) }, [active])
  const more = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!more.current) return
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) setLimit(n => n + PAGE) }, { rootMargin: '800px' })
    watch.observe(more.current)
    return () => watch.disconnect()
  }, [limit, shown.length])

  const save = (label: string, decisions: Decision[]) => {
    const ids = new Set(decisions.map(d => d.song_id))
    const before = songs.filter(s => ids.has(s.id))
    showLast({ text: `Zapisano: ${label}`, undo: () => reopen.mutate({ decisions, before }) })
    decide.mutate({ decisions })
  }

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div className="sticky-head" style={{ paddingTop: 'calc(10px + env(safe-area-inset-top))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} strokeWidth={1.7} />
          </button>
          <h1 className="t-title" style={{ fontSize: 24, margin: 0, flex: 1 }}>Propozycje AI</h1>
          <span className="count-line"><b>{total}</b> w <b>{shown.length}</b> {shown.length === 1 ? 'pieśni' : 'pieśniach'}</span>
        </div>
        {byTag.length > 1 && (
          <HRow selected={active ?? 'all'}>
            <button className={`tag${active ? '' : ' include'}`} data-selected={active ? undefined : 'true'} onClick={() => setTagId(null)}>Wszystkie</button>
            {byTag.map(([id, t]) => (
              <button key={id} className={`tag${active === id ? ' include' : ''}`} data-selected={active === id ? 'true' : undefined}
                onClick={() => setTagId(id)}>{t.name} <span className="n">{t.count}</span></button>
            ))}
          </HRow>
        )}
      </div>

      <div className="screen-pad" style={{ paddingTop: 14 }}>
        {shown.length === 0 && !isPending && (
          <div className="card" style={{ padding: 30, textAlign: 'center' }}>
            <div className="t-title" style={{ fontSize: 18, marginBottom: 4 }}>Wszystko przejrzane</div>
            <div className="count-line">AI nie ma teraz żadnych propozycji.</div>
          </div>
        )}
        {total > 1 && (
          <p style={{ fontSize: 14, lineHeight: 1.5, color: 'var(--text-2)', margin: '0 2px 12px' }}>
            Propozycje już działają w wyszukiwarce. Odznacz to, z czym się nie zgadzasz, i zatwierdź.
          </p>
        )}
        {/* Hurtem tylko w obrębie jednego tagu: całej kolejki nie da się zatwierdzić przypadkiem. */}
        {active && total > 1 && (
          <button className="btn btn-ghost btn-block" style={{ marginBottom: 14 }} onClick={() => setConfirmTag(active)}>
            <Check size={18} strokeWidth={1.9} /> Zatwierdź cały „{byTag.find(([id]) => id === active)?.[1].name}” ({total})
          </button>
        )}
        {shown.slice(0, limit).map(s => (
          <ProposalCard key={`${s.id}:${active}`} song={s} onInfo={setInfo}
            onOpen={() => openSong(s.id, shown.map(x => x.id))}
            onDecide={d => save(`${s.collection.short_name} ${s.number}`, d)} />
        ))}
        {shown.length > limit && <div ref={more} style={{ height: 1 }} />}
      </div>

      <UndoToast last={last} onClose={() => showLast(null)} />

      <TagInfoSheet tagId={info?.tag_id ?? null} proposal={info} onClose={() => setInfo(null)} />

      <Sheet open={!!active && confirmTag === active} onClose={() => setConfirmTag(null)}>
        <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 10px' }}>Zatwierdzić {total} zmian?</h2>
        <p style={{ color: 'var(--text-2)', fontSize: 15, lineHeight: 1.5, margin: '0 0 22px' }}>
          Dotyczy to {shown.length} pieśni. Zaraz potem możesz to jeszcze cofnąć jednym przyciskiem.
        </p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setConfirmTag(null)}>Anuluj</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => {
            setConfirmTag(null)
            save(`${total} zmian`, shown.flatMap(s => s.tag_proposals.map(p => decisionOn(s, p, true))))
          }}><Sparkles size={17} strokeWidth={1.9} /> Zatwierdź</button>
        </div>
      </Sheet>
    </div>
  )
}

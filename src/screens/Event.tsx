import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarRange, MapPin } from 'lucide-react'
import { MetaChip, SongCard, Waiting } from '../components/ui'
import { NewServiceSheet } from '../components/NewServiceSheet'
import { ServiceRow, SuggestionRow } from '../components/ServiceRows'
import { useSongOverlay } from '../contexts/SongOverlayContext'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { compareServices, rangePL, todayStr, weekdayPL } from '../lib/dates'
import { eventOf } from '../lib/events'
import { useEvents, useOpenSuggestions, useServices, useSungServiceSongs } from '../lib/queries'
import { useAllSongsForSearch } from '../lib/queries/songs'
import type { ServiceSuggestion } from '../lib/types'

/** Obóz, konferencja albo odwiedziny: wszystkie nabożeństwa i to, co na nich śpiewano. */
export function Event() {
  const navigate = useNavigate()
  const { key } = useParams<{ key: string }>()
  const { openSong } = useSongOverlay()
  const { leader } = useCurrentUser()
  const events = useEvents()
  const { data: services } = useServices()
  const suggestions = useOpenSuggestions(true)
  const { data: sungRows = [] } = useSungServiceSongs()
  const { data: allSongs = [] } = useAllSongsForSearch()
  const [adding, setAdding] = useState<ServiceSuggestion | null>(null)

  const event = events.find(e => e.key === key)
  const isHere = (s: { date: string; location_id: string }) => eventOf(s, events)?.key === key
  const held = (services ?? []).filter(isHere).sort(compareServices)
  const offered = suggestions.filter(isHere)
  const places = [...new Set([...held, ...offered].map(s => s.location.name))]
  const today = todayStr()

  // Najpierw śpiewane kilka razy, potem w kolejności śpiewania.
  const songs = useMemo(() => {
    const days = new Map<string, string[]>()
    for (const s of held) for (const r of sungRows) if (r.service_id === s.id) days.set(r.song_id, [...(days.get(r.song_id) ?? []), s.date])
    const known = new Map(allSongs.map(s => [s.id, s]))
    return [...days].flatMap(([id, dates]) => { const song = known.get(id); return song ? [{ song, dates }] : [] })
      .sort((a, b) => b.dates.length - a.dates.length)
  }, [held, sungRows, allSongs])
  const songIds = songs.map(s => s.song.id)

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div className="sub-head">
        <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)} style={{ marginBottom: 14 }}>
          <ArrowLeft size={19} strokeWidth={1.7} />
        </button>
        {event && (
          <>
            <h1 className="t-title" style={{ fontSize: 27, margin: '0 0 4px', lineHeight: 1.15 }}>{event.name}</h1>
            <div className="svc-meta">
              <MetaChip icon={<CalendarRange size={15} strokeWidth={1.8} />}>{rangePL(event.starts_on, event.ends_on)}</MetaChip>
              {places.map(p => <MetaChip key={p} icon={<MapPin size={15} strokeWidth={1.8} />}>{p}</MetaChip>)}
            </div>
          </>
        )}
      </div>

      <div className="screen-pad" style={{ paddingTop: 4 }}>
        {!event ? (services ? <div className="waiting">Tego wydarzenia nie ma już w kalendarzu.</div> : <Waiting />) : (
          <>
            {held.length > 0 && (
              <section>
                <div className="sec-h"><h2 className="month-h">Nabożeństwa</h2></div>
                <div className="card list-rows" style={{ overflow: 'hidden' }}>
                  {held.map(s => (
                    <ServiceRow key={s.id} service={s} isToday={s.date === today} ahead={false}
                      sung={sungRows.filter(r => r.service_id === s.id).length}
                      onClick={() => navigate(`/live/${s.id}`, { state: { navServiceIds: held.map(h => h.id) } })} />
                  ))}
                </div>
              </section>
            )}
            {offered.length > 0 && (
              <section>
                <div className="sec-h"><h2 className="month-h">Z kalendarza</h2></div>
                <div className="card list-rows suggested" style={{ overflow: 'hidden' }}>
                  {offered.map(s => <SuggestionRow key={s.key} suggestion={s} onClick={() => setAdding(s)} />)}
                </div>
              </section>
            )}
            {songs.length > 0 && (
              <section>
                <div className="sec-h"><h2 className="month-h">Śpiewane pieśni</h2><span className="count-line"><b>{songs.length}</b></span></div>
                <div className="card list-rows">
                  {songs.map(({ song, dates }) => (
                    <SongCard key={song.id} collection={song.collection.short_name} number={song.number} title={song.title} author=""
                      onClick={() => openSong(song.id, songIds)}
                      right={<span className="svc-row-n">{dates.map(weekdayPL).join(', ')}</span>} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <NewServiceSheet open={adding !== null} onClose={() => setAdding(null)} defaultLeaderId={leader?.id} suggestion={adding ?? undefined} />
    </div>
  )
}

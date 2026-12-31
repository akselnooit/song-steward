import { useState, useRef, useEffect, useMemo } from 'react'
import { flushSync } from 'react-dom'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Bookmark, CalendarDays, CalendarRange, ChevronRight, History, Check, X, Search, MapPin, Pencil, GripVertical, Trash2, User } from 'lucide-react'
import {
  DndContext, DragEndEvent, PointerSensor, TouchSensor,
  useSensor, useSensors, closestCenter,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { MetaChip, LineMatch, Sheet } from '../components/ui'
import { MovedNotice } from '../components/MovedNotice'
import { ServiceForm } from '../components/ServiceForm'
import { UndoToast, useUndoToast } from '../components/UndoToast'
import { NotesStatus } from '../components/NotesStatus'
import { NotesEditor } from '../components/NotesEditor'
import { useWakeLock } from '../hooks/useWakeLock'
import { useNotesAutosave } from '../hooks/useNotesAutosave'
import { useSongOverlay } from '../contexts/SongOverlayContext'
import {
  useService, useServiceSongs,
  useAddServiceSong, useMarkSongSung, useReorderServiceSongs, useRemoveServiceSong, useRestoreServiceSong,
  useUpdateService, useDeleteService, useEvents, useServices, useSungServiceSongs,
} from '../lib/queries'
import { useAllSongsForSearch, useLyricsSearch } from '../lib/queries/songs'
import type { ServiceSongWithSong, ServiceWithRefs } from '../lib/types'
import { lineHit, lyricHit, lyricsQuery, rankSongs } from '../lib/search'
import { eventOf, sungAtEvent } from '../lib/events'
import { kindOf, nameOf } from '../lib/serviceName'
import { notesHtml } from '../lib/notesFormat'
import { inOrder, nextOrder, orderChanges } from '../lib/setlist'
import { collectionClass, compareSongs, keyLabel } from '../lib/utils'
import { inHorizontalScroller, isEditableTarget } from '../lib/gestures'
import { formatDateWithYearPL, formatTimePL, shortDatePL, todayStr } from '../lib/dates'

/** Tyle pieśni pokazuje szukanie. */
const MAX_RESULTS = 6

// ── Edit service sheet ───────────────────────────────────────────

function EditServiceSheet({ service, songCount, open, onClose, onDeleted }: {
  service: ServiceWithRefs; songCount: number; open: boolean; onClose: () => void; onDeleted: () => void
}) {
  const updateService = useUpdateService()
  const deleteService = useDeleteService()
  const [asking, setAsking] = useState(false)
  const close = () => { setAsking(false); onClose() }

  return (
    <Sheet open={open} onClose={close}>
      <ServiceForm
        title="Edytuj nabożeństwo" initial={service} ownId={service.id}
        submitLabel="Zapisz zmiany" busyLabel="Zapisuję…" busy={updateService.isPending}
        onSubmit={fields => updateService.mutate({ id: service.id, ...fields }, { onSuccess: close })}
      />
      {asking ? (
        <div role="alertdialog" aria-label="Usunąć to nabożeństwo?" className="danger-box">
          <div style={{ fontSize: 16, fontWeight: 600 }}>Usunąć to nabożeństwo?</div>
          <p style={{ fontSize: 14.5, color: 'var(--text-2)', margin: '5px 0 14px', lineHeight: 1.45 }}>
            Znikną też jego notatki{songCount > 0 && ` i lista pieśni (${songCount})`}. Tego nie da się cofnąć.
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setAsking(false)}>Zostaw</button>
            <button className="btn btn-danger" style={{ flex: 1 }}
              onClick={() => { deleteService.mutate(service.id); onDeleted() }}>Usuń</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-block btn-quiet-danger" style={{ marginTop: 10 }} onClick={() => setAsking(true)}>
          <Trash2 size={17} strokeWidth={1.8} /> Usuń nabożeństwo
        </button>
      )}
    </Sheet>
  )
}

// ── Wiersz pieśni ────────────────────────────────────────────────

/** Numer, tonacja i tytuł: to, co prowadzący mówi muzykom, w kolejności czytania. */
function SongLines({ song, seen }: { seen?: string[]; song: { number: number; title: string; original_key: string | null; minor: boolean | null; collection: { short_name: string } } }) {
  return (
    <>
      <span className="svc-song-head">
        <span className={`badge-col ${collectionClass(song.collection.short_name)}`}>
          {song.collection.short_name} {song.number}
        </span>
        {song.original_key && <span className="svc-key">{keyLabel(song.original_key, song.minor ?? false)}</span>}
      </span>
      <span className="svc-song-title">{song.title}</span>
      {seen && <span className="svc-song-seen"><History size={14} strokeWidth={1.9} aria-hidden /> Śpiewana tu {seen.map(shortDatePL).join(', ')}</span>}
    </>
  )
}

/**
 * Po prawej jest zawsze najwyżej jeden przycisk. Usuwanie ma osobny tryb, bo obok
 * „zaśpiewana" łatwo było w nie trafić przez pomyłkę.
 */
function SortableRow({ ss, seen, rank, removing, onOpen, onPromote, onRemove, flash, leaving }: {
  ss: ServiceSongWithSong; seen?: string[]; rank?: number; removing: boolean
  onOpen: () => void; onPromote?: () => void; onRemove: () => void
  flash?: boolean; leaving?: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: ss.id })
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    marginBottom: 8,
  }

  return (
    <div ref={setNodeRef} style={style}>
      <div className={`svc-song${rank != null ? ' sung' : ''}${flash ? ' drop-in' : ''}${leaving ? ' leaving' : ''}`}>
        <span className="drag-h" {...attributes} {...listeners} aria-label={`Przesuń: ${ss.song.title}`}>
          {rank != null ? <span className="rank">{rank}</span> : <GripVertical size={20} strokeWidth={1.7} />}
        </span>
        <button className="svc-song-open" onClick={onOpen}><SongLines song={ss.song} seen={seen} /></button>
        {removing ? (
          <button className="mini-btn bad" aria-label={`Usuń z listy: ${ss.song.title}`} onClick={onRemove}>
            <X size={21} strokeWidth={2} />
          </button>
        ) : onPromote && (
          <button className="mini-btn main" aria-label={`Zaśpiewana: ${ss.song.title}`} onClick={onPromote}>
            <Check size={23} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  )
}

// ── Live screen ──────────────────────────────────────────────────

export function Live() {
  const { id: serviceId } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const { openSong } = useSongOverlay()
  useWakeLock(true)

  const navServiceIds: string[] = (location.state as any)?.navServiceIds ?? []
  const navIdx = navServiceIds.indexOf(serviceId ?? '')
  const canGoPrevSvc = navIdx > 0
  const canGoNextSvc = navIdx >= 0 && navIdx < navServiceIds.length - 1

  const screenRef = useRef<HTMLDivElement>(null)

  const { data: service } = useService(serviceId ?? null)
  const { data: serviceSongs = [] } = useServiceSongs(serviceId ?? null)
  const { data: allSongs = [] } = useAllSongsForSearch()

  // Obóz albo konferencja, do której należy to nabożeństwo, i co już na niej śpiewano: żeby nie powtarzać.
  const events = useEvents()
  const { data: services } = useServices()
  const { data: sungRows } = useSungServiceSongs()
  const event = service && eventOf(service, events)
  const sungHere = useMemo(() => service && event && services && sungRows ? sungAtEvent(service, event, services, sungRows) : null,
    [service, event, services, sungRows])

  const addServiceSong = useAddServiceSong()
  const markSongSung = useMarkSongSung()
  const reorderServiceSongs = useReorderServiceSongs()
  const removeServiceSong = useRemoveServiceSong()
  const restoreServiceSong = useRestoreServiceSong()

  const [searchQ, setSearchQ] = useState('')
  const searchRef = useRef<HTMLDivElement>(null)
  // Miejsce pod polem szukania, żeby dało się je przesunąć na szczyt także przy krótkiej liście. Zostaje
  // po wyjściu z pola: gdyby znikało, ekran przeskoczyłby pod palcem, który właśnie dotyka wyniku.
  const [searched, setSearched] = useState(false)
  const [editingNotes, setEditingNotes] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [pendingSung, setPendingSung] = useState<
    | { kind: 'add'; songId: string }
    | { kind: 'promote'; ss: ServiceSongWithSong }
    | null
  >(null)
  const [shakePlannedId, setShakePlannedId] = useState<string | null>(null)
  const [justSungId, setJustSungId] = useState<string | null>(null)   // pieśń, która ma zagrać „drop-in" w zaśpiewanych
  const [leavingId, setLeavingId] = useState<string | null>(null)      // wiersz zaplanowanej „odlatujący" przy awansie
  const [removing, setRemoving] = useState(false)
  const [last, showLast] = useUndoToast()

  // Cały cykl życia notatki — stan pola, autozapis co kilka sekund, ponowienia
  // i szkic w localStorage — siedzi w jednym haku.
  const {
    value: notes, change: changeNotes, state: notesState, flush: flushNotes, retry: retryNotes,
  } = useNotesAutosave(serviceId ?? null, service?.notes ?? undefined, editingNotes)

  // Cofnięcie i tryb usuwania dotyczą tego nabożeństwa, a nie następnego po przesunięciu palcem.
  useEffect(() => { setRemoving(false); setSearched(false); showLast(null) }, [serviceId, showLast])

  const planned = useMemo(() => inOrder(serviceSongs, 'planned'), [serviceSongs])
  const sung = useMemo(() => inOrder(serviceSongs, 'sung'), [serviceSongs])
  const sungReversed = useMemo(() => [...sung].reverse(), [sung])

  // Numer, tytuł i znane wersy ma telefon, więc te wyniki są od razu. Trafienia w tekst dochodzą za nimi.
  const { data: lyrics } = useLyricsSearch(searchQ)
  const searchResults = useMemo(() => {
    const known = rankSongs(allSongs, searchQ, (a, b) =>
      compareSongs({ number: a.number, short: a.collection.short_name }, { number: b.number, short: b.collection.short_name }))
      .slice(0, MAX_RESULTS).map(song => ({ song, hit: lineHit(song, searchQ) }))
    const taken = new Set(known.map(r => r.song.id))
    const inText = lyricsQuery(searchQ) === null ? [] : (lyrics ?? []).flatMap(l => {
      const song = taken.has(l.song_id) ? undefined : allSongs.find(s => s.id === l.song_id)
      const hit = song && lyricHit(l, searchQ)
      return hit ? [{ song, hit }] : []
    })
    return [...known, ...inText].slice(0, MAX_RESULTS)
  }, [allSongs, searchQ, lyrics])

  // Od razu, bez animacji: iOS wysuwa klawiaturę zaraz po dotknięciu i sam przewinąłby ekran inaczej.
  const searchToTop = () => {
    flushSync(() => setSearched(true))
    searchRef.current?.scrollIntoView({ block: 'start' })
  }

  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

  const takeBack = (id: string) => removeServiceSong.mutate({ id, service_id: serviceId! })

  const doAddPlanned = (songId: string) => {
    const id = crypto.randomUUID()
    addServiceSong.mutate({
      id,
      service_id: serviceId!,
      song_id: songId,
      status: 'planned',
      song_order: nextOrder(serviceSongs, 'planned'),
    })
    setSearchQ('')
    showLast({ text: 'Dodano do zaplanowanych', undo: () => takeBack(id) })
  }

  // Jedna ścieżka dla „zaśpiewana", niezależnie czy klik przyszedł z wyszukiwania,
  // czy z zielonego „✓" przy zaplanowanej: jeśli pieśń ma wpis zaplanowany, ten wiersz
  // zostaje awansowany (plan skonsumowany), zamiast wstawiać drugi wiersz.
  const doMarkSung = (songId: string, plannedId: string | null) => {
    const id = crypto.randomUUID()
    const plannedRow = planned.find(ss => ss.id === plannedId)
    setJustSungId(songId)
    markSongSung.mutate({
      id,
      service_id: serviceId!,
      song_id: songId,
      planned_id: plannedId,
      song_order: nextOrder(serviceSongs, 'sung'),
    })
    setSearchQ('')
    showLast({
      text: 'Zaśpiewana',
      undo: () => plannedRow ? restoreServiceSong.mutate(plannedRow) : takeBack(id),
    })
    setTimeout(() => setJustSungId(null), 500)
  }

  const plannedIdFor = (songId: string) => planned.find(ss => ss.song.id === songId)?.id ?? null

  const handleAddSong = (songId: string, status: 'planned' | 'sung') => {
    if (status === 'planned') {
      if (planned.some(ss => ss.song.id === songId)) {
        setShakePlannedId(songId)
        setTimeout(() => setShakePlannedId(null), 320)
        showLast({ text: 'Ta pieśń jest już zaplanowana' })
        return
      }
      doAddPlanned(songId)
    } else {
      if (sung.some(ss => ss.song.id === songId)) {
        setPendingSung({ kind: 'add', songId })
        return
      }
      doMarkSung(songId, plannedIdFor(songId))
    }
  }

  const doPromote = (ss: ServiceSongWithSong) => doMarkSung(ss.song.id, ss.id)

  const handlePromote = (ss: ServiceSongWithSong) => {
    if (sung.some(s => s.song.id === ss.song.id)) {
      setPendingSung({ kind: 'promote', ss })
      return
    }
    if (leavingId) return // jeden awans na raz
    if (reduceMotion()) { doPromote(ss); return }
    // Wiersz „odlatuje" z zaplanowanych, po czym trafia do zaśpiewanych z animacją „drop-in".
    setLeavingId(ss.id)
    setTimeout(() => { setLeavingId(null); doPromote(ss) }, 260)
  }

  const handleRemove = (ss: ServiceSongWithSong) => {
    takeBack(ss.id)
    showLast({ text: `Usunięto ${ss.song.collection.short_name} ${ss.song.number}`, undo: () => restoreServiceSong.mutate(ss) })
  }

  // Zamknięcie edytora: zapisz od razu, nie czekając na debounce. Jeśli
  // poprzednia próba padła, jest to też moment na ponowienie.
  const handleCloseNotes = () => {
    setEditingNotes(false)
    flushNotes()
  }

  // Przesunięcie palcem w bok = poprzednie/następne nabożeństwo. Gest musi
  // ustąpić, gdy trwa edycja notatki (przerzucenie na inne nabożeństwo gubiło
  // wpisany tekst) oraz gdy zaczyna się w polu tekstowym albo na poziomym
  // pasku chipów. Podczas edycji nadal przechwytujemy ruch poziomy — po to,
  // by systemowy gest „wstecz" nie zabrał ekranu w środku pisania.
  useEffect(() => {
    const screen = screenRef.current
    if (!screen) return
    if (navServiceIds.length === 0 && !editingNotes) return
    let startX = 0, startY = 0, decided = false, ignore = false, dir: 'h' | 'v' | null = null

    const onStart = (e: TouchEvent) => {
      startX = e.touches[0].clientX
      startY = e.touches[0].clientY
      decided = false; dir = null
      ignore = isEditableTarget(e.target) || inHorizontalScroller(e.target, screen)
    }
    const onMove = (e: TouchEvent) => {
      if (ignore) return
      const dx = e.touches[0].clientX - startX
      const dy = e.touches[0].clientY - startY
      if (!decided && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        decided = true
        dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'
      }
      if (dir === 'h') e.preventDefault()
    }
    const onEnd = (e: TouchEvent) => {
      const dx = e.changedTouches[0].clientX - startX
      if (ignore || dir !== 'h' || editingNotes) return
      if (dx < -60 && canGoNextSvc) {
        navigate(`/live/${navServiceIds[navIdx + 1]}`, { state: location.state })
      } else if (dx > 60 && canGoPrevSvc) {
        navigate(`/live/${navServiceIds[navIdx - 1]}`, { state: location.state })
      }
    }

    screen.addEventListener('touchstart', onStart, { passive: false })
    screen.addEventListener('touchmove', onMove, { passive: false })
    screen.addEventListener('touchend', onEnd, { passive: true })
    return () => {
      screen.removeEventListener('touchstart', onStart)
      screen.removeEventListener('touchmove', onMove)
      screen.removeEventListener('touchend', onEnd)
    }
  }, [serviceId, navServiceIds, navIdx, canGoPrevSvc, canGoNextSvc, navigate, location.state, editingNotes])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
  )

  const saveOrder = (songs: ServiceSongWithSong[]) => {
    const order = orderChanges(songs)
    if (order.length > 0) reorderServiceSongs.mutate({ service_id: serviceId!, order })
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIdx = planned.findIndex(ss => ss.id === active.id)
    const newIdx = planned.findIndex(ss => ss.id === over.id)
    saveOrder(arrayMove(planned, oldIdx, newIdx))
  }

  const handleSungDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIdx = sungReversed.findIndex(ss => ss.id === active.id)
    const newIdx = sungReversed.findIndex(ss => ss.id === over.id)
    // Najnowsza jest na górze, a kolejność w bazie liczy się od pierwszej zaśpiewanej.
    saveOrder(arrayMove(sungReversed, oldIdx, newIdx).reverse())
  }

  const today = todayStr()
  const isToday = service?.date === today
  const allSongIds = [...planned, ...sung].map(ss => ss.song.id)

  return (
    <div className="screen" style={{ paddingTop: 0 }} ref={screenRef}>
      {/* header */}
      <div className="sub-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} strokeWidth={1.7} />
          </button>
          {isToday && (
            <span className="today-pill">DZIŚ</span>
          )}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="icon-btn" aria-label="Edytuj nabożeństwo" onClick={() => setEditOpen(true)}>
              <Pencil size={17} strokeWidth={1.7} />
            </button>
            {navServiceIds.length > 1 && (
              <>
                <button className="icon-btn" aria-label="Poprzednie nabożeństwo" disabled={!canGoPrevSvc}
                  style={{ opacity: canGoPrevSvc ? 1 : 0.3 }}
                  onClick={() => canGoPrevSvc && navigate(`/live/${navServiceIds[navIdx - 1]}`, { state: location.state })}>
                  <ArrowLeft size={17} strokeWidth={1.7} />
                </button>
                <button className="icon-btn" aria-label="Następne nabożeństwo" disabled={!canGoNextSvc}
                  style={{ opacity: canGoNextSvc ? 1 : 0.3 }}
                  onClick={() => canGoNextSvc && navigate(`/live/${navServiceIds[navIdx + 1]}`, { state: location.state })}>
                  <ArrowRight size={17} strokeWidth={1.7} />
                </button>
              </>
            )}
          </div>
        </div>
        <h1 className="t-title" style={{ fontSize: 29, margin: '0 0 4px', lineHeight: 1.12 }}>
          {service ? nameOf(service) : '…'}
        </h1>
        <div className="svc-meta">
          {/* Data i godzina w JEDNYM chipie — czwarty chip nie zmieściłby się w
              wierszu na wąskim ekranie, a rozdzielenie tych dwóch nic nie wnosi. */}
          <MetaChip icon={<CalendarDays size={15} strokeWidth={1.8} />}>
            {service ? `${formatDateWithYearPL(service.date)} · ${formatTimePL(service.start_time)}` : '…'}
          </MetaChip>
          <MetaChip icon={<MapPin size={15} strokeWidth={1.8} />}>{service?.location.name ?? '…'}</MetaChip>
          {service && kindOf(service) && <MetaChip>{kindOf(service)}</MetaChip>}
          {service?.leader && <MetaChip icon={<User size={15} strokeWidth={1.8} />}>{service.leader.name}</MetaChip>}
          {event && (
            <button className="meta-chip event-chip" onClick={() => navigate(`/event/${encodeURIComponent(event.key)}`)}>
              <CalendarRange size={15} strokeWidth={1.8} /> <span>{event.name}</span> <ChevronRight size={15} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>

      <div className="screen-pad" style={{ paddingTop: 16 }}>
        {service && <MovedNotice service={service} />}
        {/* notes */}
        <div className="t-label" style={{ marginBottom: 7 }}>Notatki</div>
        {/* Podglądem jest DIV z całą treścią — nie ma w nim karetki, więc rosnąca
            wysokość niczego nie psuje. Edycja dzieje się w pełnoekranowym
            edytorze, gdzie pole przewija się natywnie. */}
        <div className="notes-wrap">
          <div
            className={`notes-box notes-view${notesState === 'error' ? ' err' : ''}`}
            style={{ color: notes ? 'var(--text-2)' : 'var(--text-3)' }}
            onClick={() => { setEditingNotes(true); retryNotes() }}
          >
            {notes
              ? <div className="notes-text" dangerouslySetInnerHTML={{ __html: notesHtml(notes) }} />
              : 'Dotknij, aby dodać notatkę…'}
          </div>
          <NotesStatus state={notesState} />
        </div>

        {/* song search */}
        <div ref={searchRef} className="svc-search" style={{ minHeight: searched ? '100dvh' : undefined }}>
        <div>
          <div className="field-wrap">
            <span className="field-ico"><Search size={18} strokeWidth={1.7} /></span>
            <input
              className="field"
              placeholder="Dodaj pieśń: tytuł, wers lub numer"
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              onFocus={searchToTop}
              autoComplete="off"
              // W trakcie edycji notatki pole leży pod pełnoekranowym edytorem.
              // Wyłączone znika z listy pól formularza, więc iOS wygasza strzałki
              // „poprzednie/następne pole" na pasku nad klawiaturą.
              disabled={editingNotes}
            />
          </div>
          {searchResults.length > 0 && (
            <div className="card list-rows fin" style={{ marginTop: 8 }}>
              {searchResults.map(({ song: s, hit }) => (
                // Tap w wiersz otwiera arkusz pieśni — decyzję „zaplanuj czy
                // zaśpiewana" często podejmuje się dopiero po zajrzeniu w tagi
                // i historię. Arkusz celuje w TO nabożeństwo, nie w najbliższe
                // nadchodzące. Skróty przy prawej krawędzi zatrzymują zdarzenie,
                // więc dalej dodają jednym tapnięciem.
                <div
                  key={s.id}
                  className="song-card"
                  style={{ padding: '10px 12px', cursor: 'pointer' }}
                  onClick={() => openSong(s.id, searchResults.map(r => r.song.id), serviceId ?? null)}
                >
                  <div className="meta"><SongLines song={s} seen={sungHere?.get(s.id)} /><LineMatch hit={hit} /></div>
                  <button className={`mini-btn${shakePlannedId === s.id ? ' shake' : ''}`} aria-label={`Zaplanuj: ${s.title}`}
                    onClick={e => { e.stopPropagation(); handleAddSong(s.id, 'planned') }}>
                    <Bookmark size={20} strokeWidth={1.8} />
                  </button>
                  <button className="mini-btn main" aria-label={`Zaśpiewana: ${s.title}`}
                    onClick={e => { e.stopPropagation(); handleAddSong(s.id, 'sung') }}>
                    <Check size={23} strokeWidth={2.2} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* planned */}
        <div className="sec-h" style={{ marginBottom: 10 }}>
          <div className="t-label" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Bookmark size={15} strokeWidth={1.8} /> Zaplanowane · {planned.length}
          </div>
          {planned.length + sung.length > 0 && (
            <button className="link-btn" aria-pressed={removing} onClick={() => setRemoving(on => !on)}>
              {removing ? 'Gotowe' : 'Usuń z listy…'}
            </button>
          )}
        </div>
        {planned.length === 0 ? (
          <div className="hint" style={{ padding: '4px 2px 8px' }}>Brak zaplanowanych pieśni</div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}>
            <SortableContext items={planned.map(ss => ss.id)} strategy={verticalListSortingStrategy}>
              {planned.map(ss => (
                <SortableRow
                  key={ss.id}
                  ss={ss}
                  seen={sungHere?.get(ss.song.id)}
                  removing={removing}
                  leaving={leavingId === ss.id}
                  onOpen={() => openSong(ss.song.id, allSongIds, serviceId ?? null)}
                  onPromote={() => handlePromote(ss)}
                  onRemove={() => handleRemove(ss)}
                />
              ))}
            </SortableContext>
          </DndContext>
        )}

        {/* sung */}
        <div className="sec-h" style={{ marginBottom: 10 }}>
          <div className="t-label" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Check size={15} strokeWidth={1.8} /> Zaśpiewane · {sung.length}
          </div>
        </div>
        {sung.length === 0 ? (
          <div className="hint" style={{ padding: '4px 2px' }}>Jeszcze nic nie zaśpiewano</div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter}
            onDragEnd={handleSungDragEnd}>
            <SortableContext items={sungReversed.map(ss => ss.id)} strategy={verticalListSortingStrategy}>
              {sungReversed.map((ss, i) => (
                <SortableRow
                  key={ss.id}
                  ss={ss}
                  removing={removing}
                  rank={sung.length - i}
                  flash={justSungId === ss.song.id}
                  onOpen={() => openSong(ss.song.id, allSongIds, serviceId ?? null)}
                  onRemove={() => handleRemove(ss)}
                />
              ))}
            </SortableContext>
          </DndContext>
        )}
        </div>
      </div>

      <UndoToast last={last} onClose={() => showLast(null)} />

      {service && (
        <EditServiceSheet service={service} songCount={serviceSongs.length} open={editOpen} onClose={() => setEditOpen(false)}
          onDeleted={() => navigate('/services', { replace: true })} />
      )}

      <Sheet open={pendingSung !== null} onClose={() => setPendingSung(null)}>
        <div className="t-title" style={{ fontSize: 18, marginBottom: 12 }}>Pieśń już zaśpiewana</div>
        <div style={{ color: 'var(--text-2)', fontSize: 14, marginBottom: 24 }}>
          Ta pieśń była już zaśpiewana podczas tego nabożeństwa. Czy dodać po raz drugi?
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-ghost btn-block" onClick={() => setPendingSung(null)}>
            Anuluj
          </button>
          <button className="btn btn-primary btn-block" onClick={() => {
            const p = pendingSung
            setPendingSung(null)
            if (p?.kind === 'add') doMarkSung(p.songId, plannedIdFor(p.songId))
            else if (p?.kind === 'promote') doPromote(p.ss)
          }}>
            Dodaj mimo to
          </button>
        </div>
      </Sheet>

      {editingNotes && (
        <NotesEditor
          value={notes}
          onChange={changeNotes}
          state={notesState}
          onClose={handleCloseNotes}
        />
      )}
    </div>
  )
}

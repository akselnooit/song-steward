import { useState, useRef, useEffect } from 'react'
import { useNavigate, useLocation as useRouterLocation } from 'react-router-dom'
import { ArrowLeft, Filter, ChevronRight, MapPin, Layers, User, Music, Tag, Bookmark, Plus, X, Pencil, Sun, Moon, Check, Lock, Sparkles, Users as UsersIcon, KeyRound, Search, Bot } from 'lucide-react'
import { HRow, Sheet } from '../components/ui'
import { PremiumThanks } from '../components/PremiumThanks'
import { useTheme } from '../hooks/useTheme'
import { useLocationFilter } from '../hooks/useLocationFilter'
import { AccountCard } from '../components/AccountCard'
import { BackupsCard } from '../components/BackupsCard'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { api } from '../lib/api'
import { signedOut } from '../lib/session'
import {
  useLocations, useServiceCategories, useWorshipLeaders, useCollections,
  useTagCategories, useTags, usePendingTags,
  useAddLocation, useRenameLocation, useDeleteLocation,
  useAddServiceCategory, useRenameServiceCategory, useDeleteServiceCategory,
  useAddWorshipLeader, useRenameWorshipLeader, useDeleteWorshipLeader,
  useAddTag, useRenameTag, useDeleteTag, useUsers, useServices, useAllSongsForSearch, useProposalCount,
} from '../lib/queries'

// ── DictEditor Sheet ─────────────────────────────────────────────

type DictKey = 'locations' | 'service_categories' | 'worship_leaders' | 'collections' | 'tag_categories' | 'tags'

interface DictConfig {
  key: DictKey
  label: string
  icon: React.ReactNode
  sub: string
  readonly?: boolean
}

const DICTS: DictConfig[] = [
  { key: 'locations',         label: 'Lokalizacje',          icon: <MapPin size={17} strokeWidth={1.7} />,  sub: 'Miejsca nabożeństw' },
  { key: 'service_categories',label: 'Kategorie nabożeństw', icon: <Layers size={17} strokeWidth={1.7} />,  sub: 'Typy wydarzeń' },
  { key: 'worship_leaders',   label: 'Prowadzący muzykę',    icon: <User size={17} strokeWidth={1.7} />,    sub: 'Powiązani z kontami' },
  { key: 'collections',       label: 'Zbiory pieśni',        icon: <Music size={17} strokeWidth={1.7} />,   sub: 'Śpiewniki i skróty', readonly: true },
  { key: 'tag_categories',    label: 'Kategorie tagów',      icon: <Tag size={17} strokeWidth={1.7} />,     sub: 'Z flagą edytowalności', readonly: true },
  { key: 'tags',              label: 'Tagi',                 icon: <Bookmark size={17} strokeWidth={1.7} />,sub: 'Nazwy i opisy' },
]

const nabozenstw = (n: number) =>
  n === 1 ? 'nabożeństwo' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'nabożeństwa' : 'nabożeństw'

/** Pytanie przed usunięciem. Mówi, co zniknie razem z pozycją, bo tego nie widać na liście. */
function ConfirmDelete({ dictKey, id, name, onCancel, onConfirm }: {
  dictKey: DictKey; id: string; name: string; onCancel: () => void; onConfirm: () => void
}) {
  const { data: songs } = useAllSongsForSearch()
  const { data: services } = useServices()

  let effect = 'Sprawdzam, gdzie jest używane…'
  let allowed = false
  if (dictKey === 'tags') {
    if (songs) {
      const n = songs.filter(s => s.tagIds.includes(id)).length
      effect = n ? `Tag zniknie z ${n} pieśni. Tego nie da się cofnąć.` : 'Nie ma go żadna pieśń.'
      allowed = true
    }
  } else if (services) {
    const n = services.filter(s => [s.location_id, s.category_id, s.worship_leader_id].includes(id)).length
    const optional = dictKey === 'worship_leaders'
    effect = !n ? 'Nie ma tego żadne nabożeństwo.'
      : optional ? `${n} ${nabozenstw(n)} zostanie bez prowadzącego. Tego nie da się cofnąć.`
      : `Nie można usunąć, bo używa tego ${n} ${nabozenstw(n)}.`
    allowed = !n || optional
  }

  return (
    <div role="alertdialog" aria-label={`Usunąć: ${name}?`} style={{ flex: 1, minWidth: 0, padding: '4px 0' }}>
      <div style={{ fontSize: 15, fontWeight: 600 }}>Usunąć „{name}”?</div>
      <div style={{ fontSize: 13.5, color: 'var(--text-2)', margin: '4px 0 12px', lineHeight: 1.4 }}>{effect}</div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onCancel}>{allowed ? 'Zostaw' : 'Wróć'}</button>
        {allowed && <button className="btn btn-danger" style={{ flex: 1 }} onClick={onConfirm}>Usuń</button>}
      </div>
    </div>
  )
}

function DictEditorSheet({ dict, open, onClose }: { dict: DictConfig; open: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState('')
  const { data: locations = [] } = useLocations()
  const { data: svcCats = [] } = useServiceCategories()
  const { data: leaders = [] } = useWorshipLeaders()
  const { data: collections = [] } = useCollections()
  const { data: tagCats = [] } = useTagCategories()
  const { data: tags = [] } = useTags()
  const addLoc = useAddLocation()
  const renLoc = useRenameLocation()
  const delLoc = useDeleteLocation()
  const addCat = useAddServiceCategory()
  const renCat = useRenameServiceCategory()
  const delCat = useDeleteServiceCategory()
  const addLeader = useAddWorshipLeader()
  const renLeader = useRenameWorshipLeader()
  const delLeader = useDeleteWorshipLeader()
  const addTag = useAddTag()
  const renTag = useRenameTag()
  const delTag = useDeleteTag()
  const [tagCatId, setTagCatId] = useState('')

  // Zmiana nazwy dzieje się w wierszu, nie w osobnym arkuszu: pozycji bywa
  // kilkadziesiąt, a przeniesienie na inny ekran zabrałoby kontekst, w którym
  // widać sąsiednie nazwy (przy tagach to jedyny sposób, żeby trafić w
  // konwencję reszty zestawu).
  const [editId, setEditId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editAbout, setEditAbout] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [addError, setAddError] = useState<string | null>(null)

  // Zamknij edycję, gdy arkusz zmienia słownik albo filtr kategorii tagów —
  // inaczej otwarty wiersz „zostaje" na pozycji, której już nie widać.
  useEffect(() => { setEditId(null); setEditError(null); setDeleteId(null); setAddError(null) }, [dict.key, tagCatId])

  const items: { id: string; name: string; sub?: string; description?: string | null }[] = (() => {
    switch (dict.key) {
      case 'locations': return locations
      case 'service_categories': return svcCats
      case 'worship_leaders': return leaders.map(l => ({ ...l, sub: l.auth_user_id ? 'Ma konto' : 'Gość — brak konta' }))
      case 'collections': return collections.map(c => ({ ...c, name: `${c.short_name} — ${c.name}` }))
      case 'tag_categories': return tagCats.map(c => ({ ...c, sub: c.user_editable ? 'edytowalna' : 'tylko odczyt' }))
      case 'tags': return tags.filter(t => !tagCatId || t.category_id === tagCatId)
      default: return []
    }
  })()

  const nameError = (err: unknown, other: string) =>
    (err as { code?: string } | null)?.code === '23505' ? 'Taka nazwa już istnieje' : other

  const handleAdd = () => {
    const name = draft.trim()
    if (!name) return
    // Bez kategorii tag nie ma gdzie trafić, a wpisany tekst nie może po cichu zniknąć.
    if (dict.key === 'tags' && !tagCatId) { setAddError('Najpierw wybierz kategorię powyżej'); return }
    const done = {
      onSuccess: () => { setDraft(''); setAddError(null) },
      onError: (err: unknown) => setAddError(nameError(err, 'Nie udało się dodać')),
    }
    switch (dict.key) {
      case 'locations': addLoc.mutate(name, done); break
      case 'service_categories': addCat.mutate(name, done); break
      case 'worship_leaders': addLeader.mutate(name, done); break
      case 'tags': addTag.mutate({ name, category_id: tagCatId }, done); break
    }
  }

  const handleDelete = (id: string) => {
    setDeleteId(null)
    switch (dict.key) {
      case 'locations': delLoc.mutate(id); break
      case 'service_categories': delCat.mutate(id); break
      case 'worship_leaders': delLeader.mutate(id); break
      case 'tags': delTag.mutate(id); break
    }
  }

  const startEdit = (id: string, name: string, description?: string | null) => {
    setEditAbout(description ?? '')
    setDeleteId(null)
    setEditId(id)
    setEditDraft(name)
    setEditError(null)
  }

  const cancelEdit = () => {
    setEditId(null)
    setEditError(null)
  }

  /**
   * Wiersz zamyka się od razu, bez czekania na odpowiedź serwera — nowa nazwa
   * i tak pojawi się po unieważnieniu zapytania, a trzymanie otwartego pola
   * „do potwierdzenia" wygląda jak zawieszona apka.
   *
   * Nazwy są w bazie UNIQUE, więc zmiana na już zajętą po prostu nie przejdzie.
   * Bez tego wiersz zamykałby się jak przy sukcesie, a po chwili wracała stara
   * nazwa — dlatego przy błędzie wracamy do edycji z wpisanym tekstem.
   */
  const handleRename = (id: string) => {
    const name = editDraft.trim()
    if (!name) return
    setEditId(null)
    setEditError(null)
    const onError = (err: unknown) => {
      setEditId(id)
      setEditDraft(name)
      setEditError(nameError(err, 'Nie udało się zmienić nazwy'))
    }
    switch (dict.key) {
      case 'locations': renLoc.mutate({ id, name }, { onError }); break
      case 'service_categories': renCat.mutate({ id, name }, { onError }); break
      case 'worship_leaders': renLeader.mutate({ id, name }, { onError }); break
      case 'tags': renTag.mutate({ id, name, description: editAbout.trim() || null }, { onError }); break
    }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h2 className="t-title" style={{ fontSize: 20, margin: 0 }}>{dict.label}</h2>
        <span className="count-line">{items.length} pozycji</span>
      </div>

      {dict.key === 'tags' && (
        <HRow selected={tagCatId} style={{ marginBottom: 12 }}>
          {tagCats.map(c => (
            <button key={c.id} className={`tag${tagCatId === c.id ? ' include' : ''}`}
              data-selected={tagCatId === c.id ? 'true' : undefined}
              onClick={() => setTagCatId(c.id)}>
              {c.name}
            </button>
          ))}
        </HRow>
      )}

      {!dict.readonly && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <div className="field-wrap" style={{ flex: 1 }}>
            <span className="field-ico"><Plus size={18} strokeWidth={1.7} /></span>
            <input
              className="field"
              placeholder={`Dodaj: ${dict.label.toLowerCase()}`}
              value={draft}
              onChange={e => { setDraft(e.target.value); setAddError(null) }}
              onKeyDown={e => { if (e.key === 'Enter') handleAdd() }}
            />
          </div>
          <button className="btn btn-primary" onClick={handleAdd} style={{ minWidth: 60 }}>Dodaj</button>
        </div>
      )}
      {addError && <div role="alert" style={{ fontSize: 13, color: 'var(--danger)', margin: '-6px 0 14px' }}>{addError}</div>}

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="list-rows">
          {items.map(it => (
            <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px' }}>
              {deleteId === it.id ? (
                <ConfirmDelete dictKey={dict.key} id={it.id} name={it.name}
                  onCancel={() => setDeleteId(null)} onConfirm={() => handleDelete(it.id)} />
              ) : editId === it.id ? (
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      className="field"
                      autoFocus
                      value={editDraft}
                      onChange={e => { setEditDraft(e.target.value); setEditError(null) }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleRename(it.id)
                        if (e.key === 'Escape') cancelEdit()
                      }}
                      style={{ flex: 1, minWidth: 0, padding: '9px 12px' }}
                    />
                    <button className="mini-btn good" aria-label="Zapisz nazwę"
                      disabled={!editDraft.trim()} onClick={() => handleRename(it.id)}>
                      <Check size={15} strokeWidth={2} />
                    </button>
                    <button className="mini-btn" aria-label="Anuluj" onClick={cancelEdit}>
                      <X size={15} strokeWidth={1.7} />
                    </button>
                  </div>
                  {dict.key === 'tags' && (
                    <textarea className="field" aria-label="Opis tagu" rows={6} value={editAbout}
                      placeholder="Kiedy używać tego tagu, a kiedy nie"
                      onChange={e => setEditAbout(e.target.value)}
                      style={{ marginTop: 10, padding: '11px 12px', lineHeight: 1.5, resize: 'none', display: 'block' }} />
                  )}
                  {editError && (
                    <div style={{ fontSize: 13.5, color: 'var(--danger)', marginTop: 6 }}>{editError}</div>
                  )}
                </div>
              ) : (
                <>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 500, color: 'var(--text)' }}>{it.name}</div>
                    {it.description && <div className="tag-about">{it.description}</div>}
                    {it.sub && (
                      <div style={{ fontSize: 13.5, color: 'var(--text-3)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                        {dict.key === 'worship_leaders' && it.sub !== 'Gość — brak konta' && <KeyRound size={11} strokeWidth={1.7} />}
                        {dict.key === 'tag_categories' && it.sub === 'tylko odczyt' && <Lock size={11} strokeWidth={1.7} />}
                        {it.sub}
                      </div>
                    )}
                  </div>
                  {!dict.readonly && (
                    <>
                      <button className="mini-btn" aria-label={`${dict.key === 'tags' ? 'Zmień nazwę i opis' : 'Zmień nazwę'}: ${it.name}`}
                        onClick={() => startEdit(it.id, it.name, it.description)}>
                        <Pencil size={14} strokeWidth={1.8} />
                      </button>
                      <button className="mini-btn" aria-label={`Usuń: ${it.name}`}
                        onClick={() => { cancelEdit(); setDeleteId(it.id) }}>
                        <X size={15} strokeWidth={1.7} />
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          ))}
          {items.length === 0 && (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>
              Brak pozycji
            </div>
          )}
        </div>
      </div>
      {dict.readonly && (
        <div className="hint" style={{ marginTop: 10, justifyContent: 'center' }}>
          Ten słownik jest zarządzany przez administratora systemu
        </div>
      )}
    </Sheet>
  )
}

// ── Premium — banner reklamowy + arkusz oferty ──────────────────

const PREMIUM_PERKS = [
  { title: 'Zestawy z AI', sub: 'Propozycje setlisty na podstawie tematu kazania i historii śpiewania' },
  { title: 'Statystyki bez limitu', sub: 'Pełna historia — nie tylko ostatnie 12 miesięcy' },
  { title: 'Tryb offline', sub: 'Cały śpiewnik i zestawy dostępne bez zasięgu na scenie' },
  { title: 'Transpozycja i eksport PDF', sub: 'Akordy w dowolnej tonacji, gotowe karty dla zespołu' },
  { title: 'Nieograniczony zespół', sub: 'Zaproś dowolną liczbę prowadzących i muzyków' },
  { title: 'Wsparcie priorytetowe', sub: 'Odpowiedź w ciągu 24 h, wpływ na plan rozwoju' },
]

const PREMIUM_MONTHLY = 29
const PREMIUM_YEARLY = PREMIUM_MONTHLY * 9   // rocznie = 9 miesięcy → 3 miesiące gratis

function PremiumSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [plan, setPlan] = useState<'year' | 'month'>('year')
  const [thanks, setThanks] = useState(false)

  // Każde otwarcie arkusza startuje od oferty, nie od podziękowania.
  useEffect(() => { if (open) setThanks(false) }, [open])

  if (thanks) {
    // key inny niż w gałęzi oferty: wymusza remount portalu, więc .sheet-body
    // dostaje świeży scrollTop 0 zamiast dziedziczyć pozycję scrolla z oferty.
    return (
      <Sheet key="thanks" open={open} onClose={onClose}>
        <PremiumThanks />
      </Sheet>
    )
  }

  return (
    <Sheet key="offer" open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
        <span style={{ width: 34, height: 34, borderRadius: 'var(--r-sm)', background: 'var(--accent-soft)', color: 'var(--accent)', display: 'grid', placeItems: 'center' }}>
          <Sparkles size={18} strokeWidth={1.7} />
        </span>
        <h2 className="t-title" style={{ fontSize: 20, margin: 0 }}>Song Steward Premium</h2>
      </div>
      <div className="hint" style={{ marginBottom: 16 }}>Wszystko, co masz teraz — plus narzędzia dla zespołu, który prowadzi co tydzień.</div>

      <div className="card" style={{ padding: '4px 16px', marginBottom: 16 }}>
        <div className="list-rows">
          {PREMIUM_PERKS.map(p => (
            <div key={p.title} style={{ display: 'flex', gap: 10, padding: '11px 0' }}>
              <span style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 1 }}><Check size={16} strokeWidth={2.2} /></span>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--text)' }}>{p.title}</div>
                <div style={{ fontSize: 14, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.35 }}>{p.sub}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="t-label" style={{ marginBottom: 9 }}>Wybierz plan</div>
      <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
        {[
          { v: 'year' as const, label: 'Rocznie', price: `${PREMIUM_YEARLY} zł / rok`, note: 'Płacisz za 9 miesięcy — 3 miesiące gratis', badge: 'Oszczędzasz 25%' },
          { v: 'month' as const, label: 'Miesięcznie', price: `${PREMIUM_MONTHLY} zł / mies.`, note: 'Rezygnujesz kiedy chcesz' },
        ].map(opt => (
          <button
            key={opt.v}
            className="card"
            onClick={() => setPlan(opt.v)}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', textAlign: 'left',
              border: `1.5px solid ${plan === opt.v ? 'var(--accent)' : 'var(--border)'}`,
              background: plan === opt.v ? 'var(--accent-soft)' : 'var(--surface)',
              minHeight: 48, cursor: 'pointer',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{opt.label}</span>
                {opt.badge && (
                  <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--accent)', border: '1px solid var(--accent-bd)', borderRadius: 'var(--r-pill)', padding: '2px 7px' }}>
                    {opt.badge}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-2)', marginTop: 3 }}>{opt.price}</div>
              <div style={{ fontSize: 13.5, color: 'var(--text-3)', marginTop: 2 }}>{opt.note}</div>
            </div>
            {plan === opt.v && <Check size={17} strokeWidth={2.2} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
          </button>
        ))}
      </div>

      <button className="btn btn-primary btn-block" onClick={() => setThanks(true)}>
        {plan === 'year' ? `Wykup Premium — ${PREMIUM_YEARLY} zł / rok` : `Wykup Premium — ${PREMIUM_MONTHLY} zł / mies.`}
      </button>
      <div className="hint" style={{ marginTop: 10, justifyContent: 'center', width: '100%' }}>
        14 dni za darmo · bez zobowiązań
      </div>
    </Sheet>
  )
}

function PremiumBanner({ onOpen }: { onOpen: () => void }) {
  return (
    <div
      className="card"
      onClick={onOpen}
      style={{
        padding: 16, marginBottom: 14, cursor: 'pointer',
        border: '1px solid var(--accent-bd)',
        background: 'linear-gradient(135deg, var(--accent-soft) 0%, var(--surface) 78%)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ width: 38, height: 38, borderRadius: 'var(--r-md)', background: 'var(--accent)', color: 'var(--accent-contrast)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Sparkles size={19} strokeWidth={1.9} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>Song Steward Premium</span>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text-2)', marginTop: 2, lineHeight: 1.35 }}>
            Zestawy z AI, statystyki bez limitu i tryb offline.
          </div>
        </div>
        <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)' }}>{PREMIUM_YEARLY} zł / rok</span>
        <span style={{ fontSize: 14, color: 'var(--text-3)', textDecoration: 'line-through' }}>{PREMIUM_MONTHLY * 12} zł</span>
        <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--accent-contrast)', background: 'var(--accent)', borderRadius: 'var(--r-pill)', padding: '3px 8px' }}>
          3 miesiące gratis
        </span>
      </div>
    </div>
  )
}

function Entry({ icon, title, sub, count = 0, onClick }: { icon: React.ReactNode; title: string; sub: string; count?: number; onClick: () => void }) {
  return (
    <button className="card" style={{ width: '100%', textAlign: 'left', padding: 14, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
      onClick={onClick}>
      <div style={{ width: 38, height: 38, borderRadius: 'var(--r-md)', background: 'var(--accent-soft)', color: 'var(--accent)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        {icon}
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)' }}>{title}</div>
        <div className="count-line">{sub}</div>
      </div>
      {count > 0 && (
        <span style={{ background: 'var(--accent)', color: 'var(--accent-contrast)', fontSize: 13.5, fontWeight: 700, padding: '3px 10px', borderRadius: 'var(--r-pill)' }}>{count}</span>
      )}
      <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)' }} />
    </button>
  )
}

// ── Settings screen ──────────────────────────────────────────────

export function Settings() {
  const navigate = useNavigate()
  const routerLoc = useRouterLocation()
  const routerState = routerLoc.state as { tab?: string; highlight?: string } | null
  const [tab, setTab] = useState<'dict' | 'filters'>(routerState?.tab === 'filters' ? 'filters' : 'dict')
  const [locHighlight, setLocHighlight] = useState(routerState?.highlight === 'location')
  const locSectionRef = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<DictConfig | null>(null)
  const [premiumOpen, setPremiumOpen] = useState(false)
  const [logoutError, setLogoutError] = useState(false)
  const { user } = useCurrentUser()
  const { data: users = [] } = useUsers(!!user?.isAdmin)
  const requestCount = users.filter(u => u.requestedAt).length

  // Ponów intencję nawigacji przy KAŻDYM wejściu na ekran (routerLoc.key jest
  // unikatowy dla wpisu w historii). Inicjalizator useState czyta routerState
  // tylko raz, więc gdy komponent jest odtwarzany bez pełnego montażu, kolejne
  // wejście z chipa lokalizacji nie przełączało zakładki na „Preferencje".
  useEffect(() => {
    if (routerState?.tab) setTab(routerState.tab === 'filters' ? 'filters' : 'dict')
    if (routerState?.highlight === 'location') setLocHighlight(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routerLoc.key])

  useEffect(() => {
    if (!locHighlight) return
    locSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setLocHighlight(false), 2200)
    return () => clearTimeout(t)
  }, [locHighlight])
  const [theme, setTheme] = useTheme()
  const [locationId, setLocationId] = useLocationFilter()
  const { data: pendingTags = [] } = usePendingTags()
  const proposalCount = useProposalCount()
  const { data: locations = [] } = useLocations()

  const pendingCount = pendingTags.length

  const handleLogout = async () => {
    // Bez sieci ciasteczko zostaje ważne, więc nie udajemy, że wylogowanie się udało.
    await api('logout', {}).then(signedOut, () => setLogoutError(true))
  }

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div className="sub-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} strokeWidth={1.7} />
          </button>
          <h1 className="t-title" style={{ fontSize: 24, margin: 0 }}>Ustawienia</h1>
        </div>
        <div className="seg" style={{ width: '100%' }}>
          <button className={tab === 'dict' ? 'on' : ''} style={{ flex: 1 }} onClick={() => setTab('dict')}>Zarządzanie</button>
          <button className={tab === 'filters' ? 'on' : ''} style={{ flex: 1 }} onClick={() => setTab('filters')}>Preferencje</button>
        </div>
      </div>

      <div className="screen-pad" style={{ paddingTop: 16 }}>
        {tab === 'dict' ? (
          <>
            {/* premium ad banner */}
            <PremiumBanner onOpen={() => setPremiumOpen(true)} />

            {/* moderation entry */}
            <div className="card" style={{ padding: 14, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
              onClick={() => navigate('/moderation')}>
              <div style={{ width: 38, height: 38, borderRadius: 'var(--r-md)', background: 'var(--src-user-soft)', color: 'var(--src-user)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <Filter size={19} strokeWidth={1.7} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>Panel moderacji</div>
                <div className="count-line">Oczekujące zmiany w tagach</div>
              </div>
              {pendingCount > 0 && (
                <span className="user-count">
                  {pendingCount}
                </span>
              )}
              <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)' }} />
            </div>

            {proposalCount > 0 && (
              <button className="card ai-entry" style={{ marginBottom: 14 }} onClick={() => navigate('/tag-proposals')}>
                <span className="ai-ico"><Sparkles size={19} strokeWidth={1.8} /></span>
                <span style={{ flex: 1 }}>
                  <span style={{ display: 'block', fontWeight: 600, fontSize: 15 }}>Propozycje AI</span>
                  <span className="count-line">Zmiany w tagach do przejrzenia</span>
                </span>
                <span className="ai-count">{proposalCount}</span>
                <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)' }} />
              </button>
            )}

            {/* tylko administrator */}
            {user?.isAdmin && (
              <>
                <Entry icon={<UsersIcon size={19} strokeWidth={1.7} />} title="Użytkownicy" count={requestCount}
                  sub={requestCount ? 'Ktoś czeka na akceptację' : 'Zaproszenia, konta i dostęp'} onClick={() => navigate('/users')} />
                <Entry icon={<Search size={19} strokeWidth={1.7} />} title="Refreny"
                  sub="Wersy, po których znajdzie się pieśń" onClick={() => navigate('/choruses')} />
                <BackupsCard />
              </>
            )}

            {/* dictionaries */}
            <div className="t-label" style={{ marginBottom: 10 }}>Słowniki danych</div>
            <div className="card" style={{ overflow: 'hidden' }}>
              <div className="list-rows">
                {DICTS.map(d => (
                  <div key={d.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', cursor: 'pointer' }}
                    onClick={() => setEditor(d)}>
                    <div style={{ width: 34, height: 34, borderRadius: 'var(--r-sm)', background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-2)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                      {d.icon}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 14.5 }}>{d.label}</div>
                      <div className="count-line">{d.sub}</div>
                    </div>
                    <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)' }} />
                  </div>
                ))}
              </div>
            </div>

            <div className="t-label" style={{ margin: '22px 0 10px' }}>Twoje konto</div>
            <AccountCard />
            <div style={{ marginTop: 14 }}>
              <Entry icon={<Bot size={19} strokeWidth={1.7} />} title="Asystenci AI"
                sub="Kto ma dostęp przez MCP i co zrobił" onClick={() => navigate('/connections')} />
            </div>

            <button className="btn btn-ghost btn-block" style={{ marginTop: 4 }} onClick={handleLogout}>
              Wyloguj się
            </button>
            {logoutError && (
              <p role="alert" style={{ color: 'var(--danger)', fontSize: 13, marginTop: 10, textAlign: 'center' }}>
                Nie udało się wylogować. Sprawdź internet i spróbuj ponownie.
              </p>
            )}
          </>
        ) : (
          <>
            {/* theme */}
            <div className="t-label" style={{ marginBottom: 10 }}>Wygląd</div>
            <div className="theme-pick" style={{ marginBottom: 22 }}>
              {[{ v: 'light' as const, label: 'Jasny', icon: <Sun size={18} strokeWidth={1.7} /> },
                { v: 'dark' as const, label: 'Ciemny', icon: <Moon size={18} strokeWidth={1.7} /> }].map(opt => (
                <button key={opt.v} className={`theme-opt${theme === opt.v ? ' on' : ''}`} onClick={() => setTheme(opt.v)}>
                  {opt.icon} {opt.label}
                  {theme === opt.v && <Check size={15} strokeWidth={1.7} style={{ marginLeft: 'auto' }} />}
                </button>
              ))}
            </div>

            {/* location filter */}
            <div ref={locSectionRef} className={locHighlight ? 'section-highlight' : ''} style={{ marginBottom: 22 }}>
              <div className="t-label" style={{ marginBottom: 9 }}>Globalny filtr lokalizacji</div>
              <div className="pill-row" style={{ marginBottom: 6 }}>
                <button className={`tag${!locationId ? ' include' : ''}`} onClick={() => setLocationId(undefined)}>
                  Wszystkie
                </button>
                {locations.map(l => (
                  <button key={l.id} className={`tag${locationId === l.id ? ' include' : ''}`} onClick={() => setLocationId(l.id)}>
                    {l.name}
                  </button>
                ))}
              </div>
              <div className="hint">Wpływa na pulpit, listę nabożeństw i statystyki pieśni.</div>
            </div>

            <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="count-line">Wersja aplikacji</span>
              <span className="t-mono" style={{ fontSize: 13, color: 'var(--text-2)' }}>v2.0</span>
            </div>
          </>
        )}
      </div>

      {editor && (
        <DictEditorSheet dict={editor} open={!!editor} onClose={() => setEditor(null)} />
      )}

      <PremiumSheet open={premiumOpen} onClose={() => setPremiumOpen(false)} />

    </div>
  )
}

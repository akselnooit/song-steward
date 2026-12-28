import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, ChevronRight, Copy, Share2, UserPlus } from 'lucide-react'
import { Sheet } from '../components/ui'
import { ErrorNote } from '../components/AuthFrame'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { messageOf } from '../lib/api'
import {
  useBlockUser, useCreateUser, useDecideUser, useDeleteUser, useInviteUser, useLogoutUser, useUpdateUser, useUsers,
  useWorshipLeaders, type AppUser,
} from '../lib/queries'

function statusOf(u: AppUser): string {
  if (u.blocked) return 'Zablokowany'
  if (u.sessions > 0 && u.lastSeenAt) return `Ostatnio ${new Date(u.lastSeenAt).toLocaleDateString('pl-PL')}`
  if (u.telegramUsername) return `Może wejść przez Telegram: @${u.telegramUsername}`
  if (u.inviteExpiresAt) return `Zaproszenie ważne do ${new Date(u.inviteExpiresAt).toLocaleDateString('pl-PL')}`
  if (!u.telegram && !u.passkeys) return 'Nie ma jak się zalogować, wyślij zaproszenie'
  return 'Niezalogowany'
}

const methodsOf = (u: AppUser) => [
  u.passkeys > 0 && 'klucz', u.telegram && 'Telegram',
].filter(Boolean).join(', ')

/** Link z zaproszenia jest pokazywany raz: w bazie zostaje tylko jego skrót. */
function LinkCard({ title, note, text, url }: { title: string; note: string; text: string; url: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})
  return (
    <div className="card" style={{ padding: 16, marginBottom: 16, borderColor: 'var(--accent-bd)', background: 'var(--accent-soft)' }}>
      <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4, color: 'var(--text)' }}>{title}</div>
      <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5, margin: '0 0 10px' }}>
        {note}
      </p>
      <div className="t-mono" style={{ fontSize: 12, wordBreak: 'break-all', userSelect: 'all', marginBottom: 12, color: 'var(--text-2)' }}>{url}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        {'share' in navigator && (
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => navigator.share({ title: text, text, url }).catch(() => {})}>
            <Share2 size={17} strokeWidth={1.7} /> Wyślij
          </button>
        )}
        <button className="btn btn-ghost" style={{ flex: 1 }} onClick={copy}>
          {copied ? <Check size={17} strokeWidth={2} /> : <Copy size={17} strokeWidth={1.7} />} {copied ? 'Skopiowano' : 'Kopiuj'}
        </button>
      </div>
    </div>
  )
}

function UserSheet({ user, users, isSelf, onClose }: { user: AppUser | null; users: AppUser[]; isSelf: boolean; onClose: () => void }) {
  const { data: leaders = [] } = useWorshipLeaders()
  const [name, setName] = useState(user?.name ?? '')
  const [telegram, setTelegram] = useState(user?.telegramUsername ? `@${user.telegramUsername}` : '')
  const [leaderId, setLeaderId] = useState(user?.leaderId ?? null)
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const create = useCreateUser()
  const update = useUpdateUser()
  const invite = useInviteUser()
  const block = useBlockUser()
  const logout = useLogoutUser()
  const remove = useDeleteUser()
  const busy = [create, update, invite, block, logout, remove].some(m => m.isPending)

  const attempt = async (work: () => Promise<void>) => {
    setError(null)
    setSaved(false)
    try {
      await work()
    } catch (err) {
      setError(messageOf(err))
    }
  }

  const save = () => attempt(async () => {
    const input = { name: name.trim(), telegramUsername: telegram.trim() || null, leaderId }
    if (user) {
      await update.mutateAsync({ id: user.id, ...input })
      setSaved(true)
    } else {
      setInviteUrl((await create.mutateAsync(input)).inviteUrl)
      setCreated(true)
    }
  })

  // Prowadzący z kontem innej osoby nie jest do wyboru.
  const taken = new Set(users.filter(u => u.id !== user?.id).map(u => u.leaderId))
  const choices = leaders.filter(l => !taken.has(l.id))

  return (
    <Sheet open onClose={onClose}>
      <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 16px' }}>{user ? user.name : created ? name : 'Nowy użytkownik'}</h2>
      {error && <ErrorNote>{error}</ErrorNote>}
      {inviteUrl && (
        <LinkCard key={inviteUrl} title="Zaproszenie gotowe" text={`Zaproszenie do Song Steward dla: ${name}`} url={inviteUrl}
          note="Wyślij ten link tylko tej osobie. Działa raz, przez 7 dni. Później nie da się go podejrzeć, ale możesz utworzyć nowy." />
      )}
      {created && !inviteUrl && (
        <LinkCard title="Dostęp gotowy" text="Masz dostęp do Song Steward. Wejdź i wybierz „Zaloguj przez Telegram”." url={window.location.origin}
          note={`Wyślij tej osobie adres aplikacji. Wejdzie od razu po wybraniu „Zaloguj przez Telegram” z konta @${telegram.trim().replace(/^.*[@/]/, '')}.`} />
      )}

      {created ? (
        <button className="btn btn-ghost btn-block" onClick={onClose}>Gotowe</button>
      ) : (
        <>
          <label className="t-label" htmlFor="user-name" style={{ display: 'block', marginBottom: 8 }}>Imię i nazwisko</label>
          <input id="user-name" className="field" value={name} maxLength={80} autoComplete="off"
            onChange={e => { setName(e.target.value); setSaved(false) }} style={{ marginBottom: 16, padding: '0 14px', height: 50 }} />

          {!user?.telegram && (
            <>
              <label className="t-label" htmlFor="user-telegram" style={{ display: 'block', marginBottom: 8 }}>Nazwa w Telegramie (niewymagana)</label>
              <input id="user-telegram" className="field" value={telegram} maxLength={100} placeholder="@jankowalski"
                autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={e => { setTelegram(e.target.value); setSaved(false) }} style={{ marginBottom: 6, padding: '0 14px', height: 50 }} />
              <div className="hint" style={{ marginBottom: 16 }}>Ta osoba wejdzie przez Telegram od razu, bez zaproszenia.</div>
            </>
          )}

          <div className="t-label" style={{ marginBottom: 8 }}>Prowadzący</div>
          <div className="pill-row" style={{ marginBottom: 6 }}>
            <button className={`tag${!leaderId ? ' include' : ''}`} onClick={() => { setLeaderId(null); setSaved(false) }}>Brak</button>
            {choices.map(l => (
              <button key={l.id} className={`tag${leaderId === l.id ? ' include' : ''}`} onClick={() => { setLeaderId(l.id); setSaved(false) }}>
                {l.name}
              </button>
            ))}
          </div>
          <div className="hint" style={{ marginBottom: 18 }}>Wybrany prowadzący będzie podpowiadany przy nowych nabożeństwach.</div>

          <button className="btn btn-primary btn-block" onClick={save} disabled={busy || !name.trim()}>
            {saved ? <><Check size={17} strokeWidth={2} /> Zapisano</> : user ? 'Zapisz' : telegram.trim() ? 'Utwórz konto' : 'Utwórz i pokaż zaproszenie'}
          </button>
        </>
      )}

      {user && (
        <>
          <div className="t-label" style={{ margin: '24px 0 10px' }}>Dostęp</div>
          <div className="hint" style={{ marginBottom: 10 }}>
            {methodsOf(user) ? `Logowanie: ${methodsOf(user)}.` : user.telegramUsername ? 'Czeka na pierwsze logowanie przez Telegram.' : 'Brak sposobu logowania.'} Zalogowane urządzenia: {user.sessions}.
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {!user.blocked && (
              <button className="btn btn-ghost btn-block" disabled={busy}
                onClick={() => attempt(async () => setInviteUrl((await invite.mutateAsync(user.id)).inviteUrl))}>
                Utwórz nowe zaproszenie
              </button>
            )}
            {!isSelf && (
              <>
                {user.sessions > 0 && (
                  <button className="btn btn-ghost btn-block" disabled={busy} onClick={() => attempt(async () => { await logout.mutateAsync(user.id) })}>
                    Wyloguj wszystkie urządzenia
                  </button>
                )}
                <button className="btn btn-ghost btn-block" disabled={busy}
                  onClick={() => attempt(async () => { await block.mutateAsync({ id: user.id, blocked: !user.blocked }); setInviteUrl(null) })}>
                  {user.blocked ? 'Odblokuj konto' : 'Zablokuj konto'}
                </button>
                <button className="btn btn-ghost btn-block" disabled={busy} style={{ color: 'var(--danger)' }}
                  onClick={() => confirmDelete
                    ? attempt(async () => { await remove.mutateAsync(user.id); onClose() })
                    : setConfirmDelete(true)}>
                  {confirmDelete ? 'Na pewno usunąć? Tego nie da się cofnąć' : 'Usuń konto'}
                </button>
                <div className="hint">Nabożeństwa i pieśni zostają także po usunięciu konta.</div>
              </>
            )}
          </div>
        </>
      )}
    </Sheet>
  )
}

export function Users() {
  const navigate = useNavigate()
  const { user: me } = useCurrentUser()
  const { data: users = [], error, isPending } = useUsers(!!me?.isAdmin)
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const decide = useDecideUser()

  if (!me?.isAdmin) return <Navigate to="/settings" replace />
  const requests = users.filter(u => u.requestedAt)
  const accepted = users.filter(u => !u.requestedAt)
  const selected = accepted.find(u => u.id === open) ?? null

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div style={{ padding: '52px 18px 0', display: 'flex', alignItems: 'center', gap: 10 }}>
        <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
          <ArrowLeft size={19} strokeWidth={1.7} />
        </button>
        <h1 className="t-title" style={{ fontSize: 24, margin: 0 }}>Użytkownicy</h1>
      </div>

      <div className="screen-pad" style={{ paddingTop: 16 }}>
        <button className="btn btn-primary btn-block" style={{ marginBottom: 16 }} onClick={() => setOpen('new')}>
          <UserPlus size={18} strokeWidth={1.7} /> Zaproś osobę
        </button>
        {error && <ErrorNote>{messageOf(error)}</ErrorNote>}
        {decide.error && <ErrorNote>{messageOf(decide.error)}</ErrorNote>}
        {requests.length > 0 && (
          <>
            <div className="t-label" style={{ marginBottom: 10 }}>Proszą o dostęp</div>
            {requests.map(u => (
              <div key={u.id} className="card" style={{ padding: 14, marginBottom: 12, borderColor: 'var(--accent-bd)' }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{u.name}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-3)', margin: '2px 0 12px' }}>
                  {new Date(u.requestedAt!).toLocaleDateString('pl-PL')}, logowanie: {methodsOf(u)}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} disabled={decide.isPending} onClick={() => decide.mutate({ id: u.id, approve: true })}>Zaakceptuj</button>
                  <button className="btn btn-ghost" style={{ flex: 1 }} disabled={decide.isPending} onClick={() => decide.mutate({ id: u.id, approve: false })}>Odrzuć</button>
                </div>
              </div>
            ))}
            <div className="t-label" style={{ margin: '20px 0 10px' }}>Mają dostęp</div>
          </>
        )}
        {isPending && <div className="hint">Wczytuję…</div>}
        {accepted.length > 0 && (
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="list-rows">
              {accepted.map(u => (
                <button key={u.id} onClick={() => setOpen(u.id)}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', minHeight: 60, textAlign: 'left', background: 'none', cursor: 'pointer', color: 'var(--text)', opacity: u.blocked ? 0.6 : 1 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 15 }}>
                      {u.name}{u.isAdmin && <span className="count-line"> · administrator</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: u.blocked ? 'var(--danger)' : 'var(--text-3)', marginTop: 2 }}>{statusOf(u)}</div>
                  </div>
                  <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {open === 'new' && <UserSheet key="new" user={null} users={users} isSelf={false} onClose={() => setOpen(null)} />}
      {selected && <UserSheet key={selected.id} user={selected} users={users} isSelf={selected.id === me.id} onClose={() => setOpen(null)} />}
    </div>
  )
}

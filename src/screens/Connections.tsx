import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, ChevronRight, Copy, Unplug } from 'lucide-react'
import { Sheet } from '../components/ui'
import { ActivityLog } from '../components/ActivityLog'
import { ErrorNote } from '../components/AuthFrame'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { messageOf } from '../lib/api'
import { callsLabel, endedLabel, placeOf, type Connection } from '../lib/connections'
import { formatMomentPL } from '../lib/dates'
import { useConnections, useEndConnection } from '../lib/queries'

function AddressCard({ address }: { address: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(address).then(() => setCopied(true), () => {})
  return (
    <div className="card" style={{ padding: 16, marginBottom: 22 }}>
      <div style={{ fontWeight: 600, fontSize: 15 }}>Połącz swojego asystenta</div>
      <p style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.5, margin: '4px 0 12px' }}>
        W programie, który obsługuje MCP (np. Claude, ChatGPT), dodaj własny łącznik z tym adresem. Potem zaloguj się tutaj jak zwykle
        i pytaj o pieśni, statystyki albo proś o dodanie pieśni do planu.
      </p>
      <div className="t-mono" style={{ fontSize: 14, wordBreak: 'break-all', userSelect: 'all', marginBottom: 12 }}>{address}</div>
      <button className="btn btn-primary btn-block" onClick={copy}>
        {copied ? <Check size={17} strokeWidth={2} /> : <Copy size={17} strokeWidth={1.7} />} {copied ? 'Skopiowano' : 'Kopiuj adres'}
      </button>
    </div>
  )
}

function ConnectionList({ connections, withOwner, onOpen }: { connections: Connection[]; withOwner: boolean; onOpen: (id: string) => void }) {
  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <div className="list-rows">
        {connections.map(c => (
          <button key={c.id} className="svc-row" style={{ paddingLeft: 14 }} onClick={() => onOpen(c.id)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>{c.name}{withOwner && ` · ${c.userName}`}</div>
              <div style={{ fontSize: 13.5, color: 'var(--text-3)', marginTop: 2 }}>
                {c.endedAt ? `Zakończony ${formatMomentPL(c.endedAt)}`
                  : c.lastUsedAt ? `Ostatnio ${formatMomentPL(c.lastUsedAt)} · ${callsLabel(c.calls)}` : 'Jeszcze nieużywany'}
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.7} style={{ color: 'var(--text-3)', flexShrink: 0 }} />
          </button>
        ))}
      </div>
    </div>
  )
}

/** Drugie dotknięcie potwierdza, bo połączyć trzeba by potem od nowa. */
function EndButton({ label, sure, busy, onEnd }: { label: string; sure: string; busy: boolean; onEnd: () => void }) {
  const [asked, setAsked] = useState(false)
  return (
    <button className={`btn btn-block ${asked ? 'btn-danger' : 'btn-ghost'}`} disabled={busy} style={asked ? undefined : { color: 'var(--danger)' }}
      onClick={() => { if (asked) onEnd(); setAsked(!asked) }}>
      <Unplug size={17} strokeWidth={1.7} /> {asked ? sure : label}
    </button>
  )
}

/** Dostępy dla asystentów AI: każdy widzi i odcina swoje, administrator także cudze. */
export function Connections() {
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const [everyone, setEveryone] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, error, isPending } = useConnections(everyone)
  const end = useEndConnection()

  const active = data?.connections.filter(c => !c.endedAt) ?? []
  const ended = data?.connections.filter(c => c.endedAt) ?? []
  const open = data?.connections.find(c => c.id === openId)

  return (
    <div className="screen" style={{ paddingTop: 0 }}>
      <div className="sub-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="icon-btn" aria-label="Wróć" onClick={() => navigate(-1)}>
            <ArrowLeft size={19} strokeWidth={1.7} />
          </button>
          <h1 className="t-title" style={{ fontSize: 24, margin: 0 }}>Asystenci AI</h1>
        </div>
        {user?.isAdmin && (
          <div className="seg seg-block" style={{ marginTop: 14 }}>
            <button className={everyone ? '' : 'on'} onClick={() => setEveryone(false)}>Moje</button>
            <button className={everyone ? 'on' : ''} onClick={() => setEveryone(true)}>Cały zespół</button>
          </div>
        )}
      </div>

      <div className="screen-pad" style={{ paddingTop: 16 }}>
        {error && <ErrorNote>{messageOf(error)}</ErrorNote>}
        {end.error && <ErrorNote>{messageOf(end.error)}</ErrorNote>}
        {isPending && <div className="hint">Wczytuję…</div>}
        {data && !everyone && <AddressCard address={data.address} />}

        {data && (
          <>
            <div className="t-label" style={{ marginBottom: 10 }}>Mają dostęp</div>
            {active.length > 0
              ? <ConnectionList connections={active} withOwner={everyone} onOpen={setOpenId} />
              : <div className="hint">Żaden asystent nie ma teraz dostępu.</div>}
            {!everyone && active.length > 1 && (
              <div style={{ marginTop: 10 }}>
                <EndButton label="Odetnij wszystkie" sure="Na pewno odciąć wszystkie?" busy={end.isPending} onEnd={() => end.mutate(undefined)} />
              </div>
            )}
            {ended.length > 0 && (
              <>
                <div className="t-label" style={{ margin: '24px 0 10px' }}>Zakończone</div>
                <ConnectionList connections={ended} withOwner={everyone} onOpen={setOpenId} />
              </>
            )}
            {everyone && (
              <>
                <div className="t-label" style={{ margin: '24px 0 10px' }}>Dziennik całego zespołu</div>
                <ActivityLog />
              </>
            )}
          </>
        )}
      </div>

      <Sheet open={!!open} onClose={() => setOpenId(null)}>
        {open && (
          <>
            <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 6px' }}>{open.name}</h2>
            <p style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.5, margin: '0 0 14px' }}>
              {!open.mine && <>Konto: {open.userName}<br /></>}
              Połączono {formatMomentPL(open.createdAt)}, {placeOf(open.host)}
              {open.endedAt && <><br />{endedLabel(open)}, {formatMomentPL(open.endedAt)}</>}
            </p>
            {!open.endedAt && (
              <EndButton key={open.id} label="Odetnij dostęp" sure="Na pewno odciąć?" busy={end.isPending} onEnd={() => end.mutate(open.id)} />
            )}
            <div className="t-label" style={{ margin: '22px 0 10px' }}>Co zostało zrobione i pobrane</div>
            <ActivityLog connection={open.id} />
          </>
        )}
      </Sheet>
    </div>
  )
}

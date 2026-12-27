import { WaveformIcon } from './WaveformIcon'

/** Wspólna rama ekranów sprzed zalogowania: znak, nazwa i treść pod spodem. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="screen" style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 'calc(32px + env(safe-area-inset-top)) 26px calc(32px + env(safe-area-inset-bottom))' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 36 }}>
          <div style={{
            width: 64, height: 64, borderRadius: 'var(--r-lg)',
            background: 'var(--accent)', color: 'var(--accent-contrast)',
            display: 'grid', placeItems: 'center', marginBottom: 18,
            boxShadow: 'var(--shadow-card)',
          }}>
            <WaveformIcon size={34} />
          </div>
          <h1 className="t-title" style={{ fontSize: 29, margin: 0, whiteSpace: 'nowrap', lineHeight: 1.1 }}>
            Song Steward
          </h1>
          <p style={{ color: 'var(--text-3)', fontSize: 14, marginTop: 8, textAlign: 'center' }}>
            Pieśni i nabożeństwa, zawsze pod ręką
          </p>
        </div>
        {children}
      </div>
    </div>
  )
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" style={{
      background: 'var(--danger-soft)', border: '1px solid var(--danger-bd)', borderRadius: 'var(--r-md)',
      padding: '12px 14px', marginBottom: 16, color: 'var(--danger)', fontSize: 14, lineHeight: 1.5,
    }}>
      {children}
    </div>
  )
}

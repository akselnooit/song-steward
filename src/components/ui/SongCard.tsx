import { keyLabel, collectionClass, shortAuthor } from '../../lib/utils'
import type { LineHit } from '../../lib/search'
import { LineMatch } from './LineMatch'

interface SongCardProps {
  collection: string
  number: number
  title: string
  author: string
  songKey?: string
  minor?: boolean
  showKey?: boolean
  right?: React.ReactNode
  onClick?: () => void
  // Wizualne oznaczenie statusu w dzisiejszym nabożeństwie. Na razie używamy tylko
  // 'sung'; 'planned' zarezerwowane na przyszłe, subtelniejsze oznaczenie.
  mark?: 'sung' | 'planned'
  /** Wers, po którym znalazło ją szukanie. */
  hit?: LineHit | null
}

export function SongCard({ collection, number, title, author, songKey, minor = false, showKey = true, right, onClick, mark, hit = null }: SongCardProps) {
  const showCol3 = author || (showKey && songKey)
  return (
    <div className={`song-card${mark ? ` mark-${mark}` : ''}`} onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <span className={`badge-col ${collectionClass(collection)}`}>{collection} {number}</span>
      <div className="meta">
        <div className="title" style={{ textWrap: 'pretty' } as React.CSSProperties}>{title}</div>
        <LineMatch hit={hit} />
      </div>
      {showCol3 && (
        <div className="song-side">
          {author && <span className="author" title={author}>{shortAuthor(author)}</span>}
          {showKey && songKey && (
            <span className="key t-mono">{keyLabel(songKey, minor)}</span>
          )}
        </div>
      )}
      {right}
    </div>
  )
}

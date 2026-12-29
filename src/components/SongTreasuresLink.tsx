import { songTreasuresUrl } from '../lib/utils'
import songTreasuresIcon from '../assets/song-treasures-icon.png'

/** Universal/app link: na telefonie otwiera natywną aplikację. */
export function SongTreasuresLink({ collection, number }: { collection: string; number: number }) {
  return (
    <a className="btn btn-treasures btn-block" href={songTreasuresUrl(collection, number)} target="_blank" rel="noopener noreferrer"
      style={{ justifyContent: 'flex-start', gap: 10 }}>
      <img src={songTreasuresIcon} alt="" aria-hidden="true" width={22} height={22} style={{ borderRadius: 5, flexShrink: 0 }} />
      Otwórz w Song Treasures
    </a>
  )
}

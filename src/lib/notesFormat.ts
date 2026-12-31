// Najprostsze formatowanie notatek: punkty, numery i pogrubienie. W bazie leży zwykły tekst
// („- punkt", „1. punkt", „**grubo**"), więc stare notatki i asystenci AI czytają go bez zmian.

const BULLET = /^\s*[-–—•]\s+(.*)$/
const NUMBER = /^\s*(\d{1,4})\.\s+(.*)$/

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = (text: string) => escape(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') || '<br>'

/** Notatka jako HTML, do podglądu i do edytora. Treść jest zawsze oczyszczona, znaczniki są tylko nasze. */
export function notesHtml(text: string): string {
  let html = '', list = '', last = 0
  const open = (kind: '' | 'ul' | 'ol') => {
    if (kind === list) return
    if (list) html += `</${list}>`
    if (kind) html += `<${kind}>`
    list = kind
    last = 0
  }
  for (const line of text.split('\n')) {
    const bullet = BULLET.exec(line), number = bullet ? null : NUMBER.exec(line)
    if (bullet) {
      open('ul')
      html += `<li>${inline(bullet[1])}</li>`
    } else if (number) {
      open('ol')
      // Numer zostaje taki, jak go wpisano: w notatkach bywają to numery pieśni, nie kolejność.
      const n = Number(number[1])
      html += `<li${n === last + 1 ? '' : ` value="${n}"`}>${inline(number[2])}</li>`
      last = n
    } else {
      open('')
      html += `<div>${inline(line)}</div>`
    }
  }
  open('')
  return html
}

/** Tyle z węzła DOM potrzeba do odczytania notatki. */
export interface NoteNode {
  nodeName: string
  nodeValue: string | null
  childNodes: ArrayLike<NoteNode>
  getAttribute?(name: string): string | null
  style?: { fontWeight?: string }
}

const BLOCKS = new Set(['DIV', 'P', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE'])

function isBold(node: NoteNode, inherited: boolean): boolean {
  const weight = node.style?.fontWeight
  if (weight) return weight === 'bold' || weight === 'bolder' || Number(weight) >= 600
  return inherited || node.nodeName === 'B' || node.nodeName === 'STRONG'
}

/** Odwrotność `notesHtml`: treść edytora jako zwykły tekst. Nieznane znaczniki tracą wygląd, ale nigdy treść. */
export function notesText(root: NoteNode): string {
  const lines: string[] = []
  let line: { prefix: string; runs: { text: string; bold: boolean }[] } | null = null
  let prefix = ''   // znak listy czeka na pierwszy wiersz punktu

  const start = () => {
    line ??= { prefix, runs: [] }
    prefix = ''
    return line
  }
  const end = () => {
    if (!line) return
    lines.push(line.prefix + line.runs.map(r => r.bold && r.text.trim() ? `**${r.text}**` : r.text).join(''))
    line = null
  }
  const add = (text: string, bold: boolean) => {
    const { runs } = start()
    const before = runs[runs.length - 1]
    if (before?.bold === bold) before.text += text
    else runs.push({ text, bold })
  }
  const walk = (node: NoteNode, bold: boolean, list: { ordered: boolean; last: number }) => {
    for (const child of Array.from(node.childNodes)) {
      const name = child.nodeName
      if (name === '#text') {
        (child.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '').split('\n').forEach((text, i) => {
          if (i > 0) { start(); end() }
          if (text) add(text, bold)
        })
      } else if (name === 'BR') {
        start()
        end()
      } else if (BLOCKS.has(name)) {
        end()
        if (name === 'LI') {
          list.last = Number(child.getAttribute?.('value')) || list.last + 1
          prefix = list.ordered ? `${list.last}. ` : '- '
        }
        walk(child, isBold(child, bold), name === 'OL' || name === 'UL'
          ? { ordered: name === 'OL', last: (Number(child.getAttribute?.('start')) || 1) - 1 } : list)
        if (name === 'LI' && prefix) start()
        end()
      } else {
        walk(child, isBold(child, bold), list)
      }
    }
  }
  walk(root, false, { ordered: false, last: 0 })
  end()
  return lines.join('\n')
}

/** Znak listy na początku wiersza: `length` to on sam ze spacją, `from` to wpisany numer albo `null` przy punkcie. */
export function listStart(line: string): { length: number; from: number | null } | null {
  const mark = /^(?:[-–—•]|(\d{1,4})\.)\s/.exec(line)
  return mark && { length: mark[0].length, from: mark[1] ? Number(mark[1]) : null }
}

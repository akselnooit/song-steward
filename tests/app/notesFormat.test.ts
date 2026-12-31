import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listStart, notesHtml, notesText, type NoteNode } from '../../src/lib/notesFormat.ts'

/** Tyle HTML-a, ile tworzy edytor: znaczniki z atrybutami w cudzysłowach. */
function dom(html: string): NoteNode {
  const root = { nodeName: 'DIV', nodeValue: null, childNodes: [] as NoteNode[] }
  const open = [root]
  for (const [, close, name, attributes = '', text] of html.matchAll(/<(\/?)(\w+)([^>]*)>|([^<]+)/g)) {
    const parent = open[open.length - 1]
    if (text !== undefined) {
      const nodeValue = text.replace(/&nbsp;/g, '\u00a0').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      parent.childNodes.push({ nodeName: '#text', nodeValue, childNodes: [] })
    } else if (close) open.pop()
    else {
      const get = (key: string) => new RegExp(`${key}="([^"]*)"`).exec(attributes)?.[1] ?? null
      const node = {
        nodeName: name.toUpperCase(), nodeValue: null, childNodes: [] as NoteNode[], getAttribute: get,
        style: { fontWeight: /font-weight: *(\w+)/.exec(get('style') ?? '')?.[1] },
      }
      parent.childNodes.push(node)
      if (name !== 'br') open.push(node)
    }
  }
  return root
}
const back = (html: string) => notesText(dom(html))

test('notatka: punkty, numery i pogrubienie', () => {
  assert.equal(notesHtml('Plan\n- jeden\n– dwa\n1. trzy\n2. **cztery** pięć'),
    '<div>Plan</div><ul><li>jeden</li><li>dwa</li></ul><ol><li>trzy</li><li><b>cztery</b> pięć</li></ol>')
})

test('notatka: numery zostają takie, jak je wpisano', () => {
  const text = '123. Pierwsza\n45. Druga\n46. Trzecia\nprzerwa\n4. Czwarta'
  assert.match(notesHtml(text), /<li value="123">.*<li value="45">Druga<\/li><li>Trzecia/)
  assert.equal(back(notesHtml(text)), text)
})

test('notatka: to, co nie jest listą, zostaje zwykłym tekstem', () => {
  for (const text of ['-5 stopni', '31.12 próba', 'godz. 10. rano', '2 * 3 ** 4', 'a - b']) {
    assert.equal(notesHtml(text), `<div>${text}</div>`)
  }
})

test('notatka: cudzy HTML jest tylko tekstem', () => {
  assert.equal(notesHtml('- <img src=x onerror=alert(1)> & **<b>**'), '<ul><li>&lt;img src=x onerror=alert(1)&gt; &amp; <b>&lt;b&gt;</b></li></ul>')
})

test('notatka: otwarcie i odczytanie niczego nie zmienia', () => {
  for (const text of ['', 'a', 'a\n', '\n\na\n\nb', '- a\n- \n- b', '1. a\n1. b', '- a\n1. b\n- c', '**a** b **c**\n**d**', '- **a**', '<i>x</i> & y', '  wcięcie']) {
    assert.equal(back(notesHtml(text)), text)
  }
})

test('notatka: znaczniki, które przeglądarki wstawiają same', () => {
  assert.equal(back('goły tekst<div>drugi&nbsp;wiersz</div>'), 'goły tekst\ndrugi wiersz')
  assert.equal(back('<div>a<br>b</div><div>c<br></div>'), 'a\nb\nc')
  assert.equal(back('<div><ul><li>a</li><li><br></li></ul></div>'), '- a\n- ')
  assert.equal(back('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>'), '- a\n- b\n- c')
  assert.equal(back('<ol start="3"><li>a</li><li>b</li></ol>'), '3. a\n4. b')
  assert.equal(back('<div><span style="font-weight: 700">a</span><b>b</b><strong> c</strong> d</div>'), '**ab c** d')
  assert.equal(back('<div><b>a<span style="font-weight: normal">b</span></b><i>c</i><b></b></div>'), '**a**bc')
})

test('notatka: co zaczyna listę', () => {
  assert.deepEqual(['- ', '–\u00a0jeden', '1. ', '12. dwa'].map(listStart),
    [{ length: 2, from: null }, { length: 2, from: null }, { length: 3, from: 1 }, { length: 4, from: 12 }])
  assert.deepEqual(['-', '1.', 'a - ', '31.12 ', '-5'].map(listStart), [null, null, null, null, null])
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RELEASES } from '../../src/lib/changelog.ts'

test('lista zmian: numery i daty idą od najnowszych, a każda wersja coś zmienia', () => {
  const order = (version: string) => { const [major, minor] = version.split('.').map(Number); return major * 1000 + minor }
  RELEASES.forEach((r, i) => {
    assert.match(r.version, /^\d+\.\d+$/)
    assert.match(r.date, /^\d{4}-\d\d-\d\d$/)
    assert.ok(r.changes.length > 0)
    const older = RELEASES[i + 1]
    if (older) assert.ok(order(r.version) > order(older.version) && r.date >= older.date, r.version)
  })
})

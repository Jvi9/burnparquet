import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupByPeriod, hasDates, pickPeriod, PERIODS } from '../../src/core/aggregate.js'

const H = 3_600_000
const t0 = Date.UTC(2026, 5, 22, 15) // a Monday
const rows = []
for (let h = 0; h < 72; h++) for (const id of ['a', 'b']) rows.push({ id, t: new Date(t0 + h * H), v: id === 'a' ? h : 100 })
const view = rows.map((_, i) => i)

test('weeks start on Monday, months and years on the 1st (UTC)', () => {
  const wed = Date.UTC(2026, 5, 24, 13)
  assert.equal(new Date(PERIODS.week.start(wed)).toISOString(), '2026-06-22T00:00:00.000Z')
  assert.equal(new Date(PERIODS.week.start(Date.UTC(2026, 5, 28, 23))).toISOString(), '2026-06-22T00:00:00.000Z')
  assert.equal(new Date(PERIODS.month.start(wed)).toISOString(), '2026-06-01T00:00:00.000Z')
  assert.equal(new Date(PERIODS.year.start(wed)).toISOString(), '2026-01-01T00:00:00.000Z')
})

test('pickPeriod keeps the number of buckets small', () => {
  assert.equal(pickPeriod(10 * H), 'hour')
  assert.equal(pickPeriod(30 * 24 * H), 'day')
  assert.equal(pickPeriod(3 * 365 * 24 * H), 'month')
  assert.equal(pickPeriod(60 * 24 * H, 60, 24 * H), 'week', 'daily data is not grouped by day')
  const auto = groupByPeriod(rows, view, { timeCol: 't', measures: ['v'] })
  assert.equal(auto.period, 'day', 'hourly readings over three days: by day')
})

test('groupByPeriod: per day, per item, with mean/min/max/count', () => {
  const r = groupByPeriod(rows, view, { timeCol: 't', measures: ['v'], period: 'day', itemCol: 'id', itemOrder: new Map([['b', 0], ['a', 1]]) })
  assert.deepEqual(r.groups.slice(0, 2).map(g => g.item), ['b', 'a'], 'items in the given order')
  r.groups.sort((x, y) => x.start - y.start || String(x.item).localeCompare(String(y.item)))
  assert.equal(r.period, 'day')
  // 15:00 on day 1 to 14:00 on day 4: four days, two items each.
  assert.equal(r.groups.length, 8)
  const first = r.groups[0]
  assert.equal(first.label, '2026-06-22')
  assert.equal(first.item, 'a')
  assert.equal(first.n, 9)
  assert.equal(first.stats.v.min, 0)
  assert.equal(first.stats.v.max, 8)
  assert.equal(first.stats.v.mean, 4)
  assert.equal(r.groups[1].stats.v.mean, 100)
  const all = groupByPeriod(rows, view, { timeCol: 't', measures: ['v'], period: 'day' })
  assert.equal(all.groups.length, 4)
  assert.equal(all.groups.reduce((n, g) => n + g.n, 0), rows.length)
})

test('groupByPeriod follows the view and skips rows without a date', () => {
  const rs = [{ t: '2026-01-05', v: 1 }, { t: null, v: 2 }, { t: '2026-02-01', v: 3 }]
  const r = groupByPeriod(rs, [0, 1], { timeCol: 't', measures: ['v'], period: 'month' })
  assert.equal(r.skipped, 1)
  assert.deepEqual(r.groups.map(g => g.label), ['2026-01'])
  assert.equal(hasDates(rs, 't'), true)
  assert.equal(hasDates([{ year: 2020 }], 'year'), false)
})

test('itemTrends: slope per day over each item\'s last week; bboxSummary counts what the map shows', async () => {
  const { itemTrends, bboxSummary } = await import('../../src/core/aggregate.js')
  const D = 24 * H
  const rs = []
  for (let d = 0; d < 20; d++) rs.push({ id: 'up', t: new Date(d * D), v: d < 10 ? 100 : 2 * d }, { id: 'flat', t: new Date(d * D), v: 5 })
  rs.push({ id: 'few', t: new Date(0), v: 1 })
  const shape = { itemCol: 'id', timeCol: 't', items: [{ key: 'up' }, { key: 'flat' }, { key: 'few' }] }
  const tr = itemTrends(rs, shape, 'v')
  assert.ok(Math.abs(tr.get('up') - 2) < 1e-9, 'only the last 7 days count')
  assert.equal(tr.get('flat'), 0)
  assert.equal(tr.get('few'), null)

  const geo = { itemNote: 'x', features: [{ id: 0 }, { id: 1 }], bboxes: [[1, 1, 1, 1], [5, 5, 5, 5]] }
  const s = bboxSummary({ rows: [{ v: 2 }, { v: 4 }], geo, shape, numericColumns: ['v'] }, [0, 0, 2, 2])
  assert.equal(s.unit, 'items')
  assert.equal(s.count, 1)
  assert.deepEqual(s.measures[0], { name: 'v', n: 1, mean: 2, min: 2, max: 2 })
})

import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import localforage from 'localforage'
import type { Stock } from '../src/model/Stock'

const originalCreate = localforage.createInstance
let records: Map<string, Stock>
let repository: typeof import('../src/data/self-select-stock-repository')['selfSelectStockRepository']
let instance = 0
let failWrites = false
const stock = (exchange: string, type: Stock['type']): Stock => ({
  code: '000001', exchange, type, name: `${exchange} ${type}`, price: '10',
  holdingPrice: 8, holdingShares: 100,
} as Stock)

beforeEach(async () => {
  records = new Map()
  failWrites = false
  localforage.createInstance = (() => ({
    keys: async () => [...records.keys()],
    getItem: async (key: string) => structuredClone(records.get(key) ?? null),
    setItem: async (key: string, value: Stock) => {
      if (failWrites) throw new Error('storage unavailable')
      records.set(key, structuredClone(value))
      return value
    },
    removeItem: async (key: string) => { records.delete(key) },
    clear: async () => { records.clear() },
  })) as typeof originalCreate
  repository = (await import(`../src/data/self-select-stock-repository.ts?case=${instance++}`)).selfSelectStockRepository
})

afterEach(() => { localforage.createInstance = originalCreate })

test('same-code securities coexist and deleting one leaves the other intact', async () => {
  const index = stock('SH', 'index')
  const bank = stock('SZ', 'stock')
  await repository.save(index)
  await repository.save(bank)
  assert.equal((await repository.all()).length, 2)
  await repository.remove(index)
  assert.deepEqual((await repository.all()).map(item => item.exchange), ['SZ'])
})

test('legacy keys migrate without losing holdings or order', async () => {
  records.set('000001', { ...stock('SH', 'index'), sortOrder: 4 })
  const items = await repository.all()
  assert.equal(items[0].holdingPrice, 8)
  assert.equal(items[0].holdingShares, 100)
  assert.equal(items[0].sortOrder, 4)
  assert.deepEqual([...records.keys()], ['SH:index:000001'])
})

test('a resumed migration preserves the newer record and never deletes an unwritten legacy record', async () => {
  records.set('000001', stock('SH', 'index'))
  records.set('SH:index:000001', { ...stock('SH', 'index'), holdingPrice: 9 })
  assert.equal((await repository.all())[0].holdingPrice, 9)
  assert.equal(records.size, 1)

  records.set('600519', { ...stock('SH', 'stock'), code: '600519' })
  failWrites = true
  await assert.rejects(repository.all())
  assert.ok(records.has('600519'))
  failWrites = false
  assert.equal((await repository.all()).length, 2)
})

test('holding edits survive reload and stale reordering without modifying the same-code sibling', async () => {
  const index = stock('SH', 'index')
  const bank = stock('SZ', 'stock')
  await repository.save(index)
  await repository.save(bank)
  const oldList = await repository.all()
  await Promise.all([
    repository.updateHolding(bank, { holdingPrice: 12.5 }),
    repository.updateHolding(bank, { holdingShares: 250 }),
  ])
  await repository.saveOrder(oldList.reverse())
  const items = await repository.all()
  assert.equal(items[0].exchange, 'SZ')
  assert.equal(items[0].holdingPrice, 12.5)
  assert.equal(items[0].holdingShares, 250)
  assert.equal(items[1].holdingPrice, 8)
  await repository.remove(index)
  await repository.saveOrder(oldList)
  assert.equal((await repository.all()).length, 1, 'stale sorting must not resurrect deleted selections')
})

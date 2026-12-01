import assert from 'node:assert/strict'
import { test } from 'node:test'
import axios from 'axios'
import { MetalApi, getMetalQuoteStatus, type MetalPrice } from '../src/api/metal-api'

const now = Date.parse('2026-12-01T04:00:00Z')
const quote: MetalPrice = {
  code: 'XAUUSD', name: 'Gold', price: 4000, changePercent: 1,
  updatedAt: new Date(now).toISOString(), stale: false, marketState: 'open', quoteAgeSeconds: 0,
}

test('closed, stale, aged and timestamp-free metal prices are marked', () => {
  assert.equal(getMetalQuoteStatus(quote, now), '')
  assert.equal(getMetalQuoteStatus({ ...quote, marketState: 'closed' }, now), '已收盘')
  assert.equal(getMetalQuoteStatus({ ...quote, stale: true }, now), '旧报价')
  assert.equal(getMetalQuoteStatus(quote, now + 120001), '旧报价')
  assert.equal(getMetalQuoteStatus({ ...quote, quoteAgeSeconds: 121 }, now), '旧报价')
  assert.equal(getMetalQuoteStatus({ ...quote, updatedAt: '' }, now), '旧报价')
})

test('the metal adapter retains quote age and market state for the UI', async t => {
  const adapter = axios.defaults.adapter
  t.after(() => { axios.defaults.adapter = adapter })
  axios.defaults.adapter = async config => ({
    status: 200, statusText: 'OK', headers: {}, config,
    data: Object.fromEntries(['XAUUSD', 'XAGUSD', 'XCUUSD', 'XPTUSD'].map(symbol => [symbol, {
      symbol, mid: 4000, dayDiffPercent: 1, timestamp: quote.updatedAt,
      stale: true, marketState: 'closed', quoteAgeSeconds: 180,
    }])),
  })
  const prices = await MetalApi.getPrices()
  assert.equal(prices.length, 4)
  assert.equal(prices[0].quoteAgeSeconds, 180)
  assert.equal(prices[0].marketState, 'closed')
  assert.equal(prices[0].stale, true)
})

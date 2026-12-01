import assert from 'node:assert/strict'
import { GoldApi } from '../src/api/gold-api'

for (const instrument of process.argv.slice(2).length ? process.argv.slice(2) : ['Au99.99']) {
  try {
    const quote = await GoldApi.quotations(instrument)
    assert.equal(quote.heyue, instrument)
    assert.ok(Number.isFinite(quote.latestPrice) && quote.latestPrice > 0, 'gold price must be available')
    assert.ok(quote.data.length >= 2, 'gold sparkline needs at least two real points')
    assert.equal(quote.times.length, quote.data.length)
    assert.ok(quote.data.every(price => Number.isFinite(Number(price)) && Number(price) > 0))
    console.log(JSON.stringify({ instrument, price: quote.latestPrice, previousClose: quote.yesterdayClose, points: quote.data.length, time: quote.delaystr }))
  } catch (error) {
    console.error(`${instrument}: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

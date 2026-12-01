// Opt-in network check: pnpm exec esno tests/stock-indices.live.ts
import assert from 'node:assert/strict'
import { StockApi } from '../src/api/stock-api'

async function checkIndex(code: string) {
  const matches = await StockApi.search(code)
  const index = matches.find(item => item.code === code && item.type === 'index')
  assert.ok(index, `${code} must be selectable as an index`)
  const quote = await StockApi.getStock(index)
  assert.ok(quote && Number(quote.price) > 0, `${code} must have a real quote`)
  assert.equal(quote.type, 'index')
  const chart = await StockApi.getQuotationMinute(index)
  assert.ok(chart.newMarketData.marketData.length >= 2, `${code} must have drawable intraday data`)
  assert.equal(chart.basicinfos.code, code)
  console.log(`PASS ${code}: search, quote and ${chart.newMarketData.marketData.length} ${chart.provider} points`)
}

for (const code of ['HSI', 'HSCEI', 'HSTECH', 'DJIA', 'NDX', 'NDX100', 'SPX']) {
  try {
    await checkIndex(code)
  } catch (error) {
    console.error(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

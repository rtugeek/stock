// Force Tencent offline, then exercise the real public fallback through the application API.
// pnpm exec esno tests/stock-api-fallback.live.ts
import assert from 'node:assert/strict'
import axios from 'axios'
import { StockApi, type StockIdentifier } from '../src/api/stock-api'

const originalAdapter = axios.defaults.adapter
const networkAdapter = axios.getAdapter(originalAdapter)
axios.defaults.adapter = config => {
  if (new URL(config.url!).hostname.endsWith('gtimg.cn')) return Promise.reject(new Error('Simulated Tencent outage'))
  return networkAdapter(config)
}

const securities: StockIdentifier[] = [
  { code: '000001', type: 'index', exchange: 'SH' },
  { code: '000001', type: 'stock', exchange: 'SZ' },
  '600519', '01810', '920009', 'AAPL',
  { code: 'IBM', exchange: 'NYSE' },
  { code: 'BRK.B', exchange: 'NYSE' },
  { code: 'SPY', exchange: 'AMEX' },
]

try {
  for (const input of securities) {
    const code = typeof input === 'string' ? input : input.code
    try {
      const quote = await StockApi.getQuotationMinute(input)
      assert.equal(quote.provider, 'eastmoney')
      assert.equal(quote.basicinfos.code, code)
      assert.ok(quote.newMarketData.marketData.length >= 2)
      assert.ok(quote.getCurrentPrice() > 0 && quote.getPreClose() > 0)
      assert.ok(Number.isFinite(quote.getRatio()))
      console.log(`PASS ${quote.basicinfos.exchange} ${code}: ${quote.newMarketData.marketData.length} Eastmoney points`)
    } catch (error) {
      const cause = (error as { eastmoneyError?: unknown }).eastmoneyError ?? error
      console.error(`FAIL ${code}: ${cause instanceof Error ? cause.message : String(cause)}`)
      process.exitCode = 1
    }
  }
} finally {
  axios.defaults.adapter = originalAdapter
}

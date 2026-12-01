// Opt-in network smoke test: pnpm exec esno tests/stock-api.live.ts
import assert from 'node:assert/strict'
import { StockApi, type StockIdentifier } from '../src/api/stock-api'

const suggestions = await StockApi.search('000001')
assert.ok(suggestions.some(s => s.name === '上证指数' && s.exchange === 'SH'))
assert.ok(suggestions.some(s => s.name === '平安银行' && s.exchange === 'SZ'))
console.log('PASS search: distinct Shanghai index and Shenzhen stock')

const securities: StockIdentifier[] = [
  { code: '000001', type: 'index', exchange: 'SH' },
  { code: '399001', type: 'index', exchange: 'SZ' },
  { code: '399006', type: 'index', exchange: 'SZ' },
  { code: '000001', type: 'stock', exchange: 'SZ' },
  '600519', '01810', 'AAPL',
  { code: 'MSFT', exchange: 'NASDAQ' },
  { code: 'NVDA', exchange: 'NASDAQ' },
  { code: 'TSLA', exchange: 'NASDAQ' },
  { code: 'IBM', exchange: 'NYSE' },
  { code: 'BRK.B', exchange: 'NYSE' },
  { code: 'SPY', exchange: 'AMEX' },
  { code: '510300', type: 'fund', exchange: 'SH' },
  { code: '920009', type: 'stock', exchange: 'BJ' },
]

for (const security of securities) {
  const stock = await StockApi.getStock(security)
  assert.ok(stock && Number(stock.price) > 0)
  assert.ok(!stock.name.includes('\ufffd'), 'Quote names must decode correctly from GBK')
  assert.ok(Number.isFinite(Number.parseFloat(stock.ratio)))
  const quotation = await StockApi.getQuotationMinute(security)
  assert.equal(quotation.basicinfos.code, stock.code)
  assert.ok(quotation.getCurrentPrice() > 0 && quotation.getPreClose() > 0)
  assert.ok(quotation.newMarketData.marketData.length >= 2, `${stock.code} needs at least two points to draw its sparkline`)
  assert.ok(quotation.newMarketData.marketData.every(row => Number(row.p.split(',')[1]) > 0))
  console.log(`PASS ${stock.exchange} ${stock.code} ${stock.name}: quote + ${quotation.newMarketData.marketData.length} intraday points`)
}

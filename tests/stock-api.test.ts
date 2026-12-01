import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, type TestContext } from 'node:test'
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { StockApi } from '../src/api/stock-api'

const originalAdapter = axios.defaults.adapter
const originalNow = Date.now
let now = originalNow()
let requests: InternalAxiosRequestConfig[]
let respond: (config: InternalAxiosRequestConfig) => unknown

beforeEach(() => {
  now += 60_000
  Date.now = () => now
  requests = []
  axios.defaults.adapter = (async config => {
    requests.push(config)
    const data = await respond(config)
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }) as AxiosAdapter
})

afterEach(() => {
  axios.defaults.adapter = originalAdapter
  Date.now = originalNow
})

function quote(symbol: string, overrides: Record<number, string> = {}) {
  const fields = Array<string>(90).fill('')
  Object.assign(fields, {
    1: 'Example', 2: symbol.slice(2), 3: '1465.50', 4: '1472.36', 5: '1465.00',
    6: '47754', 30: '20261130161448', 31: '-6.86', 32: '-0.47',
    33: '1490.00', 34: '1456.36', 37: '700797', 38: '0.38', 39: '22.30',
    43: '2.28', 45: '18319.95', 46: '6.76', ...overrides,
  })
  return fields
}

function quoteBuffer(symbol: string, overrides: Record<number, string> = {}) {
  return new TextEncoder().encode(`v_${symbol}="${quote(symbol, overrides).join('~')}";`).buffer
}

test('quotes keep provider prices, percentage points and ETF precision', async () => {
  respond = () => quoteBuffer('sh510300', { 3: '4.183', 4: '4.162', 31: '0.021', 32: '0.50' })
  const result = await StockApi.getStock({ code: '510300', type: 'fund', exchange: 'SH' })
  assert.equal(result?.price, '4.183')
  assert.equal(result?.increase, '0.021')
  assert.equal(result?.ratio, '0.50%')
  assert.equal(result?.type, 'fund')
  assert.equal(result?.peRate, '22.30')
  assert.equal(result?.pbRate, '6.76')
})

test('the same numeric code routes an index and a stock to different exchanges', async () => {
  respond = config => quoteBuffer(config.params.q)
  const index = await StockApi.getIndex('000001')
  const stock = await StockApi.getStock({ code: '000001', exchange: 'SZ', type: 'stock' })
  assert.equal(index?.exchange, 'SH')
  assert.equal(index?.type, 'index')
  assert.equal(stock?.exchange, 'SZ')
  assert.deepEqual(requests.map(r => r.params.q), ['sh000001', 'sz000001'])
})

test('legacy codes, Beijing stocks, HK and US symbols map correctly', async () => {
  respond = config => quoteBuffer(config.params.q)
  for (const input of ['600519', '01810', '920009', { code: 'IBM', exchange: 'NYSE' }, 'BRK.B']) {
    await StockApi.getStock(input)
  }
  assert.deepEqual(requests.map(r => r.params.q), ['sh600519', 'hk01810', 'bj920009', 'usIBM', 'usBRK.B'])
})

test('search uses actual names, distinguishes same-code securities and omits unsupported OTC funds', async () => {
  respond = () => ({ QuotationCodeTable: { Status: 0, Data: [
    { Code: '000001', Name: '平安银行', MktNum: '0', SecurityTypeName: '深A', Classify: 'AStock' },
    { Code: '000001', Name: '上证指数', MktNum: '1', SecurityTypeName: '指数', Classify: 'Index' },
    { Code: '000001', Name: '华夏成长混合', MktNum: '150', SecurityTypeName: '基金', Classify: 'OTCFUND' },
    { Code: '920009', Name: '丹娜生物', MktNum: '0', SecurityTypeName: '京A', Classify: 'NEEQ' },
  ] } })
  const stocks = await StockApi.search('000001')
  assert.deepEqual(stocks.map(s => [s.name, s.exchange, s.type]), [
    ['平安银行', 'SZ', 'stock'], ['上证指数', 'SH', 'index'], ['丹娜生物', 'BJ', 'stock'],
  ])
  assert.equal(stocks[0].price, '--')
})

test('intraday data preserves previous close and skips invalid points', async () => {
  respond = () => ({ code: 0, data: { sh600519: {
    data: { date: '20261130', data: ['0930 1465.00 354 51861000', '0931 1458.88 2247 328704595.14', '0932 -- 2247'] },
    qt: { sh600519: quote('sh600519'), market: ['2026-11-30 16:15:00|SH_close_已收盘'] },
  } } })
  const result = await StockApi.getQuotationMinute('600519')
  assert.equal(result.getPreClose(), 1472.36)
  assert.equal(result.getCurrentPrice(), 1465.5)
  assert.equal(result.getRatio(), -0.47)
  assert.equal(result.getTradeStatus(), '已收盘')
  assert.equal(result.newMarketData.marketData.length, 2)
  assert.equal(result.newMarketData.marketData[1].p.split(',')[1], '1458.88')
  assert.equal(result.update.text, '2026-11-30 16:14:48')
})

test('global index search keeps supported indices distinct from identically named US securities', async () => {
  respond = () => ({ QuotationCodeTable: { Status: 0, Data: [
    { Code: 'HSI', Name: '恒生指数', MktNum: '100', SecurityTypeName: '指数', Classify: 'HK' },
    { Code: 'HSTECH', Name: '恒生科技指数', MktNum: '124', SecurityTypeName: '指数', Classify: 'UniversalIndex' },
    { Code: 'DJIA', Name: '道琼斯', MktNum: '100', SecurityTypeName: '指数', Classify: 'UniversalIndex' },
    { Code: 'DJIA', Name: 'Global X ETF', MktNum: '107', SecurityTypeName: '美股', Classify: 'UsStock' },
    { Code: 'UNKNOWN', Name: 'Unmapped index', MktNum: '100', SecurityTypeName: '指数', Classify: 'UniversalIndex' },
  ] } })
  const results = await StockApi.search('global indices')
  assert.deepEqual(results.map(item => [item.code, item.exchange, item.type]), [
    ['HSI', 'HK', 'index'], ['HSTECH', 'HK', 'index'], ['DJIA', 'US', 'index'], ['DJIA', 'AMEX', 'stock'],
  ])
  respond = config => quoteBuffer(config.params.q)
  for (const result of results) await StockApi.getStock(result)
  assert.deepEqual(requests.slice(1).map(request => request.params.q), ['hkHSI', 'hkHSTECH', 'us.DJI', 'usDJIA'])
})

test('HK intraday data uses share volumes and keeps the provider trading status', async () => {
  respond = () => ({ code: 0, data: { hk01810: {
    data: { date: '20261130', data: ['0930 27.680 610716 16904632.800', '0931 27.700 700000 19390000'] },
    qt: { hk01810: quote('hk01810', { 3: '26.720', 4: '27.800', 30: '2026/11/30 16:08:21', 37: '7618791935.260' }), market: ['2026-11-30 10:00:00|HK_open_交易中'] },
  } } })
  const result = await StockApi.getQuotationMinute('01810')
  assert.equal(result.getPreClose(), 27.8)
  assert.equal(result.isTrading(), true)
  assert.ok(Math.abs(Number(result.newMarketData.marketData[0].p.split(',')[2]) - 27.68) < 0.001)
})

test('US sparklines receive a full session instead of the generic endpoint single-point snapshot', async () => {
  // Real upstream behavior: minute/query returns one snapshot for US symbols;
  // usMinute/query returns the session. Both responses otherwise look successful.
  respond = config => {
    const symbol = config.params.code as string
    const fullSession = config.url?.endsWith('/usMinute/query')
    return { code: 0, data: { [symbol]: {
      data: {
        date: fullSession ? '20261130' : '',
        data: fullSession
          ? ['0930 358.47 529780', '0931 358.10 738241', '1600 354.00 62214861']
          : ['1600 354.00 62214861'],
      },
      qt: {
        [symbol]: quote(symbol, { 3: '354.00', 4: '358.54', 30: '2026-11-30 16:00:00', 31: '-4.54', 32: '-1.27' }),
        market: ['2026-11-30 16:00:00|US_close_已收盘'],
      },
    } } }
  }
  for (const input of [
    'AAPL',
    { code: 'NVDA', exchange: 'NASDAQ' },
    { code: 'IBM', exchange: 'NYSE' },
    { code: 'BRK.B', exchange: 'NYSE' },
    { code: 'SPY', exchange: 'AMEX' },
  ]) {
    const result = await StockApi.getQuotationMinute(input)
    const points = result.newMarketData.marketData
    assert.ok(points.length >= 2, `${result.basicinfos.code}: at least two points are required to draw the line`)
    assert.equal(points[0].date, '2026-11-30 09:30')
    assert.deepEqual(points.map(row => Number(row.p.split(',')[1])), [358.47, 358.1, 354])
    assert.equal(result.getPreClose(), 358.54)
    assert.equal(result.update.timezone, 'America/New_York')
    assert.equal(result.basicinfos.code, typeof input === 'string' ? input : input.code)
  }
})

test('missing quotes and provider errors do not produce fake zero prices', async () => {
  respond = () => new TextEncoder().encode('v_pv_none_match="1";').buffer
  assert.equal(await StockApi.getStock('999999'), undefined)
  respond = () => ({ code: -1, msg: 'unavailable', data: {} })
  await assert.rejects(StockApi.getQuotationMinute('999998'))
})

test('a valid quote with no intraday data cannot replace the last good chart when the backup also fails', async () => {
  respond = () => ({ code: 0, data: { sh600519: { data: { date: '', data: [] }, qt: { sh600519: quote('sh600519') } } } })
  await assert.rejects(StockApi.getQuotationMinute('600519'), /腾讯.*东方财富/)
  assert.equal(requests.length, 2)
})

test('concurrent quote requests are coalesced and failures can be retried', async () => {
  respond = () => { throw new Error('offline') }
  await assert.rejects(StockApi.getStock('600519'), /offline/)
  respond = () => quoteBuffer('sh600519')
  const [a, b] = await Promise.all([StockApi.getStock('600519'), StockApi.getStock('600519')])
  assert.equal(a?.price, '1465.50')
  assert.deepEqual(a, b)
  assert.equal(requests.length, 2)
  assert.ok(requests.every(r => r.timeout > 0 && r.timeout <= 10000))
})

function browserFixture(t: TestContext) {
  const globals = globalThis as unknown as Record<string, unknown>
  const window: Record<string, (data: unknown) => void> = {}
  const script = { src: '', async: false, onerror: () => {}, removed: false, remove() { this.removed = true } }
  globals.window = window
  globals.document = { createElement: () => script, head: { appendChild() {} } }
  t.after(() => { delete globals.window; delete globals.document })
  return { window, script, callback: () => new URL(script.src).searchParams.get('cb')! }
}

test('browser search uses JSONP and cleans up the callback and script', async t => {
  const { window, script, callback } = browserFixture(t)
  const search = StockApi.search('贵州茅台')
  assert.equal(new URL(script.src).searchParams.get('input'), '贵州茅台')
  window[callback()]({ QuotationCodeTable: { Status: 0, Data: [
    { Code: '600519', Name: '贵州茅台', MktNum: '1', SecurityTypeName: '沪A', Classify: 'AStock' },
  ] } })
  assert.equal((await search)[0].name, '贵州茅台')
  assert.ok(script.removed)
  assert.equal(Object.keys(window).length, 0)
  assert.equal(requests.length, 0, 'Browser search must not rely on cross-origin XHR')
})

test('JSONP timeout cleans up and a later search can retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { window, script, callback } = browserFixture(t)
  const failed = assert.rejects(StockApi.search('超时测试'), /超时/)
  t.mock.timers.tick(10_000)
  await failed
  assert.ok(script.removed)
  assert.equal(Object.keys(window).length, 0)
  const retry = StockApi.search('超时测试')
  window[callback()]({ QuotationCodeTable: { Status: 0, Data: [] } })
  assert.deepEqual(await retry, [])
})

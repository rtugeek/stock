import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { StockApi, type StockIdentifier } from '../src/api/stock-api'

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
    return { data: await respond(config), status: 200, statusText: 'OK', headers: {}, config }
  }) as AxiosAdapter
})
afterEach(() => {
  axios.defaults.adapter = originalAdapter
  Date.now = originalNow
})

function tencent(points = ['0930 358.47 100', '0931 358.10 300']) {
  const fields = Array<string>(90).fill('')
  Object.assign(fields, { 1: 'Apple', 2: 'AAPL.OQ', 3: '358.10', 4: '358.54', 5: '359.05',
    6: '300', 30: '2026-11-30 09:31:00', 31: '-0.44', 32: '-0.12', 33: '359.12', 34: '358.00', 37: '107467' })
  return { code: 0, data: { usAAPL: { data: { date: '20261130', data: points }, qt: { usAAPL: fields } } } }
}

function eastmoney(code = 'AAPL', market = 105, trends = [
  '2026-11-30 22:30,359.050,358.470,359.120,358.300,100,35847.000,358.4700',
  '2026-11-30 22:31,358.470,358.100,358.700,358.000,200,71620.000,358.2233',
]) {
  return { rc: 0, data: { code, market, name: 'Apple', type: 1, decimal: 3, preClose: 358.54, trends } }
}

const apple = { code: 'AAPL', exchange: 'NASDAQ', type: 'stock' as const }

for (const failure of ['timeout', 'business error', 'malformed', 'empty', 'one point', 'invalid points', 'invalid date', 'duplicate times', 'invalid quote']) {
  test(`Tencent ${failure} switches to independent Eastmoney intraday data`, async () => {
    respond = config => {
      if (config.url?.includes('eastmoney.com')) return eastmoney()
      if (failure === 'timeout') throw new Error('timeout of 10000ms exceeded')
      if (failure === 'business error') return { code: -1, data: {} }
      if (failure === 'malformed') return '<html>Unavailable</html>'
      if (failure === 'empty') return tencent([])
      if (failure === 'one point') return tencent(['0930 358.47 100'])
      if (failure === 'invalid points') return tencent(['0930 -- 100', '0931 Infinity 300'])
      if (failure === 'duplicate times') return tencent(['0930 358.47 100', '0930 358.10 300'])
      const result = tencent()
      if (failure === 'invalid date') result.data.usAAPL.data.date = 'invalid'
      else result.data.usAAPL.qt.usAAPL[3] = '--'
      return result
    }
    const result = await StockApi.getQuotationMinute(apple)
    assert.equal(result.provider, 'eastmoney')
    assert.equal(result.getCurrentPrice(), 358.1)
    assert.equal(result.getPreClose(), 358.54)
    assert.equal(result.cur.price, '358.100', 'Already-decimal prices must not be scaled again')
    assert.equal(result.getIncrease(), -0.44)
    assert.equal(result.getRatio(), -0.12)
    assert.equal(result.update.timezone, 'America/New_York')
    assert.deepEqual(result.newMarketData.marketData.map(p => p.date), ['2026-11-30 09:30', '2026-11-30 09:31'])
    assert.deepEqual(result.newMarketData.marketData.map(p => Number(p.p.split(',')[1])), [358.47, 358.1])
    assert.equal(requests.length, 2)
    assert.equal(requests[1].params.secid, '105.AAPL')
    assert.ok(requests.every(r => r.timeout > 0 && r.timeout <= 10_000))
  })
}

test('healthy Tencent data does not request the backup', async () => {
  respond = () => tencent()
  const result = await StockApi.getQuotationMinute(apple)
  assert.equal(result.provider, 'tencent')
  assert.equal(requests.length, 1)
})

test('backup routing preserves stock/index identity, US exchanges, suffixes and share classes', async () => {
  const cases: [StockIdentifier, string][] = [
    [{ code: '000001', exchange: 'SH', type: 'index' }, '1.000001'],
    [{ code: '000001', exchange: 'SZ', type: 'stock' }, '0.000001'],
    ['600519', '1.600519'], ['920009', '0.920009'], ['01810', '116.01810'],
    [{ code: 'IBM', exchange: 'NYSE' }, '106.IBM'], [{ code: 'SPY', exchange: 'AMEX' }, '107.SPY'],
    [{ code: 'BRK.B', exchange: 'NYSE' }, '106.BRK_B'], [{ code: 'BRK_B', exchange: 'NYSE' }, '106.BRK_B'],
    ['AAPL.OQ', '105.AAPL'], ['IBM.N', '106.IBM'],
    [{ code: 'HSI', exchange: 'HK', type: 'index' }, '100.HSI'],
    [{ code: 'HSTECH', exchange: 'HK', type: 'index' }, '124.HSTECH'],
    [{ code: 'DJIA', exchange: 'US', type: 'index' }, '100.DJIA'],
    [{ code: 'NDX', exchange: 'US', type: 'index' }, '100.NDX'],
    [{ code: 'DJIA', exchange: 'AMEX', type: 'stock' }, '107.DJIA'],
  ]
  respond = config => {
    if (!config.url?.includes('eastmoney.com')) throw new Error('Tencent unavailable')
    const [market, ...code] = config.params.secid.split('.')
    return eastmoney(code.join('.'), Number(market))
  }
  for (const [input, secid] of cases) {
    now += 60_000
    const result = await StockApi.getQuotationMinute(input)
    assert.equal(requests.at(-1)?.params.secid, secid)
    const expectedCode = (typeof input === 'string' ? input : input.code).replace(/\.(OQ|N)$/, '')
    assert.equal(result.basicinfos.code, expectedCode)
    if (typeof input !== 'string' && input.type) assert.equal(result.financeType, input.type)
  }
})

test('legacy US tickers resolve their actual exchange instead of defaulting to Nasdaq', async () => {
  respond = config => {
    if (config.url?.includes('searchapi.eastmoney.com')) return { QuotationCodeTable: { Status: 0, Data: [
      { Code: 'IBM', Name: 'IBM', MktNum: '106', QuoteID: '106.IBM', SecurityTypeName: '美股', Classify: 'UsStock' },
    ] } }
    if (config.url?.includes('push2his.eastmoney.com')) return eastmoney('IBM', 106)
    throw new Error('Tencent unavailable')
  }
  const result = await StockApi.getQuotationMinute('IBM')
  assert.equal(requests.at(-1)?.params.secid, '106.IBM')
  assert.equal(result.basicinfos.code, 'IBM')
  assert.equal(result.provider, 'eastmoney')
})

test('US backup dates respect daylight saving time', async () => {
  respond = config => {
    if (!config.url?.includes('eastmoney.com')) throw new Error('Tencent unavailable')
    return eastmoney('AAPL', 105, [
      '2026-07-01 21:30,359,358,360,357,100,35800,358',
      '2026-07-01 21:31,358,359,360,358,100,35900,358.5',
    ])
  }
  const result = await StockApi.getQuotationMinute(apple)
  assert.equal(result.newMarketData.marketData[0].date, '2026-07-01 09:30')
  assert.equal(result.update.time_diff, -4)
})

test('fallback requests are coalesced; expiry retries Tencent and recovers automatically', async () => {
  respond = config => {
    if (!config.url?.includes('eastmoney.com')) throw new Error('Tencent unavailable')
    return eastmoney()
  }
  const [a, b] = await Promise.all([StockApi.getQuotationMinute(apple), StockApi.getQuotationMinute(apple)])
  assert.equal(a.provider, 'eastmoney')
  assert.deepEqual(a, b)
  assert.equal(requests.length, 2)
  await StockApi.getQuotationMinute(apple)
  assert.equal(requests.length, 2)
  now += 16_000
  respond = () => tencent()
  assert.equal((await StockApi.getQuotationMinute(apple)).provider, 'tencent')
  assert.equal(requests.length, 3)
})

test('when both sources fail the call rejects, allowing callers to retain their last good chart', async () => {
  respond = () => { throw new Error('offline') }
  await assert.rejects(StockApi.getQuotationMinute(apple), /腾讯.*东方财富/)
  assert.equal(requests.length, 2)
  respond = () => tencent()
  assert.equal((await StockApi.getQuotationMinute(apple)).provider, 'tencent', 'Failures must not be cached')
})

for (const failure of ['business error', 'empty', 'invalid price', 'invalid previous close', 'wrong security', 'wrong exchange']) {
  test(`Eastmoney ${failure} is not returned as a successful fallback`, async () => {
    respond = config => {
      if (!config.url?.includes('eastmoney.com')) throw new Error('Tencent unavailable')
      if (failure === 'business error') return { rc: 1, data: null }
      if (failure === 'empty') return eastmoney('AAPL', 105, [])
      if (failure === 'invalid price') return eastmoney('AAPL', 105, ['2026-11-30 22:30,0,--,0,0,0,0,0'])
      if (failure === 'invalid previous close') {
        const result = eastmoney()
        result.data.preClose = NaN
        return result
      }
      return eastmoney(failure === 'wrong security' ? 'IBM' : 'AAPL', failure === 'wrong exchange' ? 106 : 105)
    }
    await assert.rejects(StockApi.getQuotationMinute(apple))
  })
}

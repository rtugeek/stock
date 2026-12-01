import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'

const originalAdapter = axios.defaults.adapter
const originalNow = Date.now
let now = originalNow()
let caseId = 0
let GoldApi: typeof import('../src/api/gold-api')['GoldApi']
let requests: InternalAxiosRequestConfig[]
let respond: (config: InternalAxiosRequestConfig) => unknown

function quote(symbol = 'AU9999', overrides: Record<number, string> = {}) {
  const fields = ['780.00', '0', '779.01', '780.00', '786.00', '768.20', '12:43:36', '784.93', '782.50', '282252', '709', '347', '2026-12-01', 'Gold']
  Object.assign(fields, overrides)
  return new TextEncoder().encode(`var hq_str_gds_${symbol}="${fields.join(',')}";`).buffer
}

function minutes(rows: unknown[] = [
  ['20:02', '782.500', '781.000', '602', '784.930', '2026-12-01'],
  ['00:10', '780.250', '781.100', '38'],
  ['12:43', '779.000', '773.804', '14'],
]) {
  return `/*<script>location.href='//sina.com';</script>*/\nvar goldMinute=(${JSON.stringify(rows)});`
}

beforeEach(async () => {
  GoldApi = (await import(`../src/api/gold-api.ts?test=${caseId++}`)).GoldApi
  now += 120_000
  Date.now = () => now
  requests = []
  respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : minutes()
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

test('Sina replaces the disconnected Eastmoney source with decimal gold prices and real intraday points', async () => {
  const fallback = respond
  respond = config => {
    if (config.url?.includes('eastmoney.com')) throw new Error('socket hang up')
    return fallback(config)
  }
  const result = await GoldApi.quotations()
  assert.equal(result.heyue, 'Au99.99')
  assert.equal(result.latestPrice, 780)
  assert.equal(result.yesterdayClose, 784.93)
  assert.equal(result.min, 768.2)
  assert.equal(result.max, 786)
  assert.equal(result.delaystr, '2026-12-01 12:43:36')
  assert.deepEqual(result.times, ['20:02', '00:10', '12:43'])
  assert.deepEqual(result.data, ['782.50', '780.25', '779.00'])
  assert.equal(result.chartDate, '2026-12-01')
  assert.equal(result.chartStale, false)
  assert.ok(requests.every(request => !request.url?.includes('eastmoney.com')))
})

test('each supported contract routes to its own Sina symbol without changing units', async () => {
  respond = config => config.url?.includes('hq.sinajs.cn')
    ? quote(config.params.list.replace('gds_', '')) : minutes()
  for (const [instrument, symbol] of Object.entries({
    'Au99.99': 'AU9999', 'Au99.95': 'AU9995', Au100g: 'AU100G', 'Au(T+D)': 'AUTD', 'mAu(T+D)': 'MAUTD',
  })) {
    assert.equal((await GoldApi.quotations(instrument)).heyue, instrument)
    assert.equal(requests.at(-2)?.params.list, `gds_${symbol}`)
    assert.equal(requests.at(-1)?.params.symbol, symbol)
  }
})

test('bad minute rows cannot turn missing prices into zero or destroy overnight order', async () => {
  respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : minutes([
    ['20:02', '782.50', '781', '1', '784.93', '2026-12-01'],
    ['20:03', '--'], ['20:04', ''], ['20:05', null], ['20:06', '0'], ['20:07', '-1'],
    ['25:00', '780'], ['bad', '780'], ['00:10', '780.25'], ['12:43', '779'],
  ])
  const result = await GoldApi.quotations()
  assert.deepEqual(result.times, ['20:02', '00:10', '12:43'])
  assert.deepEqual(result.data, ['782.50', '780.25', '779.00'])
})

test('a first-load chart failure still returns the available gold quote', async () => {
  respond = config => {
    if (config.url?.includes('hq.sinajs.cn')) return quote()
    throw new Error('chart timeout')
  }
  const result = await GoldApi.quotations()
  assert.equal(result.latestPrice, 780)
  assert.deepEqual(result.data, [])
  assert.equal(result.chartStale, true)
  now += 61_000
  respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : minutes()
  const recovered = await GoldApi.quotations()
  assert.equal(recovered.chartStale, false)
  assert.deepEqual(recovered.data, ['782.50', '780.25', '779.00'])
})

test('a failed chart refresh retains the last real series and marks it as stale', async () => {
  const first = await GoldApi.quotations()
  now += 61_000
  respond = config => {
    if (config.url?.includes('hq.sinajs.cn')) return quote('AU9999', { 0: '781.50' })
    throw new Error('chart timeout')
  }
  const result = await GoldApi.quotations()
  assert.equal(result.latestPrice, 781.5)
  assert.deepEqual(result.data, first.data)
  assert.equal(result.chartDate, first.chartDate)
  assert.equal(result.chartStale, true)
})

test('concurrent callers share requests; quotes refresh independently from the minute series', async () => {
  const [first, second] = await Promise.all([GoldApi.quotations(), GoldApi.quotations()])
  assert.equal(first, second)
  assert.equal(requests.length, 2)
  await GoldApi.quotations()
  assert.equal(requests.length, 2)
  now += 6_000
  await GoldApi.quotations()
  assert.equal(requests.length, 3)
  now += 60_000
  await GoldApi.quotations()
  assert.equal(requests.length, 5)
})

for (const [name, value] of Object.entries({ empty: '', zero: '0', invalid: '--', negative: '-1', infinite: 'Infinity' })) {
  test(`an ${name} quote rejects instead of replacing the last good price and can recover`, async () => {
    respond = () => quote('AU9999', { 0: value })
    await assert.rejects(GoldApi.quotations())
    respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : minutes()
    assert.equal((await GoldApi.quotations()).latestPrice, 780)
  })
}

test('wrong-symbol quotes and unsupported contracts are not silently substituted', async () => {
  respond = () => quote('AUTD')
  await assert.rejects(GoldApi.quotations('Au99.99'))
  requests.length = 0
  await assert.rejects(GoldApi.quotations('XAUUSD'))
  assert.equal(requests.length, 0)
})

test('unexpected JSONP code is never executed or accepted as a chart', async () => {
  respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : 'var goldMinute=(globalThis.goldInjected=true, []);'
  const result = await GoldApi.quotations()
  assert.equal((globalThis as Record<string, unknown>).goldInjected, undefined)
  assert.equal(result.chartStale, true)
  assert.deepEqual(result.data, [])
})

test('desktop requests use the host Referer override instead of a forbidden browser header', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  await GoldApi.quotations()
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.headers.get('x-custom-referer'), 'https://finance.sina.com.cn/')
    assert.equal(request.headers.has('Referer'), false)
  }
})

test('sparse trading retains one real point and merges duplicate minute updates', async () => {
  respond = config => config.url?.includes('hq.sinajs.cn') ? quote() : minutes([
    ['20:02', '782.50', '781', '1', '784.93', '2026-12-01'],
    ['20:02', '783.50', '781', '2'],
  ])
  const result = await GoldApi.quotations()
  assert.deepEqual(result.times, ['20:02'])
  assert.deepEqual(result.data, ['783.50'])
})

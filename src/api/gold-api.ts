import axios from 'axios'

const SINA_QUOTE_URL = 'https://hq.sinajs.cn/'
const SINA_MINUTE_URL = 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20goldMinute=/SpotService.getMinLine'
const SINA_REFERER = 'https://finance.sina.com.cn/'
const CACHE_TTL = 5000
const CHART_CACHE_TTL = 60_000

const INSTRUMENT_CODES: Record<string, string> = {
  'Au99.99': 'AU9999',
  'Au99.95': 'AU9995',
  Au100g: 'AU100G',
  'Au(T+D)': 'AUTD',
  'mAu(T+D)': 'MAUTD',
}

interface GoldSeries {
  times: string[]
  data: string[]
  chartDate: string
}

interface CachedSeries {
  series?: GoldSeries
  stale: boolean
  expires: number
}

const quotationCache = new Map<string, { data: GoldApiResponse; expires: number }>()
const pendingRequests = new Map<string, Promise<GoldApiResponse>>()
const seriesCache = new Map<string, CachedSeries>()

function requestHeaders(): Record<string, string> {
  // Widget's host translates this header into Referer; browsers cannot set Referer directly.
  return typeof window === 'undefined'
    ? { Referer: SINA_REFERER }
    : { 'x-custom-referer': SINA_REFERER }
}

function positivePrice(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined
  const price = Number(value)
  return Number.isFinite(price) && price > 0 ? price : undefined
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function responseText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return new TextDecoder('gb18030').decode(value)
  }
  throw new Error('Invalid Sina gold response')
}

function parseQuote(payload: unknown, symbol: string) {
  const match = new RegExp(`^\\s*var\\s+hq_str_gds_${symbol}\\s*=\\s*"([^"]*)";\\s*$`).exec(responseText(payload))
  const fields = match?.[1].split(',') ?? []
  const latestPrice = positivePrice(fields[0])
  const max = positivePrice(fields[4])
  const min = positivePrice(fields[5])
  const yesterdayClose = positivePrice(fields[7])
  if (!latestPrice || !max || !min || !yesterdayClose || min > max
    || !validDate(fields[12]) || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(fields[6] ?? '')) {
    throw new Error(`Sina gold quote is unavailable: ${symbol}`)
  }
  // gds spot prices are already RMB per gram; they must not be divided by 100.
  return { latestPrice, min, max, yesterdayClose, delaystr: `${fields[12]} ${fields[6]}` }
}

function parseSeries(payload: unknown): GoldSeries {
  // Parse only JSON inside the known assignment. Never execute provider JavaScript.
  const match = /\bvar\s+goldMinute\s*=\s*\(([\s\S]*)\);?\s*$/.exec(responseText(payload))
  if (!match) throw new Error('Invalid Sina gold minute response')
  const rows: unknown = JSON.parse(match[1])
  if (!Array.isArray(rows)) throw new Error('Gold intraday data is unavailable')
  const chartDate: unknown = rows.find(row => Array.isArray(row) && validDate(row[5]))?.[5]
  if (!validDate(chartDate)) throw new Error('Gold intraday trading date is unavailable')

  const points = new Map<string, string>()
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string'
      || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row[0])) continue
    const price = positivePrice(row[1])
    if (price !== undefined) points.set(row[0], price.toFixed(2))
  }
  if (!points.size) throw new Error('Gold intraday prices are unavailable')
  // Keep the feed's session order: evening, midnight, then daytime.
  return { times: [...points.keys()], data: [...points.values()], chartDate }
}

async function getSeries(instrumentId: string, symbol: string): Promise<CachedSeries> {
  const cached = seriesCache.get(instrumentId)
  if (cached && cached.expires > Date.now()) return cached
  let result: CachedSeries
  try {
    const response = await axios.get(SINA_MINUTE_URL, {
      headers: requestHeaders(),
      params: { symbol },
      responseType: 'text',
      timeout: 5000,
    })
    result = { series: parseSeries(response.data), stale: false, expires: Date.now() + CHART_CACHE_TTL }
  } catch (error) {
    console.warn('Gold intraday data is unavailable:', error instanceof Error ? error.message : String(error))
    // Failed chart requests neither erase the last real series nor block a valid quote.
    result = { series: cached?.series, stale: true, expires: Date.now() + CHART_CACHE_TTL }
  }
  seriesCache.set(instrumentId, result)
  return result
}

export class GoldApi {
  static async quotations(instrumentId = 'Au99.99'): Promise<GoldApiResponse> {
    const symbol = Object.prototype.hasOwnProperty.call(INSTRUMENT_CODES, instrumentId) ? INSTRUMENT_CODES[instrumentId] : undefined
    if (!symbol) throw new Error(`Unsupported gold instrument: ${instrumentId}`)
    const cached = quotationCache.get(instrumentId)
    if (cached && cached.expires > Date.now()) return cached.data
    const pending = pendingRequests.get(instrumentId)
    if (pending) return pending

    const request = this.fetchQuotations(instrumentId, symbol)
      .then(data => {
        quotationCache.set(instrumentId, { data, expires: Date.now() + CACHE_TTL })
        return data
      })
      .finally(() => pendingRequests.delete(instrumentId))
    pendingRequests.set(instrumentId, request)
    return request
  }

  private static async fetchQuotations(instrumentId: string, symbol: string): Promise<GoldApiResponse> {
    const response = await axios.get(SINA_QUOTE_URL, {
      headers: requestHeaders(),
      params: { list: `gds_${symbol}` },
      responseType: 'arraybuffer',
      timeout: 8000,
    })
    const quote = parseQuote(response.data, symbol)
    const { series, stale } = await getSeries(instrumentId, symbol)
    return {
      ...quote,
      times: series?.times ?? [],
      data: series?.data ?? [],
      heyue: instrumentId,
      chartDate: series?.chartDate,
      chartStale: stale,
    }
  }
}

export interface GoldApiResponse {
  times: string[]
  data: string[]
  min: number
  max: number
  heyue: string
  delaystr: string
  latestPrice: number
  yesterdayClose: number
  chartDate?: string
  chartStale?: boolean
}

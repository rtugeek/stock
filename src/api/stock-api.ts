import axios from 'axios'
import type { Stock, StockType } from '@/model/Stock'
import { Quotation } from '@/model/Quotation'

export type StockIdentifier = string | { code: string; exchange?: string; type?: StockType }

const TIMEOUT = 10_000
const CACHE_TTL = 15_000
const cache = new Map<string, { expires: number; value: unknown }>()
const pending = new Map<string, Promise<unknown>>()

// These are index identifiers, not US stock tickers (DJIA is also an unrelated ETF).
const GLOBAL_INDICES: Record<string, { exchange: string; symbol: string; market: number }> = {
  HSI: { exchange: 'HK', symbol: 'hkHSI', market: 100 },
  HSCEI: { exchange: 'HK', symbol: 'hkHSCEI', market: 100 },
  HSTECH: { exchange: 'HK', symbol: 'hkHSTECH', market: 124 },
  DJIA: { exchange: 'US', symbol: 'us.DJI', market: 100 },
  NDX: { exchange: 'US', symbol: 'us.IXIC', market: 100 },
  NDX100: { exchange: 'US', symbol: 'us.NDX', market: 100 },
  SPX: { exchange: 'US', symbol: 'us.INX', market: 100 },
}

async function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value as T
  const inflight = pending.get(key)
  if (inflight) return inflight as Promise<T>
  const request = fetcher().then(value => {
    if (cache.size >= 200) cache.delete(cache.keys().next().value!)
    cache.set(key, { value, expires: Date.now() + CACHE_TTL })
    return value
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

function security(input: StockIdentifier) {
  const meta = typeof input === 'string' ? { code: input } : input
  let code = meta.code.trim()
  let exchange = meta.exchange?.toUpperCase()
  const prefixed = /^(sh|sz|bj|hk)(\d+)$/i.exec(code)
  if (prefixed) {
    exchange = prefixed[1].toUpperCase()
    code = prefixed[2]
  }
  code = code.toUpperCase()
  const suffix = /\.(OQ|N|AM)$/.exec(code)?.[1]
  if (suffix && (!exchange || exchange === 'US')) {
    exchange = suffix === 'OQ' ? 'NASDAQ' : suffix === 'N' ? 'NYSE' : 'AMEX'
  }
  code = code.replace(/\.(OQ|N|AM)$/, '')
  if (!/^[A-Z0-9._^-]+$/.test(code) || meta.type === 'block') throw new Error('不支持的证券代码')
  const globalIndex = meta.type === 'index' ? GLOBAL_INDICES[code] : undefined
  if (globalIndex) exchange = globalIndex.exchange
  if (!exchange) {
    if (/^\d{5}$/.test(code)) exchange = 'HK'
    else if (/^\d{6}$/.test(code)) {
      if (meta.type === 'index') exchange = code.startsWith('000') ? 'SH' : 'SZ'
      else if (/^(4|8|92)/.test(code)) exchange = 'BJ'
      else exchange = /^[569]/.test(code) ? 'SH' : 'SZ'
    } else exchange = 'US'
  }
  const prefix = ['SH', 'SZ', 'BJ', 'HK'].includes(exchange) ? exchange.toLowerCase() : 'us'
  return { code, exchange, type: meta.type, prefix, globalIndex,
    symbol: globalIndex?.symbol ?? `${prefix}${prefix === 'us' ? code.replace(/_/g, '.') : code}` }
}

type Security = ReturnType<typeof security>

function emptyStock(code: string, name: string, exchange: string, type: StockType): Stock {
  return {
    code, name, exchange, type,
    market: ['SH', 'SZ', 'BJ'].includes(exchange) ? 'cn' : exchange === 'HK' ? 'hk' : 'us',
    price: '--', increase: '--', ratio: '--', amount: '--', volume: '--',
    amplitudeRatio: '--', turnoverRatio: '--', holdingAmount: '--', capitalization: '--',
    peRate: '--', pbRate: '--', CNYPrice: '--', status: '0', stockStatus: '6', stockStatusInfo: 'STOPT',
    follow_status: '0', src_loc: '', subType: '', sf_url: '', pv: '0',
  }
}

function numeric(value?: string): number | undefined {
  if (!value?.trim()) return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function quoteToStock(fields: string[], ref: ReturnType<typeof security>): Stock | undefined {
  if (fields.length < 35 || !fields[1] || (numeric(fields[3]) ?? 0) <= 0) return undefined
  const nativeType = ref.prefix === 'us' ? fields[56] : fields[62]
  const type = ref.type ?? (nativeType === 'ZS' ? 'index' : /ETF|LOF|FUND/.test(nativeType ?? '') ? 'fund' : 'stock')
  const stock = emptyStock(ref.code, fields[1], ref.exchange, type)
  const mainland = ['sh', 'sz', 'bj'].includes(ref.prefix)
  return {
    ...stock,
    price: fields[3], increase: fields[31] || '--', ratio: numeric(fields[32]) === undefined ? '--' : `${fields[32]}%`,
    // Tencent reports mainland turnover in ten-thousand yuan, HK/US turnover in currency units.
    amount: String((numeric(fields[37]) ?? 0) * (mainland ? 10_000 : 1)),
    volume: fields[6] || '--', amplitudeRatio: fields[43] || '--', turnoverRatio: fields[38] || '--',
    capitalization: fields[45] || '--', peRate: fields[39] || '--',
    pbRate: mainland ? fields[46] || '--' : ref.prefix === 'hk' ? fields[58] || '--' : '--',
    CNYPrice: mainland ? fields[3] : '--', status: String(Math.sign(numeric(fields[31]) ?? 0)),
  }
}

interface Suggestion {
  Code: string
  Name: string
  MktNum: string
  SecurityTypeName: string
  Classify: string
}

interface SearchResponse {
  QuotationCodeTable?: { Status: number; Data: Suggestion[] | null }
}

let callbackId = 0

// The suggestion endpoint supports JSONP but does not supply CORS headers.
// Use its callback protocol in both installed widgets and ordinary browser previews.
function searchRequest(query: string): Promise<SearchResponse> {
  const url = new URL('https://searchapi.eastmoney.com/api/suggest/get')
  url.search = new URLSearchParams({ input: query, type: '14', token: 'D43BF722C8E33BDC906FB84D85E326E8', count: '20' }).toString()
  if (typeof document === 'undefined') {
    return axios.get<SearchResponse>(url.toString(), { timeout: TIMEOUT }).then(r => r.data)
  }
  return new Promise((resolve, reject) => {
    const name = `__stockSearch_${Date.now()}_${++callbackId}`
    const globals = window as unknown as Record<string, unknown>
    const script = document.createElement('script')
    const cleanup = () => {
      clearTimeout(timer)
      script.remove()
      delete globals[name]
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('股票搜索超时'))
    }, TIMEOUT)
    globals[name] = (data: SearchResponse) => { cleanup(); resolve(data) }
    script.onerror = () => { cleanup(); reject(new Error('股票搜索暂不可用')) }
    url.searchParams.set('cb', name)
    script.src = url.toString()
    script.async = true
    document.head.appendChild(script)
  })
}

interface MinuteResponse {
  code: number
  data?: Record<string, {
    data?: { date: string; data?: string[] }
    qt?: Record<string, string[]>
  }>
}

interface EastMoneyTrendsResponse {
  rc: number
  data: {
    code: string
    market: number
    name: string
    decimal: number
    preClose: number
    trends: string[]
  } | null
}

class QuotationSourcesUnavailableError extends Error {
  constructor(readonly tencentError: unknown, readonly eastmoneyError: unknown) {
    super('腾讯和东方财富分时行情均暂不可用')
  }
}

function requireDrawable(quotation: Quotation): Quotation {
  const valid = quotation.newMarketData.marketData.filter(row =>
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row.date)
    && Number.isFinite(Date.parse(`${row.date.replace(' ', 'T')}:00Z`))
    && (numeric(row.p.split(',')[1]) ?? 0) > 0,
  )
  if (new Set(valid.map(row => row.date)).size < 2) {
    throw new Error('分时行情有效数据点不足')
  }
  quotation.newMarketData.marketData = valid
  return quotation
}

const newYorkTimeFormatter = new Intl.DateTimeFormat('en', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

// Eastmoney's US timestamps are in Beijing time, including across midnight.
function eastMoneyTime(raw: string, us: boolean): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(raw)) return undefined
  const date = new Date(`${raw.replace(' ', 'T')}:00+08:00`)
  if (!Number.isFinite(date.getTime())) return undefined
  if (!us) return raw
  const parts = newYorkTimeFormatter.formatToParts(date)
  const part = (type: string) => parts.find(p => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`
}

function quoteTime(raw: string, us: boolean) {
  const text = /^\d{14}$/.test(raw)
    ? raw.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3 $4:$5:$6')
    : raw.replace(/\//g, '-')
  const zone = us ? 'America/New_York' : 'Asia/Shanghai'
  const date = new Date(`${text.replace(' ', 'T')}Z`)
  if (!Number.isFinite(date.getTime())) return { text: raw || '--', time: 0, zone, offset: 0 }
  const offsetText = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts(date).find(p => p.type === 'timeZoneName')?.value ?? 'GMT+8'
  const offset = Number(offsetText.replace('GMT', ''))
  return { text, time: Math.floor(date.getTime() / 1000) - offset * 3600, zone, offset }
}

export class StockApi {
  static async search(query: string): Promise<Stock[]> {
    const term = query.trim()
    if (!term) return []
    const response = await cached(`search:${term}`, () => searchRequest(term))
    const table = response.QuotationCodeTable
    if (!table || table.Status !== 0) throw new Error('股票搜索暂不可用')
    return (table.Data ?? []).flatMap(item => {
        const market = String(item.MktNum)
        const index = GLOBAL_INDICES[item.Code.toUpperCase()]
        if (index && market === String(index.market) && item.SecurityTypeName.includes('指数')) {
          return [emptyStock(item.Code, item.Name, index.exchange, 'index')]
        }
        if (!['0', '1', '105', '106', '107', '116'].includes(market)) return []
        const exchange = market === '1' ? 'SH' : market === '0' ? (item.SecurityTypeName.includes('京') ? 'BJ' : 'SZ')
          : market === '116' ? 'HK' : market === '106' ? 'NYSE' : market === '107' ? 'AMEX' : 'NASDAQ'
        const type = item.Classify === 'Index' || item.SecurityTypeName.includes('指数') ? 'index'
          : /基金|ETF|LOF/.test(item.SecurityTypeName) || item.Classify === 'Fund' ? 'fund' : 'stock'
        return [emptyStock(item.Code, item.Name, exchange, type)]
      })
  }

  static async getStock(input: StockIdentifier): Promise<Stock | undefined> {
    const ref = security(input)
    const raw = await cached(`quote:${ref.symbol}`, async () => {
      const response = await axios.get<ArrayBuffer>('https://qt.gtimg.cn/', {
        params: { q: ref.symbol }, responseType: 'arraybuffer', timeout: TIMEOUT,
      })
      return new TextDecoder('gbk').decode(response.data)
    })
    const rows = [...raw.matchAll(/v_([^=]+)="([^"]*)"/g)]
    const row = rows.find(match => match[1].toLowerCase() === ref.symbol.toLowerCase())
    return row ? quoteToStock(row[2].split('~'), ref) : undefined
  }

  static getIndex(code: string): Promise<Stock | undefined> {
    return this.getStock({ code, type: 'index' })
  }

  static async getQuotationMinute(input: StockIdentifier): Promise<Quotation> {
    const ref = security(input)
    // Cache and coalesce the whole failover operation, only after validating its chart data.
    return cached(`minute:${ref.symbol}:${ref.exchange}:${ref.type ?? ''}`, async () => {
      try {
        return requireDrawable(await this.getTencentQuotationMinute(ref))
      } catch (tencentError) {
        try {
          return requireDrawable(await this.getEastMoneyQuotationMinute(ref))
        } catch (eastmoneyError) {
          // Callers retain their last successful chart. Never cache an empty fallback.
          throw new QuotationSourcesUnavailableError(tencentError, eastmoneyError)
        }
      }
    })
  }

  private static async getTencentQuotationMinute(ref: Security): Promise<Quotation> {
    // The generic endpoint returns only a snapshot for US stocks, not a drawable session.
    const endpoint = ref.prefix === 'us' ? 'usMinute' : 'minute'
    const result = await axios.get<MinuteResponse>(`https://web.ifzq.gtimg.cn/appstock/app/${endpoint}/query`, {
      params: { code: ref.symbol }, timeout: TIMEOUT,
    })
    const data = result.data?.data?.[ref.symbol]
    if (result.data?.code !== 0 || !Array.isArray(data?.qt?.[ref.symbol])) {
      throw new Error('分时行情暂不可用')
    }
    const fields = data.qt![ref.symbol]
    const stock = quoteToStock(fields, ref)
    if (!stock) throw new Error('股票报价暂不可用')
    const time = quoteTime(fields[30], ref.prefix === 'us')
    const marketCode = ref.prefix === 'bj' ? 'SH' : ref.prefix.toUpperCase()
    const marketStatus = data.qt?.market?.[0]?.split('|').find(part => part.startsWith(`${marketCode}_`))?.split('_')
    const tradeStatusCN = marketStatus?.[2] ?? '状态未知'
    const tradeStatus = marketStatus?.[1] === 'open' ? 'TRADE' : tradeStatusCN === '已收盘' ? 'ENDTR' : 'STOPT'
    const stockStatus = tradeStatus === 'TRADE' ? '2' : '6'
    const date = data.data?.date?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || time.text.slice(0, 10)
    const volumeUnit = ['sh', 'sz', 'bj'].includes(ref.prefix) ? 100 : 1
    const marketData = (data.data?.data ?? []).flatMap(row => {
      const [hhmm, price, volume, amount] = row.trim().split(/\s+/)
      if (!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(hhmm) || (numeric(price) ?? 0) <= 0) return []
      const timestamp = `${date} ${hhmm.slice(0, 2)}:${hhmm.slice(2)}`
      const shares = (numeric(volume) ?? 0) * volumeUnit
      const average = shares > 0 && numeric(amount) !== undefined ? String(Number(amount) / shares) : ''
      return [{ date: timestamp, p: [timestamp, price, average, volume ?? '', amount ?? ''].join(',') }]
    })
    return new Quotation({
      provider: 'tencent',
      cur: { price: stock.price, ratio: stock.ratio, increase: stock.increase, volume: stock.volume,
        amount: stock.amount, avgPrice: '', time: time.time, timeKey: time.text, show: 1, unit: '' },
      basicinfos: { code: stock.code, stockCode: stock.code, name: stock.name, exchange: stock.exchange,
        stock_market_code: ref.prefix, stockStatus, tradeStatus, tradeStatusCN },
      update: { text: time.text, time: String(time.time), realUpdateTime: time.text, timezone: time.zone,
        shortZone: ref.prefix === 'us' ? 'ET' : 'CST', time_diff: time.offset, stockStatus, tradeStatus, tradeStatusCN },
      pankouinfos: { indicatorTitle: '盘口', indicatorUrl: '', list: [
        { ename: 'preClose', name: '昨收', value: fields[4], originValue: fields[4] },
        { ename: 'open', name: '今开', value: fields[5], originValue: fields[5] },
        { ename: 'high', name: '最高', value: fields[33], originValue: fields[33] },
        { ename: 'low', name: '最低', value: fields[34], originValue: fields[34] },
        { ename: 'volume', name: '成交量', value: stock.volume, originValue: stock.volume },
        { ename: 'amount', name: '成交额', value: stock.amount, originValue: stock.amount },
      ] },
      newMarketData: { headers: ['时间', '价格', '均价', '成交量', '成交额'], keys: ['date', 'p'], marketData },
      foreign_key: ref.symbol, releaseDate: '', useWS: '0', financeType: stock.type,
    })
  }

  private static async getEastMoneyQuotationMinute(ref: Security): Promise<Quotation> {
    const markets: Record<string, number> = { SH: 1, SZ: 0, BJ: 0, HK: 116, NASDAQ: 105, NSD: 105, NYSE: 106, AMEX: 107 }
    const code = ref.prefix === 'us' ? ref.code.replace(/\./g, '_') : ref.code
    let market = ref.globalIndex?.market ?? markets[ref.exchange]
    if (market === undefined && ref.prefix === 'us') {
      // Old saved selections may only have "US". Resolve the exact ticker, never guess Nasdaq.
      const matches = await this.search(code)
      const match = matches.find(stock => stock.market === 'us' && stock.code.toUpperCase().replace(/\./g, '_') === code)
      if (match) market = markets[match.exchange]
    }
    if (market === undefined) throw new Error(`无法确定 ${ref.code} 的交易所`)
    const secid = `${market}.${code}`
    const response = await axios.get<EastMoneyTrendsResponse>('https://push2his.eastmoney.com/api/qt/stock/trends2/get', {
      params: {
        secid, fields1: 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13',
        fields2: 'f51,f52,f53,f54,f55,f56,f57,f58', ndays: 1, iscr: 0,
      },
      timeout: TIMEOUT,
    })
    const data = response.data?.data
    if (response.data?.rc !== 0 || !data || data.code !== code || Number(data.market) !== market || !Array.isArray(data.trends)) {
      throw new Error('东方财富分时行情暂不可用')
    }
    const points = data.trends.flatMap(row => {
      if (typeof row !== 'string') return []
      const fields = row.split(',')
      const date = eastMoneyTime(fields[0], ref.prefix === 'us')
      const price = numeric(fields[2])
      if (!date || price === undefined || price <= 0) return []
      return [{ date, fields, price }]
    })
    const ordered = [...new Map(points.map(point => [point.date, point])).values()]
      .sort((a, b) => a.date.localeCompare(b.date))
    if (ordered.length < 2) throw new Error('东方财富分时行情有效数据点不足')
    const latest = ordered[ordered.length - 1]
    const decimal = Number.isInteger(data.decimal) && data.decimal >= 0 && data.decimal <= 6 ? data.decimal : 2
    const preClose = numeric(String(data.preClose))
    if (preClose === undefined || preClose <= 0) throw new Error('东方财富昨收数据无效')
    const increase = latest.price - preClose
    const stock = emptyStock(ref.code, typeof data.name === 'string' && data.name ? data.name : ref.code, ref.exchange, ref.type ?? 'stock')
    stock.price = latest.price.toFixed(decimal)
    stock.increase = increase.toFixed(decimal)
    stock.ratio = `${(increase / preClose * 100).toFixed(2)}%`
    let volume = 0
    let amount = 0
    const marketData = ordered.map(point => {
      volume += numeric(point.fields[5]) ?? 0
      amount += numeric(point.fields[6]) ?? 0
      return { date: point.date, p: [point.date, point.fields[2], point.fields[7] ?? '', volume, amount].join(',') }
    })
    stock.volume = String(volume)
    stock.amount = String(amount)
    const time = quoteTime(`${latest.date}:00`, ref.prefix === 'us')
    // This endpoint has no verified per-security trading-status mapping. Do not invent one.
    const tradeStatus = 'STOPT'
    const tradeStatusCN = '状态未知'
    return new Quotation({
      provider: 'eastmoney',
      cur: { price: stock.price, ratio: stock.ratio, increase: stock.increase, volume: stock.volume,
        amount: stock.amount, avgPrice: latest.fields[7] ?? '', time: time.time, timeKey: time.text, show: 1, unit: '' },
      basicinfos: { code: ref.code, stockCode: ref.code, name: stock.name, exchange: ref.exchange,
        stock_market_code: String(market), stockStatus: '6', tradeStatus, tradeStatusCN },
      update: { text: time.text, time: String(time.time), realUpdateTime: time.text, timezone: time.zone,
        shortZone: ref.prefix === 'us' ? 'ET' : 'CST', time_diff: time.offset, stockStatus: '6', tradeStatus, tradeStatusCN },
      pankouinfos: { indicatorTitle: '盘口', indicatorUrl: '', list: [
        { ename: 'preClose', name: '昨收', value: String(preClose), originValue: String(data.preClose) },
        { ename: 'volume', name: '成交量', value: stock.volume, originValue: stock.volume },
        { ename: 'amount', name: '成交额', value: stock.amount, originValue: stock.amount },
      ] },
      newMarketData: { headers: ['时间', '价格', '均价', '成交量', '成交额'], keys: ['date', 'p'], marketData },
      foreign_key: ref.symbol, releaseDate: '', useWS: '0', financeType: stock.type,
    })
  }
}

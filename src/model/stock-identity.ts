import type { Stock } from './Stock'

export type StockIdentity = Pick<Stock, 'code' | 'exchange' | 'type'>
export type StockHoldings = Pick<Stock, 'holdingPrice' | 'holdingShares'>

/** A code alone is not unique: SH/index/000001 and SZ/stock/000001 both exist. */
export function getStockKey(stock: StockIdentity): string {
  const code = stock.code.trim().toUpperCase()
  const type = stock.type || 'stock'
  let exchange = stock.exchange?.toUpperCase()
  if (exchange === 'NSD') exchange = 'NASDAQ'
  if (!exchange) {
    exchange = /^\d{5}$/.test(code) ? 'HK'
      : /^\d{6}$/.test(code)
        ? type === 'index' ? (code.startsWith('000') ? 'SH' : 'SZ')
          : /^(4|8|92)/.test(code) ? 'BJ' : /^[569]/.test(code) ? 'SH' : 'SZ'
        : 'US'
  }
  return `${exchange}:${type}:${code}`
}

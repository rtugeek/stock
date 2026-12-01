import { useEffect, useMemo, useState } from 'react'
import type { Coin, OkxWebSocketEventData } from '@/api/coin-api'
import { coinTickerStream, type CoinConnectionState } from '@/api/coin-ticker-stream'
import { useStockColorStore } from '@/store/use-stock-color-store'

export interface CoinTicker extends OkxWebSocketEventData {
  rate24h: number
  rateText: string
  isUp: boolean
  color: string
}

export function useCoinTickers(coins: Coin[]) {
  const [quotes, setQuotes] = useState<Record<string, OkxWebSocketEventData>>({})
  const [connectionState, setConnectionState] = useState<CoinConnectionState>('connecting')
  const stockColor = useStockColorStore(state => state.stockColor)
  const getColorByValue = useStockColorStore(state => state.getColorByValue)
  const currencyKey = [...new Set(coins.flatMap(coin => coin.ccy ? [coin.ccy] : []))].sort().join(',')
  const coinCcyList = useMemo(() => currencyKey ? currencyKey.split(',') : [], [currencyKey])

  useEffect(() => {
    setQuotes({})
    return coinTickerStream.subscribe(
      coinCcyList,
      quote => setQuotes(previous => ({ ...previous, [quote.ccy]: quote })),
      setConnectionState,
    )
  }, [coinCcyList])

  const tickers = useMemo(() => {
    const result: Record<string, CoinTicker> = {}
    for (const ccy of coinCcyList) {
      const quote = quotes[ccy]
      if (!quote) continue
      const rate24h = (Number(quote.last) - Number(quote.open24h)) / Number(quote.open24h) * 100
      const isUp = rate24h >= 0
      result[ccy] = {
        ...quote, rate24h, isUp,
        rateText: `${isUp ? '+' : ''}${rate24h.toFixed(2)}%`,
        color: getColorByValue(isUp).color,
      }
    }
    return result
  }, [quotes, coinCcyList, stockColor, getColorByValue])

  return { tickers, loading: Object.keys(tickers).length === 0, coinCcyList, connectionState }
}

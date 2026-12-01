import { useCallback, useEffect, useState } from 'react'
import type { StockType } from '@/model/Stock'
import type { Quotation } from '@/model/Quotation'
import { StockApi } from '@/api/stock-api'
import { useInterval } from './use-interval'

const inflight = new Map<string, Promise<Quotation>>()

function inflightKey(code: string, type: StockType) {
  return `${code}::${type}`
}

export function useStockQuotation(
  code: string,
  type: StockType = 'stock',
  refreshInterval: number = 60000,
) {
  const [quotation, setQuotation] = useState<Quotation>()
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    const key = inflightKey(code, type)
    const existing = inflight.get(key)
    if (existing) {
      setLoading(true)
      try {
        const result = await existing
        setQuotation(result)
        return result
      } catch (error) {
        console.warn('Stock intraday data is unavailable', error)
      } finally {
        setLoading(false)
      }
    }

    setLoading(true)
    const promise = StockApi.getQuotationMinute({ code, type })
    inflight.set(key, promise)

    try {
      const result = await promise
      setQuotation(result)
      return result
    } catch (error) {
      console.warn('Stock intraday data is unavailable', error)
    } finally {
      setLoading(false)
      if (inflight.get(key) === promise) {
        inflight.delete(key)
      }
    }
  }, [code, type])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useInterval(() => {
    void refresh()
  }, refreshInterval)

  return { quotation, loading, refresh }
}

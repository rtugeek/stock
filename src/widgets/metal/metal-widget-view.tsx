import { useEffect, useState } from 'react'
import { WidgetWrapper } from '@widget-js/react'
import { createGlobalStyle } from 'styled-components'
import { Badge } from '@/components/ui/badge'
import { MetalApi, getMetalQuoteStatus, type MetalPrice } from '@/api/metal-api'
import { useInterval } from '@/hooks/use-interval'
import { useStockColorStore } from '@/store/use-stock-color-store'
import { cn, formatNumber } from '@/lib/utils'

const MetalGlobalStyle = createGlobalStyle`
  body {
    background-color: transparent;
  }

  * {
    user-select: none;
  }
`

const METAL_LABEL_COLORS: Record<string, string> = {
  XAUUSD: 'bg-yellow-400/90 text-yellow-950',
  XAGUSD: 'bg-slate-300 text-slate-900',
  XCUUSD: 'bg-orange-700/80 text-orange-50',
  XPTUSD: 'bg-slate-200 text-slate-900',
}

export default function MetalWidgetView() {
  const { getColorByValue } = useStockColorStore()
  const [metals, setMetals] = useState<MetalPrice[]>([])
  const [initing, setIniting] = useState(true)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useInterval(() => setNow(Date.now()), 1000)

  useEffect(() => {
    let cancelled = false

    const updatePrices = async () => {
      try {
        const prices = await MetalApi.getPrices()
        if (cancelled) return
        setMetals(prices)
        setNow(Date.now())
        setError('')
      } catch (requestError) {
        console.error('Failed to refresh metal prices', requestError)
        if (!cancelled) setError('行情暂不可用')
      } finally {
        if (!cancelled) setIniting(false)
      }
    }

    updatePrices()
    const timer = setInterval(updatePrices, 30000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  const getChangeStyle = (amount: number) => {
    if (amount === 0) {
      return { backgroundColor: 'rgb(209,213,219)', color: 'rgb(55,65,81)' }
    }
    const { color } = getColorByValue(amount)
    return { backgroundColor: color, color: 'white' }
  }

  return (
    <WidgetWrapper>
      <MetalGlobalStyle />
      <div
        className="w-full h-full overflow-y-auto"
        style={{ color: 'var(--widget-color, inherit)' }}
      >
      <div className="metal-data flex flex-col p-4 w-full h-full box-border gap-2">
        {initing ? (
          <div className="flex-1 flex items-center justify-center opacity-70 text-sm">
            加载中...
          </div>
        ) : error && metals.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-sm text-destructive">
            {error}
          </div>
        ) : (
          <div className="metal-list w-full flex flex-col gap-3">
            {metals.map((item) => {
              const status = error ? '更新失败 · 旧报价' : getMetalQuoteStatus(item, now)
              return (
              <div key={item.code} className="metal-item w-full flex items-center gap-2">
                <div className="flex flex-col justify-between gap-1 items-start">
                  <span className="metal-title text-base font-bold leading-tight">
                    {item.name}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'h-4 px-1.5 text-[10px] font-mono font-semibold border-0',
                      METAL_LABEL_COLORS[item.code] || METAL_LABEL_COLORS.XAUUSD
                    )}
                  >
                    {item.code.replace('USD', '').toUpperCase()}
                  </Badge>
                  {status && <span role="status" className="text-[10px] opacity-70">{status}</span>}
                </div>
                <div className="ml-auto tabular-nums font-semibold text-sm" title={`USD · 经纪商报价 · ${item.updatedAt || '时间未知'}`}>
                  ${formatNumber(item.price, 2)}
                </div>
                <div
                  className={cn(
                    'metal-change h-6 w-20 flex items-center justify-center rounded text-xs font-semibold tabular-nums'
                  )}
                  style={getChangeStyle(item.changePercent)}
                >
                  {item.changePercent > 0 ? '+' : ''}
                  {item.changePercent.toFixed(2)}%
                </div>
              </div>
              )
            })}
          </div>
        )}
      </div>
      </div>
    </WidgetWrapper>
  )
}

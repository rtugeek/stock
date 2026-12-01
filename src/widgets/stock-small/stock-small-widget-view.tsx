import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useWidgetStorage } from '@widget-js/react'
import { createGlobalStyle } from 'styled-components'
import Color from 'color'
import { ExchangeTag } from '@/components/exchange-tag'
import { useStockColorStore } from '@/store/use-stock-color-store'
import { StockApi } from '@/api/stock-api'
import type { Stock } from '@/model/Stock'
import type { Quotation } from '@/model/Quotation'
import { useInterval } from '@/hooks/use-interval'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { VerticalEdgeWidget } from '@/components/vertical-edge-widget'

const StockSmallGlobalStyle = createGlobalStyle`
  body {
    background-color: transparent;
  }

  * {
    user-select: none;
  }
`

interface QuotationMinuteData {
  times: string[]
  data: number[]
}

function SmallLineChart({ data, isUp, color }: { data: QuotationMinuteData; isUp: boolean; color: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    ctx.scale(dpr, dpr)

    const W = rect.width
    const H = rect.height
    ctx.clearRect(0, 0, W, H)

    const values = data.data
    if (values.length < 2) return
    const max = Math.max(...values)
    const min = Math.min(...values)
    const range = max - min || 1
    const padX = 0
    const padTop = 4
    const padBottom = 4
    const chartH = H - padTop - padBottom

    ctx.beginPath()
    values.forEach((v, i) => {
      const x = padX + (i / (values.length - 1)) * (W - padX * 2)
      const y = padTop + chartH - ((v - min) / range) * chartH
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.stroke()

    const lastX = W
    const lastY = padTop + chartH - ((values[values.length - 1] - min) / range) * chartH
    const grad = ctx.createLinearGradient(0, padTop, 0, H - padBottom)
    grad.addColorStop(0, Color(color).alpha(0.3).string())
    grad.addColorStop(1, Color(color).alpha(0).string())
    ctx.lineTo(lastX, H - padBottom)
    ctx.lineTo(padX, H - padBottom)
    ctx.closePath()
    ctx.fillStyle = grad
    ctx.fill()
  }, [data, color])

  return <canvas ref={canvasRef} className="w-full h-full" style={{ display: 'block' }} />
}

function parseNumberSafe(v: string | number | undefined | null, fallback = 0): number {
  if (v === undefined || v === null || v === '') return fallback
  const n = Number.parseFloat(String(v))
  return Number.isNaN(n) ? fallback : n
}

export default function StockSmallWidgetView() {
  const { getColorByValue } = useStockColorStore()
  const [stockCode] = useWidgetStorage<string>('stock-small-code', '01810')
  const [storedStock] = useWidgetStorage<Stock | null>('stock-small-stock', null)
  const [refreshInterval] = useWidgetStorage<string>('stock-small-refresh', '60000')

  const [quotation, setQuotation] = useState<Quotation | null>(null)
  const [loading, setLoading] = useState(false)
  const requestIdRef = useRef(0)
  const exchange = storedStock?.code === stockCode ? storedStock.exchange : undefined
  const type = storedStock?.code === stockCode ? storedStock.type : undefined

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    try {
      const data = await StockApi.getQuotationMinute({ code: stockCode, exchange, type })
      if (requestId === requestIdRef.current) setQuotation(data)
    } catch (error) {
      console.warn('Stock intraday data is unavailable', error)
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [stockCode, exchange, type])

  useEffect(() => {
    setQuotation(null)
    void refresh()
    return () => { requestIdRef.current++ }
  }, [refresh])

  useInterval(() => {
    void refresh()
  }, Number.parseInt(refreshInterval || '60000', 10))

  const chartData = useMemo<QuotationMinuteData>(() => {
    const times: string[] = []
    const data: number[] = []
    for (const row of quotation?.newMarketData.marketData ?? []) {
      const parts = row.p.split(',')
      const t = parts[0]
      const p = parseNumberSafe(parts[1], NaN)
      if (!Number.isNaN(p)) {
        times.push(t)
        data.push(p)
      }
    }
    return { times, data }
  }, [quotation])

  const ratioNum = quotation?.getRatio() ?? 0
  const isUp = ratioNum >= 0
  const { color } = getColorByValue(ratioNum)

  const exchangeCode = quotation?.basicinfos.exchange ?? exchange ?? ''
  const displayName = quotation?.basicinfos.name ?? (loading ? '加载中...' : '暂无数据')
  const displayPrice = quotation?.cur.price ?? '--'
  const ratioDisplay = `${ratioNum >= 0 ? '+' : ''}${ratioNum.toFixed(2)}%`

  return (
    <VerticalEdgeWidget
      storagePrefix="stock-small"
      summaryLabel={displayName}
      summary={(
        <>
          <span aria-label="股票名称">{displayName}</span>
          <span className="font-semibold" style={{ color }} aria-label="当前点数">{displayPrice}</span>
          <span style={{ color }} aria-label="涨跌幅">{quotation ? ratioDisplay : '--'}</span>
        </>
      )}
    >
      <StockSmallGlobalStyle />
      <div
        className="w-full h-full flex flex-col"
        style={{ color: 'var(--widget-color, inherit)' }}
      >
        <div className="px-4 pt-4 pb-2">
          <div className="flex flex-col gap-2">
            <div className="text-base font-bold leading-tight">
              {displayName}
            </div>
            <div className="flex items-center gap-1 text-xs">
              <ExchangeTag
                exchange={exchangeCode}
                size="xs"
                className="h-3.5"
              />
              <span className="font-mono opacity-60">{stockCode}</span>
              <span
                className={cn('ml-auto tabular-nums font-semibold flex items-center')}
                style={{ color }}
              >
                {ratioNum > 0 ? (
                  <TrendingUp className="h-3 w-3 inline mr-0.5" />
                ) : ratioNum < 0 ? (
                  <TrendingDown className="h-3 w-3 inline mr-0.5" />
                ) : null}
                {quotation
                  ? ratioDisplay
                  : loading
                    ? '加载中'
                    : '--'}
              </span>
            </div>
          </div>
        </div>

        <div className="px-4 text-3xl font-light leading-none tabular-nums">
          {displayPrice}
        </div>

        <div className="flex-1 px-2 pt-2 pb-3 min-h-0">
          <SmallLineChart data={chartData} isUp={isUp} color={color} />
        </div>
      </div>
    </VerticalEdgeWidget>
  )
}

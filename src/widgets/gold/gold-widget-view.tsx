import { useEffect, useMemo, useRef, useState } from 'react'
import { createGlobalStyle } from 'styled-components'
import GoldChart from './gold-chart'
import type { GoldChartHandle } from './gold-chart'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatNumber, formatPercent } from '@/lib/utils'
import { GoldApi, type GoldApiResponse } from '@/api/gold-api'
import { VerticalEdgeWidget } from '@/components/vertical-edge-widget'

const GOLD_LINE_COLOR = '#ffc85b'

const GoldGlobalStyle = createGlobalStyle`
  body {
    background-color: transparent;
  }

  * {
    user-select: none;
  }
`

const EMPTY_GOLD_DATA: GoldApiResponse = {
  times: [],
  data: [],
  min: 0,
  max: 0,
  heyue: 'Au99.99',
  delaystr: '',
  latestPrice: 0,
  yesterdayClose: 0,
}

export default function GoldWidgetView() {
  const goldChartRef = useRef<GoldChartHandle>(null)
  const [instrumentId] = useState('Au99.99')
  const [goldData, setGoldData] = useState<GoldApiResponse>(EMPTY_GOLD_DATA)
  const [isUnavailable, setIsUnavailable] = useState(false)
  const [yesterdayClose, setYesterdayClose] = useState(0)

  useEffect(() => {
    const updateChart = () => {
      const currentPriceValue = currentPrice
      goldChartRef.current?.update(goldData.data, currentPriceValue)
    }
    const timer = setTimeout(updateChart, 50)
    return () => clearTimeout(timer)
  }, [goldData])

  const currentPrice = goldData.latestPrice

  useEffect(() => {
    const fetchData = async () => {
      try {
        const nextData = await GoldApi.quotations(instrumentId)
        setGoldData(nextData)
        setYesterdayClose(nextData.yesterdayClose)
        setIsUnavailable(false)
      } catch (error) {
        console.error('Failed to refresh gold quote', error)
        setIsUnavailable(true)
      }
    }
    fetchData()
    const timer = setInterval(fetchData, 5000)
    return () => clearInterval(timer)
  }, [instrumentId])

  const change = useMemo(() => currentPrice - yesterdayClose, [currentPrice, yesterdayClose])
  const changeRatio = useMemo(
    () => (yesterdayClose > 0 ? (change / yesterdayClose) * 100 : 0),
    [change, yesterdayClose]
  )
  const isUp = change >= 0
  const changeColor = isUp ? '#e53935' : '#43a047'
  const hasPrice = currentPrice > 0

  return (
    <VerticalEdgeWidget
      storagePrefix="gold"
      summaryLabel="黄金价格 AU99.99"
      summary={(
        <>
          <span aria-label="品种">黄金</span>
          <span className="font-semibold" style={{ color: GOLD_LINE_COLOR }} aria-label="黄金价格">
            {currentPrice > 0 ? formatNumber(currentPrice, 2) : '--'}
          </span>
          <span style={{ color: changeColor }} aria-label="涨跌幅">
            {currentPrice > 0 && yesterdayClose > 0 ? formatPercent(changeRatio) : '--'}
          </span>
        </>
      )}
    >
      <GoldGlobalStyle />
      <div
        className="w-full h-full flex flex-col"
        style={{ color: 'var(--widget-color, inherit)' }}
      >
        <div className="px-4 pt-4 pb-2">
          <div className="flex items-center justify-between">
            <div className="text-base font-bold leading-tight">黄金价格</div>
            <Badge
              className="h-4 px-1.5 text-[10px] font-semibold"
              style={{
                backgroundColor: GOLD_LINE_COLOR + '33',
                color: '#fdbf21ff',
                border: `1px solid ${GOLD_LINE_COLOR}55`,
              }}
            >
              AU99.99
            </Badge>
          </div>
        </div>

        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="px-4 cursor-default">
                <div className="flex items-baseline justify-between">
                  <div
                    className="text-2xl font-bold leading-none tabular-nums"
                    style={{ color: GOLD_LINE_COLOR }}
                  >
                    {hasPrice ? formatNumber(currentPrice, 2) : '--'}
                  </div>
                  <span
                    className="tabular-nums font-semibold text-xs"
                    style={{ color: hasPrice ? changeColor : 'var(--widget-color, inherit)' }}
                  >
                    {hasPrice ? formatPercent(changeRatio) : isUnavailable ? '暂不可用' : '加载中…'}
                  </span>
                </div>
              </div>
            </TooltipTrigger>
            <TooltipContent
              side="bottom"
              sideOffset={6}
              className="flex-col items-start backdrop-blur-xl border !bg-black/55 !text-white/90 !border-white/10 shadow-lg rounded-lg px-2.5 py-2"
            >
              <div className="text-[10px] tabular-nums grid grid-cols-3 gap-2 min-w-[120px]">
                <div>
                  <div className="opacity-60 text-[9px]">昨收</div>
                  <div className="font-semibold">{yesterdayClose > 0 ? formatNumber(yesterdayClose, 2) : '--'}</div>
                </div>
                <div>
                  <div className="opacity-60 text-[9px]">最高</div>
                  <div className="font-semibold" style={{ color: '#ef5350' }}>
                    {goldData.max > 0 ? formatNumber(goldData.max, 2) : '--'}
                  </div>
                </div>
                <div>
                  <div className="opacity-60 text-[9px]">最低</div>
                  <div className="font-semibold" style={{ color: '#66bb6a' }}>
                    {goldData.min > 0 ? formatNumber(goldData.min, 2) : '--'}
                  </div>
                </div>
              </div>
              <div className="mt-1 text-[9px] opacity-70">
                新浪财经 · 元/克
                {goldData.delaystr && <div>{goldData.delaystr}</div>}
                {goldData.chartDate && <div>分时交易日：{goldData.chartDate}</div>}
                {isUnavailable && <div>{hasPrice ? '更新失败，保留上次行情' : '行情暂不可用'}</div>}
              </div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <div className="relative flex-1 px-2 pt-1 pb-3 min-h-0">
          <GoldChart ref={goldChartRef} height={80} />
          {goldData.chartStale && (
            <span className="absolute bottom-1 left-2 text-[9px] opacity-70">
              {goldData.data.length ? '走势图暂未更新' : '分时暂不可用'}
            </span>
          )}
        </div>
      </div>
    </VerticalEdgeWidget>
  )
}

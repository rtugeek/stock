import { StockChart } from '@/components/stock-chart'
import styled from 'styled-components'
import { ExchangeTag } from '@/components/exchange-tag'
import { cn, formatMoney, formatNumber, formatPercent } from '@/lib/utils'
import type { Stock } from '@/model/Stock'

const RatioBadge = styled.span<{ $backgroundColor: string }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 64px;
  height: 24px;
  border-radius: 6px;
  color: white;
  background-color: ${({ $backgroundColor }) => $backgroundColor};
  font-size: 16px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
`

interface StockItemProps {
  stock: Stock
  idx: number
  isLast: boolean
  metricMode: StockMetricMode
  refreshInterval: number
  getColorByValue: (value: number) => { color: string }
}

export type StockMetricMode = 'changePercent' | 'returnRate' | 'returnAmount'

export default function StockItem({ stock, idx, isLast, metricMode, refreshInterval, getColorByValue }: StockItemProps) {
  const ratio = Number.parseFloat(stock.ratio) || 0
  const increase = Number.parseFloat(stock.increase) || 0
  const price = Number.parseFloat(stock.price) || 0
  const hasQuote = price > 0
  const holdingPrice = stock.holdingPrice || 0
  const holdingShares = stock.holdingShares || 0
  const returnRate = holdingPrice > 0 ? ((price - holdingPrice) / holdingPrice) * 100 : 0
  const returnAmount = holdingPrice > 0 && holdingShares > 0
    ? (price - holdingPrice) * holdingShares
    : 0
  const metricValue = metricMode === 'changePercent'
    ? ratio
    : metricMode === 'returnRate'
      ? returnRate
      : returnAmount
  const metricText = !hasQuote ? '--' : metricMode === 'changePercent'
    ? formatPercent(ratio)
    : metricMode === 'returnRate'
      ? formatPercent(returnRate)
      : `${returnAmount >= 0 ? '+' : ''}${formatMoney(returnAmount)}`
  const { color: marketColor } = getColorByValue(ratio)
  const { color: metricColor } = getColorByValue(metricValue)

  return (
    <div
      key={stock.code}
      className={cn(
        'drag-handle grid grid-cols-[100px_60px_minmax(52px,1fr)_64px] items-center gap-x-2 py-2 px-2 rounded-xl cursor-grab active:cursor-grabbing transition-colors hover:bg-white/5',
        !isLast && ''
      )}
    >
      <div className="flex min-w-0 flex-col justify-center gap-1">
        <span className="text-[16px] font-semibold leading-[1] truncate text-white" style={{ color: 'var(--widget-color, inherit)' }}>
          {stock.name}
        </span>
        <div className="flex items-center gap-1.5 mt-1">
          <ExchangeTag
            exchange={stock.market || 'us'}
            size="xs"
            style={{ height: '10px', width: 'auto' }}
            className="!w-auto"
          />
          <span className="text-[12px] leading-none tracking-wide" style={{ color: 'var(--widget-color, inherit)' }}>
            {stock.code}
          </span>
        </div>
      </div>

      <div className="flex justify-center">
        <StockChart code={stock.code} exchange={stock.exchange} type={stock.type} height={32} refreshInterval={refreshInterval} />
      </div>

      <div className="flex min-w-0 flex-col items-end justify-center gap-1.5">
        <span className="text-[12px] font-semibold tabular-nums leading-none" style={{ color: 'var(--widget-color, inherit)' }}>
          {hasQuote ? formatNumber(stock.price, 3) : '--'}
        </span>
        <span
          className="text-[12px] font-semibold tabular-nums leading-none"
          style={{ color: marketColor }}
        >
          {hasQuote ? `${increase >= 0 ? '+' : ''}${formatNumber(String(increase), 2)}` : '--'}
        </span>
      </div>

      <div className="flex justify-end">
        <RatioBadge $backgroundColor={metricColor} title={metricText}>
          {metricText}
        </RatioBadge>
      </div>
    </div>
  )
}

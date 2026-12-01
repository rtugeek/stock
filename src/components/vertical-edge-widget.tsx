import type { ReactNode } from 'react'
import { DeployMode } from '@widget-js/core'
import { WidgetWrapper, useWidgetParams, useWidgetTheme } from '@widget-js/react'
import { createGlobalStyle } from 'styled-components'
import { useVerticalEdgeWindow } from '@/hooks/use-vertical-edge-window'
import { EDGE_ANIMATION_DURATION, EDGE_PEEK_HEIGHT } from '@/lib/vertical-edge-window'

const VerticalEdgeStyle = createGlobalStyle`
  .vertical-edge-floating {
    --widget-outer-padding: 0px;
    --widget-inner-width: 100vw;
    --widget-inner-height: 100vh;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
  }

  .vertical-edge-floating .widget-root {
    position: relative;
    transition: none;
  }

  .vertical-edge-floating .vertical-edge-content {
    transition: opacity ${EDGE_ANIMATION_DURATION}ms ease-out;
  }

  .vertical-edge-floating[data-collapsed='true'] .vertical-edge-content {
    opacity: 0;
    pointer-events: none;
  }

  .vertical-edge-floating[data-collapsed='true'][data-animating='false'] .vertical-edge-content,
  .vertical-edge-floating[data-collapsed='true'] .overlap-drag-button,
  .vertical-edge-floating[data-animating='true'] .overlap-drag-button {
    visibility: hidden;
    pointer-events: none;
  }

  .vertical-edge-floating[data-collapsed='true'][data-animating='false'] .widget-background-stack {
    display: none;
  }

  .vertical-edge-summary {
    position: absolute;
    inset-inline: 0;
    z-index: 1000;
    height: ${EDGE_PEEK_HEIGHT}px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 0 8px;
    font-size: 12px;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--widget-color, #fff);
    background: var(--widget-background-color, #20242b);
    border: 1px solid var(--widget-background-border-color, rgba(255, 255, 255, 0.15));
    cursor: default;
    opacity: 0;
    pointer-events: none;
    transition: opacity ${EDGE_ANIMATION_DURATION}ms ease-out;
    -webkit-app-region: no-drag;
    app-region: no-drag;
  }

  .vertical-edge-floating[data-collapsed='true'] .vertical-edge-summary {
    opacity: 1;
    pointer-events: auto;
  }

  .vertical-edge-summary > :first-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vertical-edge-summary > :not(:first-child) {
    flex-shrink: 0;
  }

  .vertical-edge-summary[data-edge='top'] {
    bottom: 0;
    border-radius: 0 0 8px 8px;
  }

  .vertical-edge-summary[data-edge='bottom'] {
    top: 0;
    border-radius: 8px 8px 0 0;
  }
`

interface VerticalEdgeWidgetProps {
  storagePrefix: string
  summaryLabel: string
  summary: ReactNode
  children: ReactNode
}

/** Initializes a widget with a single owner for its native floating-window position. */
export function VerticalEdgeWidget({ storagePrefix, summaryLabel, summary, children }: VerticalEdgeWidgetProps) {
  // useWidget's default menu instantiates the old left/right/top controller even when disabled.
  const widgetParams = useWidgetParams()
  useWidgetTheme()
  const isFloating = widgetParams.mode === DeployMode.OVERLAP
  const { edge, collapsed, animating } = useVerticalEdgeWindow(
    isFloating && !widgetParams.preview, storagePrefix, widgetParams.id,
  )

  return (
    <div className={isFloating ? 'vertical-edge-floating' : undefined} data-collapsed={collapsed} data-animating={animating}>
      <VerticalEdgeStyle />
      <WidgetWrapper>
        <div className="vertical-edge-content w-full h-full" aria-hidden={collapsed}>
          {children}
        </div>
        {isFloating && edge && (
          <div
            className="vertical-edge-summary"
            data-edge={edge}
            aria-hidden={!collapsed}
            title={`${summaryLabel} · 移入展开，拖动右上角可离开边缘`}
          >
            {summary}
          </div>
        )}
      </WidgetWrapper>
    </div>
  )
}

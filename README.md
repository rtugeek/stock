# Financial Widgets

This repository contains customizable stock and cryptocurrency desktop widgets for windows. 

Stock quotes use Tencent Finance; intraday charts prefer Tencent and automatically fall back to Eastmoney on request errors, invalid quotes, or fewer than two distinct valid points. Security search uses Eastmoney suggestions (JSONP in the browser). No API key is required. Exchange and security type are retained when refreshing saved selections so that, for example, Shanghai's `000001` index is distinct from Shenzhen's `000001` stock. Search includes mainland, Hong Kong and US stocks, indices, and exchange-traded funds; OTC funds and sector boards are not supported by this adapter. If both chart sources fail, the last successful chart is retained; a first load without data stays empty. Successful results are cached for 15 seconds, and the next refresh after expiry tries Tencent again. Concurrent requests share the whole fallback operation.

Stock adapter checks: `pnpm exec esno --test tests/stock-api.test.ts tests/stock-api-fallback.test.ts`. Live network checks: `pnpm exec esno tests/stock-api.live.ts`. Forced-fallback live checks: `pnpm exec esno tests/stock-api-fallback.live.ts` (only Tencent is mocked as unavailable; Eastmoney requests use the real network).

Saved selections use exchange, security type and code together as their identity; legacy code-only records migrate on access while retaining holdings and order. Holding edits are applied with “保存并关闭”; failures keep the settings window open for retry. The stock refresh interval is saved per widget and shared with its settings window. Checks: `pnpm exec esno --test tests/self-select-stock-repository.test.ts`.

Supported overseas indices are HSI, HSCEI, HSTECH, DJIA, NDX (Nasdaq Composite), NDX100 and SPX. Their quote and fallback identifiers are mapped separately from stocks, including the unrelated DJIA ETF. Other global index markets are currently excluded. Live checks: `pnpm exec esno tests/stock-indices.live.ts`.

Small cryptocurrency charts start empty and accumulate up to 48 real quotes from the current session; changing the currency clears the previous series. The main cryptocurrency list restores subscriptions after disconnects with exponential retry delays up to 30 seconds, and shows a reconnecting indicator while retaining its last quotes. Checks: `pnpm exec esno --test tests/coin-ticker-stream.test.ts`.

Metal widgets retain provider market state, timestamps and quote age. Closed markets, stale quotes, quotes older than two minutes and refresh failures are visibly marked while the last successful prices remain available. Checks: `pnpm exec esno --test tests/metal-api.test.ts`.

US sparklines use Tencent's `usMinute/query` endpoint. Its generic `minute/query` endpoint can return a successful response containing only a single US quote snapshot, which cannot form a line. The regression and live checks require multiple valid points and cover Nasdaq, NYSE, and US ETFs.

Eastmoney fallback uses `push2his.eastmoney.com/api/qt/stock/trends2/get` independently of Tencent. It resolves legacy US tickers to the correct exchange, maps share classes such as `BRK.B` to `BRK_B`, and converts US timestamps from Beijing time to New York time with daylight saving adjustments. Both adapters preserve already-decimal prices. Backup trading status is shown as unknown because this endpoint's status values are not mapped.

Small stock and gold widgets support floating mode with top/bottom edge hiding. After dragging to an edge (including into the taskbar area), moving the pointer away for 800 ms collapses the widget to a 32 px quote summary; hovering restores it inside the display work area. The floating settings menu controls always-on-top and edge hiding. Both widgets use `VerticalEdgeWidget`, with separate saved preferences and dock positions. Desktop and preview modes do not move the native window. Controller checks: `pnpm exec esno --test tests/vertical-edge-window.test.ts`.

Gold quotes and intraday charts use Sina Finance (`gds_AU9999` and `SpotService.getMinLine`) for the same Shanghai Gold Exchange Au99.99 contract, quoted in RMB per gram. The adapter preserves decimal prices and the overnight session order, caches quotes for 5 seconds and charts for 60 seconds, and coalesces concurrent refreshes. Chart errors retain the last real series with a stale indicator while prices continue updating; quote errors leave the last successful widget display intact. Hover the price to see its source and timestamp. Checks: `pnpm exec esno --test tests/gold-api.test.ts`; live quote/chart check: `pnpm exec esno tests/gold-api.live.ts`.

![](./public/screenshot.png)

⬇️[Download](https://widgetjs.cn)  
🔗[All Widgets](https://github.com/widget-js/widgets)


### Coin Widget - Medium

![](./public/preview_coin_medium.png)

### Coin Widget

![](./public/preview_coin_small.png)


### Stock Widget - Small

![](./public/preview_stock_small.png)

### Stock Widget - Medium

![](./public/preview_stock_large.png)

### 韭菜指数
![](./public/preview_stock_medium.png)



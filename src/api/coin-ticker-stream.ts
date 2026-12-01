import type { OkxWebSocketEventData } from './coin-api'

export type CoinConnectionState = 'connecting' | 'open' | 'offline'

interface Subscriber {
  currencies: Set<string>
  onQuote: (quote: OkxWebSocketEventData) => void
  onState?: (state: CoinConnectionState) => void
}

/** Owns the socket for its subscribers; no subscriptions or retry timers outlive their consumers. */
export function createCoinTickerStream(
  openSocket: () => WebSocket = () => new WebSocket('wss://wspri.okx.com:8443/ws/v5/ipublic'),
) {
  const subscribers = new Set<Subscriber>()
  let socket: WebSocket | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let opening: ReturnType<typeof setTimeout> | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let attempts = 0
  let awaitingPong = false
  let state: CoinConnectionState = 'offline'

  const currencies = () => new Set([...subscribers].flatMap(subscriber => [...subscriber.currencies]))
  const updateState = (next: CoinConnectionState) => {
    state = next
    subscribers.forEach(subscriber => subscriber.onState?.(state))
  }

  function disconnect() {
    clearTimeout(opening)
    clearInterval(heartbeat)
    opening = heartbeat = undefined
    awaitingPong = false
    const previous = socket
    socket = null
    if (previous) {
      previous.onopen = previous.onmessage = previous.onerror = previous.onclose = null
      previous.close()
    }
  }

  function reconnect() {
    disconnect()
    updateState('offline')
    if (subscribers.size && !retry) {
      const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5))
      retry = setTimeout(() => { retry = undefined; connect() }, delay)
    }
  }

  function send(op: 'subscribe' | 'unsubscribe', codes: string[]) {
    if (!codes.length || socket?.readyState !== 1) return
    try {
      socket.send(JSON.stringify({ op, args: codes.map(ccy => ({ channel: 'cup-tickers-3s', ccy })) }))
    } catch {
      reconnect()
    }
  }

  function connect() {
    if (!subscribers.size || socket) return
    updateState('connecting')
    let current: WebSocket
    try {
      current = openSocket()
      socket = current
    } catch {
      reconnect()
      return
    }
    opening = setTimeout(() => { if (socket === current) reconnect() }, 10000)
    current.onopen = () => {
      if (socket !== current) return
      clearTimeout(opening)
      attempts = 0
      updateState('open')
      send('subscribe', [...currencies()])
      if (socket !== current) return
      heartbeat = setInterval(() => {
        if (awaitingPong) { reconnect(); return }
        awaitingPong = true
        try { current.send('ping') } catch { reconnect() }
      }, 20000)
    }
    current.onmessage = event => {
      if (socket !== current) return
      awaitingPong = false
      if (event.data === 'pong') return
      try {
        const payload = JSON.parse(event.data)
        if (!Array.isArray(payload?.data)) return
        for (const quote of payload.data as OkxWebSocketEventData[]) {
          if (!quote || typeof quote.ccy !== 'string'
            || !Number.isFinite(Number(quote.last)) || Number(quote.last) <= 0
            || !Number.isFinite(Number(quote.open24h)) || Number(quote.open24h) <= 0) continue
          subscribers.forEach(subscriber => {
            if (subscriber.currencies.has(quote.ccy)) subscriber.onQuote(quote)
          })
        }
      } catch {
        // Subscription acknowledgements and malformed frames are not prices.
      }
    }
    current.onclose = current.onerror = () => { if (socket === current) reconnect() }
  }

  return {
    subscribe(codes: string[], onQuote: Subscriber['onQuote'], onState?: Subscriber['onState']) {
      const before = currencies()
      const subscriber: Subscriber = { currencies: new Set(codes.filter(Boolean)), onQuote, onState }
      if (!subscriber.currencies.size) return () => {}
      subscribers.add(subscriber)
      onState?.(state)
      if (socket) send('subscribe', [...subscriber.currencies].filter(code => !before.has(code)))
      else if (!retry) connect()

      return () => {
        if (!subscribers.delete(subscriber)) return
        const remaining = currencies()
        if (subscribers.size) {
          send('unsubscribe', [...subscriber.currencies].filter(code => !remaining.has(code)))
        } else {
          clearTimeout(retry)
          retry = undefined
          attempts = 0
          disconnect()
          state = 'offline'
        }
      }
    },
  }
}

export const coinTickerStream = createCoinTickerStream()

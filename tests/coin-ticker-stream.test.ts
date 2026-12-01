import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCoinTickerStream } from '../src/api/coin-ticker-stream'

class Socket {
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  send(value: string) { this.sent.push(value) }
  open() { this.readyState = 1; this.onopen?.() }
  close() { this.readyState = 3; this.onclose?.() }
  quote(ccy = 'BTC', last = '100') {
    this.onmessage?.({ data: JSON.stringify({ data: [{ ccy, last, open24h: '90' }] }) })
  }
}

function fixture() {
  const sockets: Socket[] = []
  const stream = createCoinTickerStream(() => {
    const socket = new Socket()
    sockets.push(socket)
    return socket as unknown as WebSocket
  })
  return { sockets, stream }
}

test('setup-cleanup-setup receives quotes and ignores events from the disposed socket', t => {
  const { sockets, stream } = fixture()
  const received: string[] = []
  const first = stream.subscribe(['BTC'], tick => received.push(tick.last))
  first()
  const second = stream.subscribe(['BTC'], tick => received.push(tick.last))
  t.after(second)
  sockets[0].open()
  sockets[0].quote('BTC', '1')
  sockets[1].open()
  sockets[1].quote('BTC', '100')
  assert.deepEqual(received, ['100'])
})

test('concurrent consumers subscribe to the union and one cleanup preserves the other', t => {
  const { sockets, stream } = fixture()
  const a: string[] = [], b: string[] = []
  const stopA = stream.subscribe(['BTC'], tick => a.push(tick.ccy))
  const stopB = stream.subscribe(['BTC', 'ETH'], tick => b.push(tick.ccy))
  t.after(stopB)
  assert.equal(sockets.length, 1)
  sockets[0].open()
  assert.deepEqual(JSON.parse(sockets[0].sent[0]).args.map((item: { ccy: string }) => item.ccy).sort(), ['BTC', 'ETH'])
  stopA()
  sockets[0].quote('BTC')
  assert.deepEqual(a, [])
  assert.deepEqual(b, ['BTC'])
})

test('a dropped connection reconnects and restores the current subscriptions', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { sockets, stream } = fixture()
  const received: string[] = []
  const stop = stream.subscribe(['BTC'], tick => received.push(tick.last))
  t.after(stop)
  sockets[0].open()
  sockets[0].quote('BTC', '100')
  sockets[0].close()
  t.mock.timers.tick(1000)
  assert.equal(sockets.length, 2)
  sockets[1].open()
  sockets[1].quote('BTC', '101')
  assert.deepEqual(received, ['100', '101'])
  assert.equal(JSON.parse(sockets[1].sent[0]).args[0].ccy, 'BTC')
})

test('unmount cancels a pending reconnect and a later mount can connect again', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { sockets, stream } = fixture()
  const stop = stream.subscribe(['BTC'], () => {})
  sockets[0].close()
  stop()
  t.mock.timers.tick(60000)
  assert.equal(sockets.length, 1)
  const remounted = stream.subscribe(['ETH'], () => {})
  t.after(remounted)
  assert.equal(sockets.length, 2)
})

test('invalid frames and missing prices cannot replace a valid quote', t => {
  const { sockets, stream } = fixture()
  const values: string[] = []
  t.after(stream.subscribe(['BTC'], tick => values.push(tick.last)))
  sockets[0].open()
  sockets[0].onmessage?.({ data: 'pong' })
  sockets[0].onmessage?.({ data: 'invalid json' })
  sockets[0].quote('BTC', '--')
  sockets[0].quote('BTC', '0')
  sockets[0].quote('ETH', '123')
  sockets[0].quote('BTC', '100')
  assert.deepEqual(values, ['100'])
})

import assert from 'node:assert/strict'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { Rectangle } from '@widget-js/core'
import {
  createVerticalEdgeWindow,
  EDGE_PEEK_HEIGHT,
  type EdgeWindowHost,
  type EdgeWindowState,
} from '../src/lib/vertical-edge-window'

function fixture(
  t: TestContext, bounds: Rectangle,
  area = { x: 0, y: 0, width: 1920, height: 1040 },
  animation: Parameters<typeof createVerticalEdgeWindow>[3] = { duration: 0 },
) {
  const data = {
    bounds: { ...bounds },
    cursor: { x: 1900, y: 500 },
    state: { edge: null, collapsed: false, animating: false } as EdgeWindowState,
    writes: [] as { x: number; y: number }[],
    errors: [] as unknown[],
  }
  const host: EdgeWindowHost = {
    getBounds: async () => ({ ...data.bounds }),
    getWorkArea: async () => area,
    getCursor: async () => data.cursor,
    setPosition: async position => {
      data.writes.push(position)
      data.bounds = { ...data.bounds, ...position }
    },
  }
  const controller = createVerticalEdgeWindow(host, state => { data.state = state }, error => data.errors.push(error), animation)
  t.after(() => controller.dispose())
  return { data, host, controller }
}

for (const edge of ['top', 'bottom'] as const) {
  test(`${edge}: only a summary-height strip remains, hovering restores the full window`, async t => {
    const y = edge === 'top' ? 5 : 835
    const { controller, data } = fixture(t, { x: 500, y, width: 200, height: 200 })
    await controller.hide()
    assert.equal(data.bounds.y, edge === 'top' ? -200 + EDGE_PEEK_HEIGHT : 1040 - EDGE_PEEK_HEIGHT)
    assert.deepEqual(data.state, { edge, collapsed: true, animating: false })
    await controller.show()
    assert.deepEqual(data.bounds, { x: 500, y: edge === 'top' ? 0 : 840, width: 200, height: 200 })
    assert.deepEqual(data.state, { edge, collapsed: false, animating: false })
  })
}

test('left, right and center do not snap or hide', async t => {
  for (const x of [0, 1720, 500]) {
    const { controller, data } = fixture(t, { x, y: 400, width: 200, height: 200 })
    await controller.onMoved()
    await controller.hide()
    assert.deepEqual(data.writes, [])
    assert.deepEqual(data.state, { edge: null, collapsed: false, animating: false })
  }
})

for (const edge of ['top', 'bottom'] as const) {
  test(`${edge}: dragging into the taskbar area still docks and restores above the taskbar`, async t => {
    const area = { x: 0, y: 40, width: 1920, height: 1000 }
    for (const overlap of [18, 40]) {
      const y = edge === 'top' ? area.y - overlap : area.y + area.height - 200 + overlap
      const { controller, data } = fixture(t, { x: 500, y, width: 200, height: 200 }, area)
      await controller.onMoved({ x: 500, y })
      assert.equal(data.state.edge, edge)
      assert.deepEqual(data.writes, [], 'moving must not compete with native dragging')
      await controller.hide()
      assert.equal(data.state.collapsed, true)
      assert.equal(data.bounds.y, edge === 'top' ? area.y - 200 + EDGE_PEEK_HEIGHT : area.y + area.height - EDGE_PEEK_HEIGHT)
      await controller.show()
      assert.equal(data.bounds.y, edge === 'top' ? area.y : area.y + area.height - 200)
    }
  })
}

test('windows farther than the snap distance inside the work area remain undocked', async t => {
  for (const y of [13, 827]) {
    const { controller, data } = fixture(t, { x: 500, y, width: 200, height: 200 })
    await controller.onMoved()
    await controller.hide()
    assert.equal(data.state.edge, null)
    assert.deepEqual(data.writes, [])
  }
})

test('moving past the bottom work-area edge automatically schedules hiding', async t => {
  const { controller, data } = fixture(t, { x: 500, y: 858, width: 200, height: 200 })
  await controller.onMoved({ x: 500, y: 858 })
  await delay(850)
  assert.deepEqual(data.state, { edge: 'bottom', collapsed: true, animating: false })
  assert.equal(data.bounds.y, 1040 - EDGE_PEEK_HEIGHT)
})

test('negative monitor coordinates and taskbar offsets preserve the visible monitor anchor', async t => {
  const area = { x: -1920, y: 80, width: 1920, height: 1000 }
  const { controller, data, host } = fixture(t, { x: -250, y: 875, width: 200, height: 200 }, area)
  const queries: { x: number; y: number }[] = []
  host.getWorkArea = async point => {
    queries.push(point)
    return point.y < 1080 ? area : { x: -1920, y: 1080, width: 1920, height: 1080 }
  }
  await controller.hide()
  assert.equal(data.bounds.y, 1048)
  await controller.show()
  assert.deepEqual(data.bounds, { x: -250, y: 880, width: 200, height: 200 })
  assert.equal(queries[1].y, 980)
})

test('native dragging is not interrupted while the cursor remains over the window', async t => {
  const { controller, data } = fixture(t, { x: 500, y: 4, width: 200, height: 200 })
  data.cursor = { x: 680, y: 20 }
  await controller.onMoved()
  await controller.hide()
  assert.deepEqual(data.writes, [])
  data.cursor = { x: 1000, y: 500 }
  await controller.hide()
  await controller.show()
  data.bounds.y = 400
  await controller.onMoved({ x: 500, y: 400 })
  await controller.hide()
  assert.deepEqual(data.state, { edge: null, collapsed: false, animating: false })
  assert.equal(data.bounds.y, 400)
})

test('entering during a slow display lookup cancels the pending hide', async t => {
  const { controller, data, host } = fixture(t, { x: 500, y: 0, width: 200, height: 200 })
  let resolveArea!: (area: Rectangle) => void
  host.getWorkArea = () => new Promise(resolve => { resolveArea = resolve })
  const hiding = controller.hide()
  await setImmediate()
  const showing = controller.show()
  resolveArea({ x: 0, y: 0, width: 1920, height: 1040 })
  await Promise.all([hiding, showing])
  assert.deepEqual(data.writes, [])
  assert.equal(data.state.collapsed, false)
})

test('entering during an in-flight native hide restores after that write, including late moved echoes', async t => {
  const { controller, data, host } = fixture(t, { x: 500, y: 0, width: 200, height: 200 })
  const setPosition = host.setPosition
  let finishHide!: () => void
  host.setPosition = async position => {
    if (position.y < 0) await new Promise<void>(resolve => { finishHide = resolve })
    await setPosition(position)
  }
  const hiding = controller.hide()
  await setImmediate()
  const showing = controller.show()
  finishHide()
  await Promise.all([hiding, showing])
  assert.deepEqual(data.writes.map(p => p.y), [-168, 0])
  await controller.onMoved({ x: 500, y: -168 })
  assert.deepEqual(data.state, { edge: 'top', collapsed: false, animating: false })
  assert.equal(data.writes.length, 2)
})

test('leaving delays hiding, and disabling auto-hide restores the window and cancels timers', async t => {
  const { controller, data } = fixture(t, { x: 500, y: 0, width: 200, height: 200 })
  controller.scheduleHide()
  await delay(50)
  assert.equal(data.writes.length, 0)
  await delay(800)
  assert.equal(data.state.collapsed, true)
  await controller.setAutoHide(false)
  controller.scheduleHide()
  await delay(850)
  assert.equal(data.state.collapsed, false)
  assert.equal(data.bounds.y, 0)
  assert.equal(data.writes.length, 2)
})

test('unmount during a pending read prevents later native writes', async t => {
  const { controller, data, host } = fixture(t, { x: 500, y: 0, width: 200, height: 200 })
  let finishRead!: (bounds: Rectangle) => void
  host.getBounds = () => new Promise(resolve => { finishRead = resolve })
  const hiding = controller.hide()
  await setImmediate()
  controller.dispose()
  finishRead(data.bounds)
  await hiding
  assert.deepEqual(data.writes, [])
})

test('a native error restores the UI and does not poison subsequent operations', async t => {
  const { controller, data, host } = fixture(t, { x: 500, y: 0, width: 200, height: 200 })
  const setPosition = host.setPosition
  host.setPosition = async () => { throw new Error('IPC failed') }
  await controller.hide()
  assert.equal(data.state.collapsed, false)
  assert.equal(data.errors.length, 1)
  host.setPosition = setPosition
  await controller.hide()
  await controller.show()
  assert.equal(data.bounds.y, 0)
  assert.equal(data.errors.length, 1)
})

test('reload restores the saved visible anchor even when the hidden window overlaps another monitor', async t => {
  const { data, host } = fixture(t, { x: 500, y: 1008, width: 200, height: 200 })
  host.readDock = () => ({ edge: 'bottom', bounds: { x: 500, y: 840, width: 200, height: 200 } })
  host.getWorkArea = async point => ({ x: 0, y: point.y < 1040 ? 0 : 1040, width: 1920, height: 1040 })
  const controller = createVerticalEdgeWindow(host, state => { data.state = state }, error => data.errors.push(error), { duration: 0 })
  t.after(() => controller.dispose())
  await controller.setAutoHide(true)
  assert.equal(data.bounds.y, 840)
  assert.deepEqual(data.state, { edge: 'bottom', collapsed: false, animating: false })
})

function animationClock() {
  let now = 0
  const frames: ((time: number) => void)[] = []
  const animation = {
    duration: 240,
    now: () => now,
    nextFrame: () => new Promise<number>(resolve => frames.push(resolve)),
  }
  async function frame(milliseconds = 16) {
    await setImmediate()
    now += milliseconds
    const callback = frames.shift()
    assert.ok(callback, 'an animation frame should be pending')
    callback(now)
    await setImmediate()
  }
  async function finish(operation: Promise<void>) {
    let finished = false
    void operation.then(() => { finished = true })
    for (let i = 0; i < 40 && !finished; i++) {
      await setImmediate()
      if (!finished) await frame()
    }
    assert.equal(finished, true, 'the animation should settle')
    await operation
  }
  return { animation, frame, finish }
}

for (const edge of ['top', 'bottom'] as const) {
  test(`${edge}: hide and show travel through intermediate positions and ignore delayed frame echoes`, async t => {
    const clock = animationClock()
    const { controller, data } = fixture(t,
      { x: 500, y: edge === 'top' ? 0 : 840, width: 200, height: 200 }, undefined, clock.animation)
    const hiding = controller.hide()
    await clock.frame(48)
    assert.equal(data.state.animating, true)
    assert.equal(data.state.collapsed, true)
    assert.ok(edge === 'top' ? data.bounds.y < 0 && data.bounds.y > -168 : data.bounds.y > 840 && data.bounds.y < 1008)
    await clock.finish(hiding)
    assert.equal(data.state.animating, false)
    assert.ok(data.writes.length > 8)
    const hiddenWrites = data.writes.length
    await controller.onMoved(data.writes[0])
    assert.equal(data.state.collapsed, true)
    assert.equal(data.writes.length, hiddenWrites)

    const showing = controller.show()
    await clock.frame(48)
    assert.equal(data.state.animating, true)
    assert.equal(data.state.collapsed, false)
    await clock.finish(showing)
    const ys = data.writes.map(point => point.y)
    const direction = edge === 'top' ? -1 : 1
    assert.ok(ys.slice(1, hiddenWrites).every((y, i) => direction * (y - ys[i]) > 0))
    assert.ok(ys.slice(hiddenWrites).every((y, i) => direction * (y - ys[hiddenWrites + i - 1]) < 0))
    assert.equal(data.bounds.y, edge === 'top' ? 0 : 840)
    assert.equal(data.state.animating, false)
  })
}

test('entering during collapse reverses from the current position without completing stale frames', async t => {
  const clock = animationClock()
  const { controller, data } = fixture(t, { x: 500, y: 0, width: 200, height: 200 }, undefined, clock.animation)
  const hiding = controller.hide()
  await clock.frame(48)
  const turningPoint = data.bounds.y
  const count = data.writes.length
  const showing = controller.show()
  await clock.frame() // Release the old frame; its cancellation prevents a native write.
  assert.equal(data.writes.length, count)
  await clock.frame()
  assert.ok(data.bounds.y > turningPoint && data.bounds.y < 0)
  await clock.finish(showing)
  await hiding
  assert.equal(data.bounds.y, 0)
  assert.ok(data.writes.slice(count).every(position => position.y > turningPoint))
})

test('hiding during expansion reverses toward the same edge', async t => {
  const clock = animationClock()
  const { controller, data } = fixture(t, { x: 500, y: 0, width: 200, height: 200 }, undefined, clock.animation)
  await clock.finish(controller.hide())
  const showing = controller.show()
  await clock.frame(48)
  const turningPoint = data.bounds.y
  const hiding = controller.hide()
  await clock.frame()
  await clock.frame()
  assert.ok(data.bounds.y < turningPoint && data.bounds.y > -168)
  await clock.finish(hiding)
  await showing
  assert.deepEqual(data.state, { edge: 'top', collapsed: true, animating: false })
  assert.equal(data.bounds.y, -168)
})

test('repeated enters, enabling auto-hide and scheduling a hide do not interrupt expansion', async t => {
  const clock = animationClock()
  const { controller, data } = fixture(t, { x: 500, y: 0, width: 200, height: 200 }, undefined, clock.animation)
  await clock.finish(controller.hide())
  const showing = controller.show()
  await clock.frame(48)
  const before = data.bounds.y
  const sameShow = controller.show()
  const enableAgain = controller.setAutoHide(true)
  controller.scheduleHide()
  await clock.frame()
  assert.ok(data.bounds.y > before)
  await clock.finish(showing)
  await sameShow
  await enableAgain
  assert.equal(data.bounds.y, 0)
  assert.equal(data.state.animating, false)
})

test('disposal during animation cancels all remaining native writes', async t => {
  const clock = animationClock()
  const { controller, data } = fixture(t, { x: 500, y: 0, width: 200, height: 200 }, undefined, clock.animation)
  const hiding = controller.hide()
  await clock.frame(48)
  const count = data.writes.length
  controller.dispose()
  await clock.frame()
  await hiding
  assert.equal(data.writes.length, count)
})

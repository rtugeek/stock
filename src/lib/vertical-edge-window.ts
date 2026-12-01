import type { Rectangle } from '@widget-js/core'

export const EDGE_PEEK_HEIGHT = 32
export const EDGE_ANIMATION_DURATION = 240
const SNAP_DISTANCE = 12
const HIDE_DELAY = 800

type Point = Pick<Rectangle, 'x' | 'y'>
type VerticalEdge = 'top' | 'bottom'

export interface EdgeWindowState {
  edge: VerticalEdge | null
  collapsed: boolean
  animating: boolean
}

interface EdgeWindowAnimation {
  duration?: number
  now?: () => number
  nextFrame?: () => Promise<number>
}

export interface EdgeWindowDock {
  edge: VerticalEdge
  bounds: Rectangle
}

export interface EdgeWindowHost {
  getBounds: () => Promise<Rectangle>
  getWorkArea: (point: Point) => Promise<Rectangle>
  getCursor: () => Promise<Point>
  setPosition: (position: Point) => Promise<void>
  readDock?: () => EdgeWindowDock | null
  saveDock?: (dock: EdgeWindowDock | null) => void
}

function center(bounds: Rectangle): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
}

function contains(bounds: Rectangle, point: Point) {
  return point.x >= bounds.x && point.x < bounds.x + bounds.width
    && point.y >= bounds.y && point.y < bounds.y + bounds.height
}

function findEdge(bounds: Rectangle, area: Rectangle): VerticalEdge | null {
  // Crossing into the taskbar has already reached the work-area edge. Keep
  // these gaps signed so dragging farther out does not disable docking.
  const top = bounds.y - area.y
  const bottom = area.y + area.height - bounds.y - bounds.height
  if (Math.min(top, bottom) > SNAP_DISTANCE) return null
  return top <= bottom ? 'top' : 'bottom'
}

function visibleBounds(bounds: Rectangle, area: Rectangle, edge: VerticalEdge): Rectangle {
  return {
    ...bounds,
    x: Math.round(Math.min(Math.max(bounds.x, area.x), area.x + Math.max(0, area.width - bounds.width))),
    y: edge === 'top' ? area.y : area.y + Math.max(0, area.height - bounds.height),
  }
}

/** One owner for native window writes; the saved visible bounds also identify the display. */
export function createVerticalEdgeWindow(
  host: EdgeWindowHost,
  onChange: (state: EdgeWindowState) => void,
  onError: (error: unknown) => void,
  animation: EdgeWindowAnimation = {},
) {
  const saved = host.readDock?.()
  let state: EdgeWindowState = { edge: saved?.edge ?? null, collapsed: !!saved, animating: false }
  let anchor: Rectangle | null = saved?.bounds ?? null
  let autoHide = true
  let disposed = false
  let generation = 0
  let queue = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  // A delayed moved event may arrive after the following show/hide has already completed.
  const writtenPositions: Point[] = []
  const now = animation.now ?? (() => performance.now())
  const nextFrame = animation.nextFrame ?? (() => new Promise<number>(resolve => requestAnimationFrame(resolve)))

  function publish(next: EdgeWindowState) {
    state = next
    if (!disposed) onChange(next)
  }

  function clearHideTimer() {
    clearTimeout(timer)
    timer = undefined
  }

  function cancel() {
    clearHideTimer()
    generation++
  }

  function run(task: (current: () => boolean) => Promise<void>) {
    const ticket = generation
    const current = () => !disposed && ticket === generation
    const operation = queue.then(async () => {
      if (current()) await task(current)
    })
    queue = operation.catch((error: unknown) => {
      if (!disposed) onError(error)
    })
    return queue
  }

  async function move(position: Point) {
    writtenPositions.push({ x: position.x, y: position.y })
    if (writtenPositions.length > 128) writtenPositions.shift()
    await host.setPosition({ x: position.x, y: position.y })
  }

  async function animate(from: Rectangle, target: Point, current: () => boolean) {
    const distance = Math.hypot(target.x - from.x, target.y - from.y)
    if (distance === 0) return current()
    // A reversal travels only the remaining distance, starting at the actual native position.
    const duration = (animation.duration ?? EDGE_ANIMATION_DURATION)
      * Math.min(1, distance / Math.max(1, from.height - EDGE_PEEK_HEIGHT))
    const started = now()
    let previous: Point = from
    while (current()) {
      const time = duration > 0 ? await nextFrame() : started
      if (!current()) return false
      const progress = duration > 0 ? Math.min(1, Math.max(0, (time - started) / duration)) : 1
      const eased = 1 - (1 - progress) ** 3
      // Native pixel coordinates use zero rather than JavaScript's rounded -0.
      const position = {
        x: Math.round(from.x + (target.x - from.x) * eased) + 0,
        y: Math.round(from.y + (target.y - from.y) * eased) + 0,
      }
      if (position.x !== previous.x || position.y !== previous.y) {
        await move(position)
        previous = position
      }
      if (!current()) return false
      if (progress === 1) return true
    }
    return false
  }

  function scheduleHide() {
    // Leaving during expansion must not stop the window halfway through its motion.
    clearHideTimer()
    if (!disposed && autoHide) timer = setTimeout(() => { void hide() }, HIDE_DELAY)
  }

  function hide() {
    if (state.collapsed && state.animating) return queue
    cancel()
    return run(async (current) => {
      if (!autoHide || (state.collapsed && !state.animating)) return
      const bounds = await host.getBounds()
      if (!current()) return
      const area = await host.getWorkArea(center(state.animating && anchor ? anchor : bounds))
      if (!current()) return
      const edge = state.animating ? state.edge : findEdge(bounds, area)
      if (!edge) {
        anchor = null
        host.saveDock?.(null)
        publish({ edge: null, collapsed: false, animating: false })
        return
      }
      const cursor = await host.getCursor()
      if (!current() || contains(bounds, cursor)) return
      // Native dragging keeps the cursor inside the window. Also reject a stale
      // position if the window moved while the display/cursor IPC was pending.
      const latest = await host.getBounds()
      if (!current()) return
      if (latest.x !== bounds.x || latest.y !== bounds.y
        || latest.width !== bounds.width || latest.height !== bounds.height) {
        scheduleHide()
        return
      }
      anchor = visibleBounds(state.animating && anchor ? anchor : bounds, area, edge)
      const peek = Math.min(EDGE_PEEK_HEIGHT, bounds.height)
      // The host persists native coordinates, including the hidden position.
      host.saveDock?.({ edge, bounds: anchor })
      publish({ edge, collapsed: true, animating: true })
      try {
        const completed = await animate(bounds, {
          x: anchor.x,
          y: edge === 'top' ? area.y - bounds.height + peek : area.y + area.height - peek,
        }, current)
        if (completed) publish({ edge, collapsed: true, animating: false })
      } catch (error) {
        if (current()) {
          // Keep a partially moved window recoverable on the next mouse enter.
          const actual = await host.getBounds()
          if (current()) {
            const collapsed = actual.x !== bounds.x || actual.y !== bounds.y
            publish({ edge, collapsed, animating: false })
            if (!collapsed) host.saveDock?.(null)
          }
        }
        throw error
      }
    })
  }

  function show() {
    clearHideTimer()
    if (!state.collapsed && state.animating) return queue
    cancel()
    return run(async (current) => {
      if (!state.collapsed || !state.edge || !anchor) return
      // Never choose a monitor from the hidden window's off-screen center.
      const area = await host.getWorkArea(center(anchor))
      if (!current()) return
      const bounds = await host.getBounds()
      if (!current()) return
      anchor = visibleBounds({ ...anchor, width: bounds.width, height: bounds.height }, area, state.edge)
      const edge = state.edge
      publish({ edge, collapsed: false, animating: true })
      try {
        const completed = await animate(bounds, anchor, current)
        if (completed) {
          publish({ edge, collapsed: false, animating: false })
          host.saveDock?.(null)
        }
      } catch (error) {
        if (current()) publish({ edge, collapsed: true, animating: false })
        throw error
      }
    })
  }

  function onMoved(position?: Point) {
    if (position && writtenPositions.some(p => p.x === position.x && p.y === position.y)) {
      return queue
    }
    cancel()
    return run(async (current) => {
      if (!autoHide) return
      const bounds = await host.getBounds()
      if (!current()) return
      const area = await host.getWorkArea(center(bounds))
      if (!current()) return
      const edge = findEdge(bounds, area)
      anchor = edge ? visibleBounds(bounds, area, edge) : null
      host.saveDock?.(null)
      publish({ edge, collapsed: false, animating: false })
      // Keep native dragging in control. Snap only when the pointer has left;
      // no programmatic writes compete with the host's drag handle.
      if (edge) scheduleHide()
    })
  }

  return {
    show,
    hide,
    onMoved,
    scheduleHide,
    setAutoHide(value: boolean) {
      autoHide = value
      if (value && (state.collapsed || state.animating)) {
        return show().then(() => { if (!state.collapsed) return onMoved() })
      }
      return value ? onMoved() : show()
    },
    dispose() {
      disposed = true
      cancel()
    },
  }
}

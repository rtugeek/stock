import { BrowserWindowApi, Channel, DeviceApi, ElectronUtils } from '@widget-js/core'
import { useContextMenu, useIpcListener, useWidgetStorage } from '@widget-js/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createVerticalEdgeWindow, type EdgeWindowDock, type EdgeWindowState } from '@/lib/vertical-edge-window'

const reportError = (error: unknown) => console.error('悬浮窗贴边失败', error)

function readDock(key: string): EdgeWindowDock | null {
  try {
    const dock = JSON.parse(localStorage.getItem(key) ?? 'null') as EdgeWindowDock | null
    const bounds = dock?.bounds
    if (dock && bounds && (dock.edge === 'top' || dock.edge === 'bottom')
      && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
      && bounds.width > 0 && bounds.height > 0) return dock
  } catch (error) {
    reportError(error)
  }
  return null
}

export function useVerticalEdgeWindow(overlap: boolean, storagePrefix: string, widgetId?: string) {
  const enabled = overlap && ElectronUtils.hasElectronApi()
  const [state, setState] = useState<EdgeWindowState>({ edge: null, collapsed: false, animating: false })
  const [autoHide, setAutoHide] = useWidgetStorage(`${storagePrefix}-edge-hide`, true)
  const [alwaysOnTop, setAlwaysOnTop] = useWidgetStorage('overlap_always_top', true)
  const controllerRef = useRef<ReturnType<typeof createVerticalEdgeWindow> | null>(null)
  const hideMenuId = `${storagePrefix.replace(/-/g, '_')}_edge_hide`

  useEffect(() => {
    if (!enabled) return
    const dockKey = `${storagePrefix}-edge-dock-${widgetId}`
    const controller = createVerticalEdgeWindow({
      getBounds: () => BrowserWindowApi.getBounds(),
      getWorkArea: async point => (await DeviceApi.getDisplayNearestPoint(point)).workArea,
      getCursor: () => DeviceApi.getCursorScreenPoint(),
      setPosition: position => BrowserWindowApi.setBounds(position, false),
      readDock: () => readDock(dockKey),
      saveDock: dock => {
        if (dock) localStorage.setItem(dockKey, JSON.stringify(dock))
        else localStorage.removeItem(dockKey)
      },
    }, setState, reportError)
    controllerRef.current = controller
    const enter = () => { void controller.show() }
    const leave = () => controller.scheduleHide()
    document.addEventListener('mouseenter', enter)
    document.addEventListener('mouseleave', leave)
    return () => {
      controller.dispose()
      controllerRef.current = null
      document.removeEventListener('mouseenter', enter)
      document.removeEventListener('mouseleave', leave)
    }
  }, [enabled, storagePrefix, widgetId])

  useEffect(() => {
    void controllerRef.current?.setAutoHide(autoHide)
  }, [enabled, autoHide, storagePrefix, widgetId])

  useEffect(() => {
    if (enabled) void BrowserWindowApi.setAlwaysOnTop(alwaysOnTop).catch(reportError)
  }, [enabled, alwaysOnTop])

  useIpcListener(Channel.BROWSER_WINDOW, useCallback((event: string, position?: { x: number; y: number }) => {
    if (event === BrowserWindowApi.EVENT_MOVED) void controllerRef.current?.onMoved(position)
  }, []))

  const { updateMenu, removeMenu } = useContextMenu({
    menus: [],
    onMenuCheckChanged: (menu, checked) => {
      if (menu.id === 'overlap_always_top') setAlwaysOnTop(checked)
      if (menu.id === hideMenuId) setAutoHide(checked)
    },
  })

  useEffect(() => {
    if (!enabled) return
    updateMenu([{
      id: 'overlap_setting',
      label: '悬浮设置',
      submenu: [
        { id: 'overlap_always_top', label: '置顶', type: 'checkbox', checked: alwaysOnTop },
        { id: hideMenuId, label: '上下贴边隐藏', type: 'checkbox', checked: autoHide },
      ],
    }])
    return () => removeMenu(['overlap_setting'])
  }, [enabled, autoHide, alwaysOnTop, hideMenuId, updateMenu, removeMenu])

  return state
}

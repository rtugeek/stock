import { createHashRouter, Navigate, Outlet, useLocation } from 'react-router-dom'
import { Suspense, useEffect } from 'react'
import { RouteErrorElement } from '@/components/error-boundary'
import { WidgetRoutes } from '@/widgets/widget-router'

function LazyWrapper() {
  const location = useLocation()

  useEffect(() => {
    const isConfigOrLanding =
      location.pathname === '/' || location.pathname.includes('/config/')
    document.body.classList.toggle('app-shell', isConfigOrLanding)
  }, [location.pathname])

  return (
    <Suspense fallback={null}>
      <Outlet />
    </Suspense>
  )
}

export const router = createHashRouter([
  {
    element: <LazyWrapper />,
    errorElement: <RouteErrorElement />,
    children: [
      ...WidgetRoutes,
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

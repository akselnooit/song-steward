import { createHashRouter, Navigate } from 'react-router-dom'
import { Layout } from './components/Layout'
import { ProtectedRoute } from './components/ProtectedRoute'
import { Dashboard } from './screens/Dashboard'
import { Songs } from './screens/Songs'
import { Services } from './screens/Services'
import { Login } from './screens/Login'
import { Invite } from './screens/Invite'
import { Live } from './screens/Live'
import { Event } from './screens/Event'
import { Settings } from './screens/Settings'
import { Moderation } from './screens/Moderation'
import { Proposals } from './screens/Proposals'
import { Choruses } from './screens/Choruses'
import { Connect } from './screens/Connect'
import { Connections } from './screens/Connections'
import { Users } from './screens/Users'
import { ErrorScreen } from './screens/ErrorScreen'

export const router = createHashRouter([
  {
    errorElement: <ErrorScreen />,
    children: [
      { path: '/login', element: <Login /> },
      { path: '/invite/:key', element: <Invite /> },
      { path: '/connect', element: <Connect /> },
      {
        element: <ProtectedRoute />,
        children: [
          {
            path: '/',
            element: <Layout />,
            children: [
              { index: true, element: <Dashboard /> },
              { path: 'songs', element: <Songs /> },
              { path: 'search', element: <Navigate to="/songs" replace /> },
              { path: 'services', element: <Services /> },
            ],
          },
          { path: '/live/:id', element: <Live /> },
          { path: '/event/:key', element: <Event /> },
          { path: '/settings', element: <Settings /> },
          { path: '/moderation', element: <Moderation /> },
          { path: '/tag-proposals', element: <Proposals /> },
          { path: '/choruses', element: <Choruses /> },
          { path: '/connections', element: <Connections /> },
          { path: '/users', element: <Users /> },
        ],
      },
    ],
  },
])

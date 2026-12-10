import { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import api from './services/api.js';

// Layout & Context
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import Layout from './components/common/Layout.jsx';

// Pages
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Announcements from './pages/Announcements.jsx';
import Displays from './pages/Displays.jsx';
import Users from './pages/Users.jsx';
import Settings from './pages/Settings.jsx';
import LiveScreen from './pages/LiveScreen.jsx';

function RequireCapability({ check, children }) {
  const { user } = useAuth();
  if (!user || !check(user)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

const canAccessContent = (u) => Boolean(u?.can_submit || u?.can_publish || (u?.can_manage_users && u?.scope_code === 'ALL'));
const canAccessDisplays = (u) => Boolean(u?.can_manage_displays || (u?.can_manage_users && u?.scope_code === 'ALL'));
const canAccessUsers = (u) => Boolean(u?.can_manage_users);

export default function App() {
  // Refresh the cached session profile so scope/role changes apply without re-login
  useEffect(() => {
    let cancelled = false;
    let saved;
    try {
      saved = localStorage.getItem('campus_user');
    } catch (e) {
      return undefined;
    }
    if (!saved) return undefined;

    api.get('/auth/me')
      .then((res) => {
        if (cancelled || !res?.user) return;
        localStorage.setItem('campus_user', JSON.stringify(res.user));
        window.dispatchEvent(new Event('campus_user_updated'));
      })
      .catch(() => {
        // Keep the cached profile on network errors; server rejects are handled by API calls
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AuthProvider>
      <Routes>
        {/* Public landing page */}
        <Route path="/" element={<Landing />} />

        {/* Physical display screen / live broadcast — no admin layout */}
        <Route path="/live" element={<LiveScreen />} />
        <Route path="/display" element={<Navigate to="/live" replace />} />

        <Route path="/login" element={<Login />} />

        {/* Admin dashboard routes */}
        <Route element={<Layout />}>
          <Route path="dashboard" element={<Dashboard />} />
          <Route
            path="announcements"
            element={
              <RequireCapability check={canAccessContent}>
                <Announcements />
              </RequireCapability>
            }
          />
          <Route
            path="displays"
            element={
              <RequireCapability check={canAccessDisplays}>
                <Displays />
              </RequireCapability>
            }
          />
          <Route
            path="users"
            element={
              <RequireCapability check={canAccessUsers}>
                <Users />
              </RequireCapability>
            }
          />
          <Route path="settings" element={<Settings />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}

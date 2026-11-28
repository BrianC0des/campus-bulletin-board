import { Routes, Route, Navigate } from 'react-router-dom';

// Layout & Context
import { AuthProvider } from './context/AuthContext.jsx';
import Layout from './components/common/Layout.jsx';

// Pages
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Announcements from './pages/Announcements.jsx';
import Displays from './pages/Displays.jsx';
import Users from './pages/Users.jsx';
import DisplayScreen from './pages/DisplayScreen.jsx';
import LiveScreen from './pages/LiveScreen.jsx';

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        {/* Public landing page */}
        <Route path="/" element={<Landing />} />

        {/* Physical display screen — no admin layout */}
        <Route path="/display" element={<DisplayScreen />} />
        <Route path="/live" element={<LiveScreen />} />

        <Route path="/login" element={<Login />} />

        {/* Admin dashboard routes */}
        <Route element={<Layout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/announcements" element={<Announcements />} />
          <Route path="/displays" element={<Displays />} />
          <Route path="/users" element={<Users />} />
        </Route>

        {/* Fallback route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}

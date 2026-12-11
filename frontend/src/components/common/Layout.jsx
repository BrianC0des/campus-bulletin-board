import React, { useEffect, useState } from 'react';
import { Outlet, Navigate, NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Megaphone,
  Monitor,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import PaskilLogo from './PaskilLogo.jsx';
import ConfirmModal from './ConfirmModal.jsx';
import DevMailboxDrawer from './DevMailboxDrawer.jsx';
import ForcePasswordChangeModal from './ForcePasswordChangeModal.jsx';
import NotificationBell from './NotificationBell.jsx';
import ProfileMenu from './ProfileMenu.jsx';

export default function Layout() {
  const { user, logout } = useAuth();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobileNavOpen]);

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isLeadAdmin = (Boolean(user?.can_manage_users) && user?.scope_code === 'ALL');
  const canSeeContent = Boolean(user?.can_submit || user?.can_publish || isLeadAdmin);
  const canSeeDisplays = Boolean(user?.can_manage_displays || isLeadAdmin);
  const canSeeUsers = Boolean(user?.can_manage_users);
  // While a forced password change is pending the backend rejects every data endpoint
  // with 403, so pages must not mount (they would misreport it as "backend unreachable").
  const mustChangePassword = Boolean(user?.must_change_password);

  return (
    <div className="admin-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {mobileNavOpen && (
        <button type="button" className="mobile-nav-backdrop" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)} />
      )}

      <aside id="primary-sidebar" className={`sidebar ${mobileNavOpen ? 'mobile-nav-open' : ''}`}>
        <button type="button" className="mobile-nav-close" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)}>
          <X size={20} />
        </button>
        <div className="system-mark">
          <PaskilLogo />
        </div>

        <nav aria-label="Primary navigation">
          <NavLink
            to="/dashboard"
            onClick={() => setMobileNavOpen(false)}
            className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
          >
            <LayoutDashboard size={15} />
            Dashboard
          </NavLink>
          {canSeeContent && (
            <NavLink
              to="/announcements"
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
            >
              <Megaphone size={15} />
              Content
            </NavLink>
          )}
          {canSeeDisplays && (
            <NavLink
              to="/displays"
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
            >
              <Monitor size={15} />
              Displays
            </NavLink>
          )}
          {canSeeUsers && (
            <NavLink
              to="/users"
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
            >
              <Users size={15} />
              Users
            </NavLink>
          )}
          <NavLink
            to="/settings"
            onClick={() => setMobileNavOpen(false)}
            className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
          >
            <Settings size={15} />
            Settings
          </NavLink>
        </nav>

        <button
          type="button"
          className="sidebar-bottom"
          onClick={() => {
            setMobileNavOpen(false);
            setConfirmLogout(true);
          }}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
        >
          <LogOut size={13} />
          Log out
        </button>
      </aside>

      <div className="admin-workspace">
        {/* One top bar on every page: notifications + account menu */}
        <header className="app-topbar">
          <button
            type="button"
            className="mobile-nav-toggle"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-controls="primary-sidebar"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            <Menu size={20} />
            <span>Menu</span>
          </button>
          {!mustChangePassword && <NotificationBell />}
          <ProfileMenu user={user} onLogout={() => setConfirmLogout(true)} />
        </header>

        <main id="main-content" className="admin-main" tabIndex={-1}>
          {/* Empty page-dark placeholder keeps the dark theme active behind the modal;
              the real page mounts (and fetches fresh data) once the password is changed. */}
          {mustChangePassword ? <div className="page-dark" aria-hidden="true" /> : <Outlet />}
        </main>
      </div>

      <ConfirmModal
        open={confirmLogout}
        title="Log out of PASKIL?"
        description="You will return to the login screen."
        confirmLabel="Log out"
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => {
          setConfirmLogout(false);
          logout();
        }}
      />

      {import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_MAILBOX === 'true' && <DevMailboxDrawer />}
      <ForcePasswordChangeModal />
    </div>
  );
}

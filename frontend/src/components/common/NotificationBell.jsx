import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Megaphone, Users, ArrowRightLeft, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import api from '../../services/api.js';

export default function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState({ pendingNotices: 0, crossUnitRequests: 0, pendingUsers: 0 });
  const rootRef = useRef(null);

  const isLeadAdmin = Boolean(user?.can_manage_users && user?.scope_code === 'ALL');
  const canModerate = Boolean(user?.can_publish || isLeadAdmin);
  const canManageUsers = Boolean(user?.can_manage_users);
  const enabled = Boolean(user && !user.must_change_password && (canModerate || canManageUsers));

  useEffect(() => {
    const closeOnOutside = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const closeOnEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    const load = async () => {
      try {
        const res = await api.get('/auth/notifications/summary');
        if (!cancelled && res) {
          setCounts({
            pendingNotices: Number(res.pendingNotices) || 0,
            crossUnitRequests: Number(res.crossUnitRequests) || 0,
            pendingUsers: Number(res.pendingUsers) || 0,
          });
        }
      } catch {
        // ignore transient polling errors
      }
    };

    load();
    const timer = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, canModerate, canManageUsers]);

  if (!enabled) return null;

  const total = counts.pendingNotices + counts.crossUnitRequests + counts.pendingUsers;

  const items = [
    canModerate && {
      key: 'notices',
      icon: <Megaphone size={14} />,
      label: 'Announcements awaiting approval',
      count: counts.pendingNotices,
      to: '/announcements?status=pending',
    },
    canModerate && {
      key: 'crossunit',
      icon: <ArrowRightLeft size={14} />,
      label: 'Incoming cross-unit publish requests',
      count: counts.crossUnitRequests,
      to: '/announcements?requests=1',
    },
    canManageUsers && {
      key: 'users',
      icon: <Users size={14} />,
      label: 'Pending account registrations',
      count: counts.pendingUsers,
      to: '/users?status=pending',
    },
  ].filter(Boolean);

  const waiting = items.filter((item) => item.count > 0);

  return (
    <div ref={rootRef} className="topbar-menu-root">
      <button
        type="button"
        className={`topbar-icon-btn${open ? ' open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications (${total} pending)`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell size={17} />
        {total > 0 && <span className="topbar-badge">{total > 99 ? '99+' : total}</span>}
      </button>

      {open && (
        <div role="menu" aria-label="Notifications" className="topbar-dropdown notif-dropdown">
          <div className="notif-head">
            <strong>Notifications</strong>
            {total > 0 && <span>{total} waiting</span>}
          </div>
          {waiting.length === 0 ? (
            <div className="notif-empty">
              <CheckCircle2 size={22} />
              <strong>You're all caught up</strong>
              <small>New approvals and sign-up requests will show up here.</small>
            </div>
          ) : (
            waiting.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className="topbar-dropdown-item notif-item"
                onClick={() => {
                  setOpen(false);
                  navigate(item.to);
                }}
              >
                <span className="notif-icon">{item.icon}</span>
                <span className="notif-label">{item.label}</span>
                <span className="notif-count">{item.count}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

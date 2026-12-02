import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Megaphone, Users, ArrowRightLeft } from 'lucide-react';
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
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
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

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <button
        type="button"
        className="wire-button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications (${total} pending)`}
        aria-expanded={open}
        style={{
          position: 'relative',
          padding: '6px 10px',
          minHeight: 34,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <Bell size={15} />
        {total > 0 && (
          <span
            style={{
              background: '#dc2626',
              color: '#ffffff',
              fontSize: 11,
              fontWeight: 700,
              lineHeight: 1,
              padding: '3px 6px',
              borderRadius: 6,
            }}
          >
            {total}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="sketch-box"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 8px)',
            width: 310,
            padding: 12,
            zIndex: 60,
            background: '#fffdf8',
            boxShadow: '0 16px 40px rgba(16, 24, 39, 0.18)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="eyebrow">PENDING APPROVALS</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>
              {total === 0 ? 'All clear' : `${total} waiting`}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  navigate(item.to);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid #e2dfd5',
                  background: item.count > 0 ? '#fefce8' : '#faf8f2',
                  color: '#101827',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {item.icon}
                  {item.label}
                </span>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 6,
                    background: item.count > 0 ? '#dc2626' : '#e2e8f0',
                    color: item.count > 0 ? '#ffffff' : '#475569',
                  }}
                >
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

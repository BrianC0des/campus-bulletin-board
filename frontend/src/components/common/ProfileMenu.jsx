import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Settings } from 'lucide-react';
import { getAccountLabel } from '../users/capabilities.js';

// Account menu in the top bar (GitHub / Vercel / Linear pattern):
// avatar + name opens a dropdown with who you are, Settings, and Log out.
export default function ProfileMenu({ user, onLogout }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  const name = user?.full_name || user?.name || user?.email?.split('@')[0] || 'User';
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const go = (to) => {
    setOpen(false);
    navigate(to);
  };

  return (
    <div ref={rootRef} className="topbar-menu-root">
      <button
        type="button"
        className={`profile-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="profile-avatar" aria-hidden="true">{initials}</span>
        <span className="profile-name">{name}</span>
        <ChevronDown size={14} className="profile-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="topbar-dropdown profile-dropdown" role="menu" aria-label="Account">
          <div className="profile-dropdown-head">
            <span className="profile-avatar lg" aria-hidden="true">{initials}</span>
            <div>
              <strong>{name}</strong>
              <small>{user?.email}</small>
              <span className="profile-role">{getAccountLabel(user)}</span>
            </div>
          </div>
          <div className="topbar-dropdown-sep" />
          <button type="button" role="menuitem" className="topbar-dropdown-item" onClick={() => go('/settings')}>
            <Settings size={15} /> Account &amp; settings
          </button>
          <div className="topbar-dropdown-sep" />
          <button
            type="button"
            role="menuitem"
            className="topbar-dropdown-item danger"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <LogOut size={15} /> Log out
          </button>
        </div>
      )}
    </div>
  );
}

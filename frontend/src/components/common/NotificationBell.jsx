import React, { useState, useEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, Megaphone, Users, ArrowRightLeft, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import api from '../../services/api.js';
import useAnchoredMenuPosition from './useAnchoredMenuPosition.js';

export default function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState({ pendingNotices: 0, crossUnitRequests: 0, pendingUsers: 0 });
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const initialFocusRef = useRef('first');
  const hasFocusedMenuRef = useRef(false);
  const { position: menuPosition, resetPosition } = useAnchoredMenuPosition({
    open,
    triggerRef,
    menuRef,
    preferredWidth: 340,
    maxHeight: 520,
    align: 'end',
  });

  const isLeadAdmin = Boolean(user?.can_manage_users && user?.scope_code === 'ALL');
  const canModerate = Boolean(user?.can_publish || isLeadAdmin);
  const canManageUsers = Boolean(user?.can_manage_users);
  const enabled = Boolean(user && !user.must_change_password && (canModerate || canManageUsers));

  useEffect(() => {
    if (!open) return undefined;

    const closeOnOutside = (event) => {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      hasFocusedMenuRef.current = false;
      return undefined;
    }
    if (!menuPosition || hasFocusedMenuRef.current) return undefined;

    const frame = requestAnimationFrame(() => {
      const items = menuRef.current?.querySelectorAll('[role="menuitem"]');
      const item = initialFocusRef.current === 'last' ? items?.[items.length - 1] : items?.[0];
      (item || menuRef.current)?.focus?.();
      hasFocusedMenuRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, menuPosition]);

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

  const handleTriggerKeyDown = (event) => {
    if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    initialFocusRef.current = event.key === 'ArrowUp' ? 'last' : 'first';
    resetPosition();
    setOpen(true);
  };

  const handleMenuKeyDown = (event) => {
    const menuItems = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') || []);
    if (!menuItems.length) return;

    const currentIndex = menuItems.indexOf(document.activeElement);
    let nextIndex = null;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % menuItems.length;
    if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + menuItems.length) % menuItems.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = menuItems.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      menuItems[nextIndex]?.focus();
    }
  };

  return (
    <div ref={rootRef} className="topbar-menu-root">
      <button
        ref={triggerRef}
        type="button"
        className={`topbar-icon-btn${open ? ' open' : ''}`}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          initialFocusRef.current = 'first';
          resetPosition();
          setOpen(true);
        }}
        onKeyDown={handleTriggerKeyDown}
        aria-label={`Notifications (${total} pending)`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <Bell size={17} />
        {total > 0 && <span className="topbar-badge">{total > 99 ? '99+' : total}</span>}
      </button>

      {open && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Notifications"
          tabIndex={-1}
          className="topbar-dropdown topbar-dropdown-portal notif-dropdown"
          style={{
            position: 'fixed',
            top: menuPosition?.top ?? 0,
            left: menuPosition?.left ?? 12,
            width: menuPosition?.width ?? 340,
            maxHeight: menuPosition?.maxHeight ?? 520,
            zIndex: 2000,
            visibility: menuPosition ? 'visible' : 'hidden',
            pointerEvents: menuPosition ? 'auto' : 'none',
          }}
          onKeyDown={handleMenuKeyDown}
          onBlur={(event) => {
            if (!menuRef.current?.contains(event.relatedTarget) && !rootRef.current?.contains(event.relatedTarget)) {
              setOpen(false);
            }
          }}
        >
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
        </div>,
        document.body,
      )}
    </div>
  );
}

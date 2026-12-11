import React, { useEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Settings } from 'lucide-react';
import { getAccountLabel } from '../users/capabilities.js';
import useAnchoredMenuPosition from './useAnchoredMenuPosition.js';

// Account menu in the top bar (GitHub / Vercel / Linear pattern):
// avatar + name opens a dropdown with who you are, Settings, and Log out.
export default function ProfileMenu({ user, onLogout }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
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
    preferredWidth: 300,
    maxHeight: 520,
    align: 'end',
  });

  const name = user?.full_name || user?.name || user?.email?.split('@')[0] || 'User';
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();

  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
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

  const go = (to) => {
    setOpen(false);
    navigate(to);
  };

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
        className={`profile-trigger${open ? ' open' : ''}`}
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
        aria-label={`Account menu for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <span className="profile-avatar" aria-hidden="true">{initials}</span>
        <span className="profile-name">{name}</span>
        <ChevronDown size={14} className="profile-chevron" aria-hidden="true" />
      </button>

      {open && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          className="topbar-dropdown topbar-dropdown-portal profile-dropdown"
          role="menu"
          aria-label="Account"
          tabIndex={-1}
          style={{
            position: 'fixed',
            top: menuPosition?.top ?? 0,
            left: menuPosition?.left ?? 12,
            width: menuPosition?.width ?? 300,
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
        </div>,
        document.body,
      )}
    </div>
  );
}

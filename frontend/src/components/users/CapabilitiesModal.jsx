import React, { useState, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import PermissionList from './PermissionList.jsx';
import { CAPABILITIES, readCapabilities } from './capabilities.js';

// Mount with key={user.id} so the draft always starts from that user's saved flags.
export default function CapabilitiesModal({
  user,
  unitLabel,
  onChangeUnit,
  onClose,
  onSave,
  readOnly = false,
  saving = false,
  error = '',
}) {
  const titleId = useId();
  const closeRef = useRef(null);
  const [caps, setCaps] = useState(() => readCapabilities(user));

  // Focus the dialog on open and return focus to the trigger on close.
  useEffect(() => {
    const trigger = document.activeElement;
    closeRef.current?.focus();
    return () => trigger?.focus?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  if (!user) return null;

  const saved = readCapabilities(user);
  const isDirty = CAPABILITIES.some(({ key }) => caps[key] !== saved[key]);
  const enabledCount = CAPABILITIES.filter(({ key }) => caps[key]).length;
  const hasCampusWideScope = user.scope_code === 'ALL';

  return (
    <div className="user-modal-wash" onClick={saving ? undefined : onClose}>
      <div
        className="sketch-box confirm-modal perm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div className="perm-heading">
            <div className="eyebrow">PERMISSIONS</div>
            <h2 id={titleId}>{user.full_name || 'Unnamed account'}</h2>
            <div className="perm-email">{user.email}</div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="perm-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="perm-scope">
          <div>
            <div className="perm-group-title">Unit scope</div>
            <div className="perm-scope-value">{unitLabel || 'Unassigned'}</div>
          </div>
          {onChangeUnit && !readOnly && (
            <button
              type="button"
              className="text-action"
              onClick={onChangeUnit}
              disabled={saving || isDirty}
              title={isDirty ? 'Save or cancel your permission changes first' : 'Change unit'}
            >
              Change unit
            </button>
          )}
        </div>

        {!readOnly && (
          <div className="perm-bulk-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginBottom: 8 }}>
            <button
              type="button"
              className="wire-button"
              style={{ padding: '4px 10px', fontSize: 12 }}
              disabled={saving || enabledCount === CAPABILITIES.length}
              onClick={() =>
                setCaps(Object.fromEntries(CAPABILITIES.map(({ key }) => [key, true])))
              }
            >
              Allow all permissions
            </button>
            <button
              type="button"
              className="wire-button"
              style={{ padding: '4px 10px', fontSize: 12 }}
              disabled={saving || enabledCount === 0}
              onClick={() =>
                setCaps(Object.fromEntries(CAPABILITIES.map(({ key }) => [key, false])))
              }
            >
              Revoke all
            </button>
          </div>
        )}

        <div className="perm-list-scroll" role="region" aria-label="Permission settings">
          <PermissionList
            value={caps}
            disabled={readOnly || saving}
            onToggle={(key) => setCaps((prev) => ({ ...prev, [key]: !prev[key] }))}
            onSetGroup={(keys, nextVal) =>
              setCaps((prev) => {
                const patch = { ...prev };
                keys.forEach((k) => {
                  patch[k] = nextVal;
                });
                return patch;
              })}
          />
        </div>

        <p className="perm-note" aria-live="polite">
          {enabledCount} of {CAPABILITIES.length} permissions enabled.
          {hasCampusWideScope && ' For campus-wide accounts, enabling Manage users grants campus admin access.'}
          {readOnly && ' You cannot change your own permissions.'}
        </p>

        {error && (
          <div className="pairing-error" role="alert">
            {error}
          </div>
        )}

        <div className="confirm-actions">
          <button type="button" className="wire-button" onClick={onClose} disabled={saving}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button
              type="button"
              className="wire-button dark"
              disabled={saving || !isDirty}
              onClick={() => onSave(caps)}
            >
              {saving ? 'Saving...' : 'Save permissions'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useState, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import CustomSelect from '../common/CustomSelect.jsx';
import PermissionList from './PermissionList.jsx';
import { CAPABILITIES, readCapabilities } from './capabilities.js';

const sameCaps = (a, b) => CAPABILITIES.every(({ key }) => Boolean(a[key]) === Boolean(b[key]));

// Review a pending sign-up: choose the unit and permissions before the account is activated.
// Mount with key={user.id} so the draft always starts from that user's request.
export default function ApproveUserModal({
  user,
  approver,
  presets,
  unitOptions,
  unitLabel,
  initialUnit,
  canChangeUnit,
  onClose,
  onApprove,
  saving = false,
  error = '',
}) {
  const titleId = useId();
  const presetsTitleId = useId();
  const closeRef = useRef(null);
  const [unit, setUnit] = useState(initialUnit);
  const [caps, setCaps] = useState(() => readCapabilities(user));

  // Focus the dialog on open and return focus to the trigger on close.
  useEffect(() => {
    const trigger = document.activeElement;
    closeRef.current?.focus();
    return () => trigger?.focus?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape' || saving) return;
      // Escape closes an open unit dropdown first, not the whole dialog.
      if (document.querySelector('.custom-select-menu')) return;
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  // Mirrors the server rule: non-campus admins can only grant permissions they hold themselves.
  const lockedKeys = canChangeUnit
    ? []
    : CAPABILITIES.map(({ key }) => key).filter((key) => !approver?.[key]);
  const availablePresets = presets.filter(
    (preset) =>
      (canChangeUnit || !preset.campusWide) && lockedKeys.every((key) => !preset.caps[key])
  );
  const activePreset = availablePresets.find(
    (preset) => sameCaps(preset.caps, caps) && (!preset.campusWide || unit === 'ALL')
  )?.id;

  const isCampusAdminGrant = unit === 'ALL' && caps.can_manage_users;
  const needsOrganization = activePreset === 'author' && !user.organization_id;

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
            <div className="eyebrow">APPROVE ACCOUNT</div>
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

        <div className="perm-list-scroll" role="region" aria-label="Unit and permissions">
          <div className="approve-field">
            <div className="perm-group-title">Unit</div>
            {canChangeUnit ? (
              <CustomSelect
                className="field"
                value={unit}
                onChange={setUnit}
                ariaLabel="Select unit"
                options={unitOptions}
                disabled={saving}
              />
            ) : (
              <div className="perm-scope-value">{unitLabel || 'Unassigned'}</div>
            )}
          </div>

          {availablePresets.length > 0 && (
            <div className="approve-field">
              <div className="perm-group-title" id={presetsTitleId}>Account type</div>
              <div className="account-type-grid" role="group" aria-labelledby={presetsTitleId}>
                {availablePresets.map(({ id, label, desc, approveDesc, Icon, caps: presetCaps, campusWide }) => (
                  <button
                    key={id}
                    type="button"
                    className="account-type"
                    aria-pressed={activePreset === id}
                    disabled={saving}
                    onClick={() => {
                      setCaps({ ...presetCaps });
                      if (campusWide) setUnit('ALL');
                      // Leaving Campus Admin: do not silently keep campus-wide reach.
                      else if (unit === 'ALL' && initialUnit !== 'ALL') setUnit(initialUnit);
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className="account-type-label">{label}</span>
                    <span className="account-type-desc">{approveDesc || desc}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <PermissionList
            value={caps}
            disabled={saving}
            lockedKeys={lockedKeys}
            onToggle={(key) => setCaps((prev) => ({ ...prev, [key]: !prev[key] }))}
          />
        </div>

        {(isCampusAdminGrant || needsOrganization) && (
          <p className="perm-note" aria-live="polite">
            {isCampusAdminGrant
              ? 'This gives full Campus Admin access across every unit.'
              : 'No student organization is linked, so their posts go to admins for approval and no adviser email is sent.'}
          </p>
        )}

        {error && (
          <div className="pairing-error" role="alert">
            {error}
          </div>
        )}

        <div className="confirm-actions">
          <button type="button" className="wire-button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className="wire-button dark"
            disabled={saving || !unit}
            onClick={() => onApprove({ unit, caps })}
          >
            {saving ? 'Approving...' : 'Approve'}
          </button>
        </div>
      </div>
    </div>
  );
}

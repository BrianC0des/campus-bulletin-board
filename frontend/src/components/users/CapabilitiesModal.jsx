import React, { useState, useEffect, useId } from 'react';

const PRESETS = [
  {
    id: 'author',
    name: 'Student Author',
    caps: {
      can_submit: true,
      can_publish: false,
      can_manage_displays: false,
      can_manage_users: false,
      can_manage_facebook: false,
    },
  },
  {
    id: 'tech',
    name: 'Hardware Tech',
    caps: {
      can_submit: false,
      can_publish: false,
      can_manage_displays: true,
      can_manage_users: false,
      can_manage_facebook: false,
    },
  },
  {
    id: 'moderator',
    name: 'Unit Moderator',
    caps: {
      can_submit: true,
      can_publish: true,
      can_manage_displays: true,
      can_manage_users: false,
      can_manage_facebook: false,
    },
  },
  {
    id: 'admin',
    name: 'Full Admin',
    caps: {
      can_submit: true,
      can_publish: true,
      can_manage_displays: true,
      can_manage_users: true,
      can_manage_facebook: true,
    },
  },
];

const CAPABILITY_GROUPS = [
  {
    title: 'Content & Broadcasting',
    items: [
      {
        key: 'can_submit',
        title: 'Author & Submit Content',
        desc: 'Can design and submit announcements to moderation queue',
      },
      {
        key: 'can_publish',
        title: 'Publish & Moderate Live',
        desc: 'Can approve and broadcast slides directly to screen displays',
      },
    ],
  },
  {
    title: 'Infrastructure & Governance',
    items: [
      {
        key: 'can_manage_displays',
        title: 'Manage Displays & Kiosks',
        desc: 'Can pair hardware via QR/PIN, rename screens, and assign channels',
      },
      {
        key: 'can_manage_users',
        title: 'Manage Users & Onboarding',
        desc: 'Can approve accounts, assign colleges, and grant permissions',
      },
      {
        key: 'can_manage_facebook',
        title: 'Facebook Meta Syndication',
        desc: 'Can link institutional Facebook Page and cross-broadcast notices',
      },
    ],
  },
];

function getInitials(name, email) {
  if (name && name.trim()) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (email) return email.slice(0, 2).toUpperCase();
  return 'U';
}

function matchesPreset(currentCaps, presetCaps) {
  return (
    Boolean(currentCaps.can_submit) === Boolean(presetCaps.can_submit) &&
    Boolean(currentCaps.can_publish) === Boolean(presetCaps.can_publish) &&
    Boolean(currentCaps.can_manage_displays) === Boolean(presetCaps.can_manage_displays) &&
    Boolean(currentCaps.can_manage_users) === Boolean(presetCaps.can_manage_users) &&
    Boolean(currentCaps.can_manage_facebook) === Boolean(presetCaps.can_manage_facebook)
  );
}

export default function CapabilitiesModal({
  user,
  onClose,
  onSave,
  saving = false,
  error = '',
}) {
  const titleId = useId();
  const [caps, setCaps] = useState({
    can_submit: false,
    can_publish: false,
    can_manage_displays: false,
    can_manage_users: false,
    can_manage_facebook: false,
  });

  useEffect(() => {
    if (user) {
      setCaps({
        can_submit: Boolean(user.can_submit),
        can_publish: Boolean(user.can_publish),
        can_manage_displays: Boolean(user.can_manage_displays),
        can_manage_users: Boolean(user.can_manage_users),
        can_manage_facebook: Boolean(user.can_manage_facebook),
      });
    }
  }, [user]);

  if (!user) return null;

  const activeCount = Object.values(caps).filter(Boolean).length;
  const activePreset = PRESETS.find((p) => matchesPreset(caps, p.caps));
  const initials = getInitials(user.full_name, user.email);

  const toggleCap = (key) => {
    setCaps((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyPreset = (preset) => {
    setCaps({ ...preset.caps });
  };

  const handleSave = () => {
    onSave(caps);
  };

  return (
    <div className="user-modal-wash" onClick={onClose}>
      <div
        className="sketch-box confirm-modal perm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head" style={{ marginBottom: 4 }}>
          <div>
            <div className="eyebrow">ACCESS CONTROL • CAPABILITIES</div>
            <h3 id={titleId} style={{ margin: '4px 0 0' }}>Institutional Permissions</h3>
          </div>
          <button type="button" className="text-action" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>

        {/* User Identity Banner */}
        <div className="perm-user-card">
          <div className="perm-user-profile">
            <div className="perm-avatar" aria-hidden="true">{initials}</div>
            <div className="perm-meta">
              <div className="perm-name">{user.full_name || 'Unnamed Account'}</div>
              <div className="perm-email">{user.email}</div>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
            <span className="perm-pill-badge">{user.scope_code || user.college || 'CAMPUS-WIDE'}</span>
            <span className="perm-pill-badge active-count">
              {activeCount} of 5 Active
            </span>
          </div>
        </div>

        {/* Quick Role Presets */}
        <div className="perm-presets">
          <span className="perm-preset-label">Role Archetype Presets</span>
          <div className="perm-preset-bar" role="group" aria-label="Role Archetype Presets">
            {PRESETS.map((preset) => {
              const isSelected = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`perm-preset-chip ${isSelected ? 'active' : ''}`}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.name}
                </button>
              );
            })}
            {!activePreset && (
              <span className="perm-preset-chip active" style={{ opacity: 0.9 }}>
                Custom Preset
              </span>
            )}
          </div>
        </div>

        {/* Categorized Capability Groups */}
        {CAPABILITY_GROUPS.map((group) => (
          <div key={group.title} className="perm-group">
            <div className="perm-group-header">{group.title}</div>
            {group.items.map((item) => {
              const isChecked = Boolean(caps[item.key]);
              return (
                <div
                  key={item.key}
                  className={`perm-row ${isChecked ? 'is-active' : ''}`}
                  onClick={() => toggleCap(item.key)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      toggleCap(item.key);
                    }
                  }}
                >
                  <div className="perm-row-body">
                    <div className="perm-row-title">{item.title}</div>
                    <div className="perm-row-desc">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isChecked}
                    aria-label={`Toggle ${item.title}`}
                    className="ios-switch"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCap(item.key);
                    }}
                  >
                    <span className="ios-switch-thumb" />
                  </button>
                </div>
              );
            })}
          </div>
        ))}

        {error && (
          <div className="pairing-error" role="alert" style={{ margin: '12px 0' }}>
            {error}
          </div>
        )}

        <div className="confirm-actions" style={{ marginTop: 20 }}>
          <button type="button" className="wire-button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className="wire-button dark"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? 'Saving...' : 'Save Permissions'}
          </button>
        </div>
      </div>
    </div>
  );
}

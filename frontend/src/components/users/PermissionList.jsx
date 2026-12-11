import React, { useId } from 'react';
import { CAPABILITY_GROUPS } from './capabilities.js';

// Flat list of permission switches, shared by the permissions modal and the add-user wizard.
// Each row is one control, so it has a single focus stop and a full-width hit area.
export default function PermissionList({ value, onToggle, onSetGroup, disabled = false, lockedKeys = [] }) {
  const baseId = useId();

  return (
    <div className="perm-list">
      {CAPABILITY_GROUPS.map((group) => {
        const allEnabled = group.items.every((item) => Boolean(value[item.key]));
        return (
          <div
            key={group.title}
            className="perm-group"
            role="group"
            aria-labelledby={`${baseId}-${group.title}`}
            style={{
              paddingTop: 10,
              borderTop: '1px solid #e6e3d8',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 6,
              }}
            >
              <div id={`${baseId}-${group.title}`} className="perm-group-title" style={{ marginBottom: 0 }}>
                {group.title}
              </div>
              {onSetGroup && !disabled && (
                <button
                  type="button"
                  className="text-action"
                  style={{ fontSize: 11, fontWeight: 700 }}
                  onClick={() => onSetGroup(group.items.map((i) => i.key), !allEnabled)}
                >
                  {allEnabled ? `Clear ${group.title}` : `Allow all ${group.title}`}
                </button>
              )}
            </div>
            {group.items.map((item) => {
              const checked = Boolean(value[item.key]);
              const labelId = `${baseId}-${item.key}-label`;
              const descId = `${baseId}-${item.key}-desc`;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  aria-labelledby={labelId}
                  aria-describedby={descId}
                  className="perm-row"
                  disabled={disabled || lockedKeys.includes(item.key)}
                  onClick={() => onToggle(item.key)}
                >
                  <span className="perm-row-text">
                    <span id={labelId} className="perm-row-title">{item.label}</span>
                    <span id={descId} className="perm-row-desc">{item.desc}</span>
                  </span>
                  <span className="perm-switch" aria-hidden="true">
                    <span className="perm-switch-thumb" />
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

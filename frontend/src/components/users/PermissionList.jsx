import React, { useId } from 'react';
import { CAPABILITY_GROUPS } from './capabilities.js';

// Flat list of permission switches, shared by the permissions modal and the add-user wizard.
// Each row is one control, so it has a single focus stop and a full-width hit area.
export default function PermissionList({ value, onToggle, disabled = false }) {
  const baseId = useId();

  return (
    <div className="perm-list">
      {CAPABILITY_GROUPS.map((group) => (
        <div
          key={group.title}
          className="perm-group"
          role="group"
          aria-labelledby={`${baseId}-${group.title}`}
        >
          <div id={`${baseId}-${group.title}`} className="perm-group-title">
            {group.title}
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
                disabled={disabled}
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
      ))}
    </div>
  );
}

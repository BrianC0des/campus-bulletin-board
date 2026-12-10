import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

// Strength rules used by isPasswordStrong(); the UI shows them as one helper line.
export const PASSWORD_RULES = [
  { id: 'len', test: (v) => v.length >= 8 },
  { id: 'upper', test: (v) => /[A-Z]/.test(v) },
  { id: 'lower', test: (v) => /[a-z]/.test(v) },
  { id: 'num', test: (v) => /[0-9]/.test(v) },
  { id: 'sym', test: (v) => /[^A-Za-z0-9]/.test(v) },
];

export const PASSWORD_HINT = 'Use 8 or more characters with a mix of upper and lowercase letters, numbers & symbols';

export function isPasswordStrong(value) {
  const pw = typeof value === 'string' ? value.trim() : '';
  return PASSWORD_RULES.every((rule) => rule.test(pw));
}

export default function PasswordInput({
  value,
  onChange,
  placeholder = 'Enter password',
  required = false,
  disabled = false,
  showRequirements = false,
  autoComplete,
  id,
}) {
  const [visible, setVisible] = useState(false);
  const current = typeof value === 'string' ? value : '';

  return (
    <div>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <input
          id={id}
          className="field"
          type={visible ? 'text' : 'password'}
          value={current}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          autoComplete={autoComplete}
          style={{ paddingRight: 40, width: '100%' }}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          title={visible ? 'Hide password' : 'Show password'}
          style={{
            position: 'absolute',
            right: 8,
            top: '50%',
            transform: 'translateY(-50%)',
            background: 'transparent',
            border: 'none',
            padding: 4,
            cursor: 'pointer',
            color: 'var(--ink-muted, #64748b)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>

      {showRequirements && (
        // Plain helper text under the field (colour set in modals.css for light/dark themes).
        <div className="pw-requirements">{PASSWORD_HINT}</div>
      )}
    </div>
  );
}

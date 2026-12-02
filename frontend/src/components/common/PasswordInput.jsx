import React, { useState } from 'react';
import { Eye, EyeOff, Check, Circle } from 'lucide-react';

export const PASSWORD_RULES = [
  { id: 'len', label: 'At least 8 characters', test: (v) => v.length >= 8 },
  { id: 'upper', label: 'One uppercase letter (A-Z)', test: (v) => /[A-Z]/.test(v) },
  { id: 'lower', label: 'One lowercase letter (a-z)', test: (v) => /[a-z]/.test(v) },
  { id: 'num', label: 'One number (0-9)', test: (v) => /[0-9]/.test(v) },
  { id: 'sym', label: 'One symbol (!@#$%^&*)', test: (v) => /[^A-Za-z0-9]/.test(v) },
];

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
        <ul
          aria-label="Password requirements"
          style={{
            listStyle: 'none',
            margin: '8px 0 0',
            padding: '8px 10px',
            background: '#faf8f2',
            border: '1px solid #e2dfd5',
            borderRadius: 8,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '4px 10px',
            fontSize: 11,
          }}
        >
          {PASSWORD_RULES.map((rule) => {
            const ok = rule.test(current);
            return (
              <li
                key={rule.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  color: ok ? '#15803d' : '#64748b',
                  fontWeight: ok ? 600 : 500,
                }}
              >
                {ok ? <Check size={12} /> : <Circle size={10} />}
                <span>{rule.label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

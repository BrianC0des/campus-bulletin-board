import React from 'react';
import { Minus, Plus } from 'lucide-react';

// Number input with themed − / + buttons (replaces the unstyled native spin arrows,
// which are hidden app-wide in standard.css). Arrow keys still step the value.
export default function NumberStepper({ id, value, onChange, min, max, step = 1, ariaLabel }) {
  const current = Number(value);
  const clamp = (n) => {
    let next = n;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };
  const bump = (dir) => {
    const base = Number.isFinite(current) && value !== '' ? current : (min ?? 0);
    onChange(String(clamp(base + dir * step)));
  };

  return (
    <div className="number-stepper">
      <button
        type="button"
        className="number-stepper-btn"
        onClick={() => bump(-1)}
        disabled={min !== undefined && Number.isFinite(current) && current <= min}
        aria-label="Decrease"
        tabIndex={-1}
      >
        <Minus size={14} />
      </button>
      <input
        id={id}
        className="field"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="number-stepper-btn"
        onClick={() => bump(1)}
        disabled={max !== undefined && Number.isFinite(current) && current >= max}
        aria-label="Increase"
        tabIndex={-1}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

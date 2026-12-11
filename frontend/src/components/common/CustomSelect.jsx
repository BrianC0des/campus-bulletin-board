import React, { useState, useRef, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';

export default function CustomSelect({ value, onChange, options, className = '', ariaLabel, disabled = false, id }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [menuPosition, setMenuPosition] = useState(null);
  const [isDarkTheme, setIsDarkTheme] = useState(false);
  const optionRefs = useRef([]);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const optionId = (idx) => `${baseId}-option-${idx}`;
  const selectedOption = options.find((option) => option.value === value);
  const selectedLabel = selectedOption?.label ?? value;
  const triggerLabel = selectedOption?.shortLabel ?? selectedLabel;

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (
        !rootRef.current?.contains(event.target) &&
        !menuRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', closeOnEscape);

    const updateMenuPosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const viewportPadding = 12;
      const gap = 6;
      const desiredHeight = Math.min(230, options.length * 38 + 10);
      const spaceBelow = window.innerHeight - rect.bottom - viewportPadding - gap;
      const spaceAbove = rect.top - viewportPadding - gap;
      const opensAbove = spaceBelow < Math.min(desiredHeight, 170) && spaceAbove > spaceBelow;
      const availableHeight = Math.max(48, opensAbove ? spaceAbove : spaceBelow);
      const menuHeight = Math.min(desiredHeight, availableHeight);
      const width = Math.min(Math.max(rect.width, 190), window.innerWidth - viewportPadding * 2);
      const left = Math.max(viewportPadding, Math.min(rect.left, window.innerWidth - width - viewportPadding));
      const top = opensAbove ? Math.max(viewportPadding, rect.top - menuHeight - gap) : rect.bottom + gap;

      setMenuPosition({ top, left, width, maxHeight: menuHeight });
    };

    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    document.addEventListener('scroll', updateMenuPosition, true);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', updateMenuPosition);
      document.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [open, options.length]);

  // Highlight the selected option at the moment the list is opened (event-driven, not an effect).
  const openList = () => {
    setActiveIndex(Math.max(0, options.findIndex((o) => o.value === value)));
    setMenuPosition(null);
    setIsDarkTheme(Boolean(rootRef.current?.closest('.page-dark, .dashboard-dark')));
    setOpen(true);
  };

  useEffect(() => {
    if (open) {
      const idx = Math.max(0, options.findIndex((o) => o.value === value));
      requestAnimationFrame(() => optionRefs.current[idx]?.focus());
    }
  }, [open, options, value]);

  const handleTriggerKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openList();
    }
  };

  const handleMenuKeyDown = (e) => {
    if (e.key === 'Tab') {
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % options.length;
      setActiveIndex(next);
      optionRefs.current[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (activeIndex - 1 + options.length) % options.length;
      setActiveIndex(prev);
      optionRefs.current[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
      optionRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = options.length - 1;
      setActiveIndex(last);
      optionRefs.current[last]?.focus();
    }
  };

  return (
    <div className={`custom-select ${className}`} ref={rootRef}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="custom-select-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => {
          if (disabled) return;
          if (open) setOpen(false);
          else openList();
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span>{triggerLabel}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && menuPosition && createPortal(
        <div
          ref={menuRef}
          id={listboxId}
          className={`custom-select-menu${isDarkTheme ? ' custom-select-menu-dark' : ''}`}
          style={{
            position: 'fixed',
            top: menuPosition.top,
            left: menuPosition.left,
            width: menuPosition.width,
            minWidth: 0,
            '--custom-select-menu-max-height': `${menuPosition.maxHeight}px`,
            zIndex: 2000,
          }}
          role="listbox"
          aria-label={ariaLabel}
          aria-activedescendant={optionId(activeIndex)}
          onKeyDown={handleMenuKeyDown}
        >
          {options.map((option, idx) => (
            <button
              ref={(el) => {
                optionRefs.current[idx] = el;
              }}
              id={optionId(idx)}
              type="button"
              role="option"
              aria-selected={value === option.value}
              className={value === option.value ? 'selected' : ''}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
                triggerRef.current?.focus();
              }}
              key={option.value}
            >
              <span>{option.label}</span>
              {value === option.value && (
                <svg className="button-icon" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="m4 10.5 3.5 3.5L16 5.5" />
                </svg>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

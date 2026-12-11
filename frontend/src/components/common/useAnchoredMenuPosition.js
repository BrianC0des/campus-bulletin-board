import { useCallback, useEffect, useState } from 'react';

export default function useAnchoredMenuPosition({
  open,
  triggerRef,
  menuRef,
  preferredWidth,
  maxHeight = 520,
  align = 'end',
}) {
  const [position, setPosition] = useState(null);
  const resetPosition = useCallback(() => setPosition(null), []);

  useEffect(() => {
    if (!open) return undefined;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const viewportPadding = 12;
      const gap = 8;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const width = Math.min(preferredWidth, viewportWidth - viewportPadding * 2);
      const menu = menuRef.current;
      // scrollHeight excludes borders, but max-height is border-box: add them back.
      const contentHeight = menu ? menu.scrollHeight + menu.offsetHeight - menu.clientHeight : maxHeight;
      const desiredHeight = Math.min(maxHeight, contentHeight);
      const spaceBelow = viewportHeight - rect.bottom - viewportPadding - gap;
      const spaceAbove = rect.top - viewportPadding - gap;
      const opensAbove =
        spaceBelow < Math.min(desiredHeight, 180) && spaceAbove > spaceBelow;
      const availableHeight = Math.max(
        80,
        Math.min(viewportHeight - viewportPadding * 2, opensAbove ? spaceAbove : spaceBelow),
      );
      const height = Math.min(desiredHeight, availableHeight);
      const anchorLeft = align === 'end' ? rect.right - width : rect.left;
      const left = Math.max(
        viewportPadding,
        Math.min(anchorLeft, viewportWidth - width - viewportPadding),
      );
      const top = opensAbove
        ? Math.max(viewportPadding, rect.top - height - gap)
        : Math.min(rect.bottom + gap, viewportHeight - height - viewportPadding);

      setPosition((previous) => {
        if (
          previous &&
          Math.abs(previous.top - top) < 0.5 &&
          Math.abs(previous.left - left) < 0.5 &&
          Math.abs(previous.width - width) < 0.5 &&
          Math.abs(previous.maxHeight - height) < 0.5
        ) {
          return previous;
        }

        return { top, left, width, maxHeight: height };
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    document.addEventListener('scroll', updatePosition, true);

    const observer =
      typeof ResizeObserver !== 'undefined' && menuRef.current
        ? new ResizeObserver(updatePosition)
        : null;
    if (observer && menuRef.current) observer.observe(menuRef.current);

    return () => {
      window.removeEventListener('resize', updatePosition);
      document.removeEventListener('scroll', updatePosition, true);
      observer?.disconnect();
    };
  }, [open, triggerRef, menuRef, preferredWidth, maxHeight, align]);

  return { position: open ? position : null, resetPosition };
}

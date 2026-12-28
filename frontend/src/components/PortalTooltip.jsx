import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './PortalTooltip.css';

/**
 * Viewport-safe Tooltip rendered in document.body via createPortal so it is
 * never clipped by overflow: hidden / auto ancestors (e.g. collapsed sidebar).
 */
export default function PortalTooltip({
  label,
  sublabel = null,
  side = 'right',
  disabled = false,
  delay = 180,
  children,
  className = '',
}) {
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, placement: side });
  const anchorRef = useRef(null);
  const timerRef = useRef(null);

  const updatePosition = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let placement = side;
    let top = rect.top + rect.height / 2;
    let left = rect.right + gap;

    if (side === 'right' && rect.right + 190 > vw) placement = 'left';
    if (side === 'left' && rect.left - 190 < 0) placement = 'right';
    if (side === 'top' && rect.top < 48) placement = 'bottom';
    if (side === 'bottom' && rect.bottom + 48 > vh) placement = 'top';

    if (placement === 'right') {
      top = Math.min(Math.max(rect.top + rect.height / 2, 20), vh - 20);
      left = Math.min(rect.right + gap, vw - 12);
    } else if (placement === 'left') {
      top = Math.min(Math.max(rect.top + rect.height / 2, 20), vh - 20);
      left = Math.max(rect.left - gap, 12);
    } else if (placement === 'top') {
      top = Math.max(rect.top - gap, 12);
      left = Math.min(Math.max(rect.left + rect.width / 2, 24), vw - 24);
    } else {
      top = Math.min(rect.bottom + gap, vh - 12);
      left = Math.min(Math.max(rect.left + rect.width / 2, 24), vw - 24);
    }

    setCoords({ top, left, placement });
  }, [side]);

  const show = () => {
    if (disabled || !label) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      updatePosition();
      setVisible(true);
    }, delay);
  };

  const hide = () => {
    clearTimeout(timerRef.current);
    setVisible(false);
  };

  useEffect(() => {
    if (!visible) return undefined;
    const onScrollOrResize = () => setVisible(false);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [visible]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  useEffect(() => {
    if (disabled && visible) setVisible(false);
  }, [disabled, visible]);

  return (
    <span
      ref={anchorRef}
      className={`portal-tooltip-anchor ${className}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {visible &&
        !disabled &&
        label &&
        createPortal(
          <div
            role="tooltip"
            className={`portal-tooltip portal-tooltip--${coords.placement}`}
            style={{ top: coords.top, left: coords.left }}
          >
            <span className="portal-tooltip__label">{label}</span>
            {sublabel && <span className="portal-tooltip__sub">{sublabel}</span>}
          </div>,
          document.body
        )}
    </span>
  );
}

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { IconMoreVertical } from './Icons';
import './ActionMenu.css';

/**
 * Portal-based "..." overflow action menu.
 * Never clipped by overflow:hidden/auto tables or cards; closes on Escape & outside click.
 */
export default function ActionMenu({
  items = [],
  trigger = null,
  align = 'right',
  ariaLabel = 'İşlemler menüsü',
  className = '',
  buttonClassName = '',
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const visibleItems = items.filter((item) => item && !item.hidden);

  const reposition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 210;
    const estimatedHeight = Math.min(visibleItems.length * 36 + 16, 320);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = align === 'left' ? rect.left : rect.right - menuWidth;
    left = Math.max(8, Math.min(left, vw - menuWidth - 8));

    let top = rect.bottom + 6;
    if (top + estimatedHeight > vh - 8 && rect.top - estimatedHeight - 6 > 8) {
      top = rect.top - estimatedHeight - 6;
    }

    setCoords({ top, left });
  }, [align, visibleItems.length]);

  useEffect(() => {
    if (!open) return undefined;
    reposition();
    const handleOutside = (e) => {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScroll = (e) => {
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, reposition]);

  if (visibleItems.length === 0) return null;

  const toggle = (e) => {
    e.stopPropagation();
    setOpen((prev) => !prev);
  };

  return (
    <span className={`action-menu-wrap ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        className={buttonClassName || `icon-btn action-menu-trigger ${open ? 'open' : ''}`}
        onClick={toggle}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={ariaLabel}
      >
        {trigger || <IconMoreVertical width={16} height={16} />}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="action-menu-portal"
            role="menu"
            style={{ top: coords.top, left: coords.left }}
            onClick={(e) => e.stopPropagation()}
          >
            {visibleItems.map((item, idx) => {
              if (item.divider) {
                return <div key={`div-${idx}`} className="action-menu-divider" role="separator" />;
              }
              return (
                <button
                  key={item.key || item.label || idx}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className={`action-menu-item ${item.danger ? 'danger' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    if (typeof item.onClick === 'function') item.onClick();
                  }}
                >
                  {item.icon && <span className="action-menu-icon">{item.icon}</span>}
                  <span className="action-menu-label">{item.label}</span>
                  {item.badge && <span className="action-menu-badge tabular-nums">{item.badge}</span>}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </span>
  );
}

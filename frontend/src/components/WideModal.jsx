import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from './Icons';
import './WideModal.css';

export default function WideModal({
  isOpen,
  title,
  subtitle,
  icon,
  error,
  footer,
  onClose,
  onSubmit,
  size = 'wide',
  className = '',
  children,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const dialogClasses = [
    'wide-modal-dialog',
    size === 'compact' ? 'wide-modal-dialog--compact' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <div
      className="wide-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div
        className={dialogClasses}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Diyalog penceresi'}
      >
        <div className="wide-modal-header">
          <div className="wide-modal-header-main">
            {icon && <div className="wide-modal-icon">{icon}</div>}
            <div className="wide-modal-titles">
              <h2 className="wide-modal-title">{title}</h2>
              {subtitle && <p className="wide-modal-subtitle">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            className="wide-modal-close"
            onClick={onClose}
            aria-label="Kapat"
            title="Kapat"
          >
            <IconClose width={18} height={18} />
          </button>
        </div>

        {onSubmit ? (
          <form className="wide-modal-form" onSubmit={onSubmit} noValidate>
            <div className="wide-modal-body">
              {error && (
                <div className="wide-modal-error" role="alert">
                  {error}
                </div>
              )}
              {children}
            </div>
            {footer && <div className="wide-modal-footer">{footer}</div>}
          </form>
        ) : (
          <>
            <div className="wide-modal-body">
              {error && (
                <div className="wide-modal-error" role="alert">
                  {error}
                </div>
              )}
              {children}
            </div>
            {footer && <div className="wide-modal-footer">{footer}</div>}
          </>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}

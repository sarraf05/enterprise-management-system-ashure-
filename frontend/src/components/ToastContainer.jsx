import React from 'react';
import { useToast } from '../context/ToastContext';
import { IconCheck, IconAlert, IconClose, IconInfo } from './Icons';
import './Toast.css';

const TOAST_META = {
  success: { cls: 'is-success', Icon: IconCheck },
  info: { cls: 'is-info', Icon: IconInfo },
  warning: { cls: 'is-warning', Icon: IconAlert },
  error: { cls: 'is-error', Icon: IconAlert },
};

export default function ToastContainer() {
  const { toasts, dismissToast } = useToast();
  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="ash-toast-stack" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => {
        const meta = TOAST_META[toast.type] || TOAST_META.info;
        const Icon = meta.Icon;
        return (
          <div
            key={toast.id}
            className={`ash-toast ${meta.cls}`}
            role={toast.type === 'error' ? 'alert' : 'status'}
          >
            <span className="ash-toast-icon" aria-hidden="true">
              <Icon width={16} height={16} />
            </span>
            <div className="ash-toast-body">
              {toast.title && <strong className="ash-toast-title">{toast.title}</strong>}
              {toast.message && <span className="ash-toast-msg">{toast.message}</span>}
            </div>
            <button
              type="button"
              className="ash-toast-close"
              onClick={() => dismissToast(toast.id)}
              aria-label="Bildirimi kapat"
            >
              <IconClose width={14} height={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

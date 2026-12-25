import React, { createContext, useContext, useState, useCallback, useRef } from 'react';

const ToastContext = createContext(null);

const DEFAULT_DURATION_MS = 4200;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ type = 'info', title = '', message = '', duration = DEFAULT_DURATION_MS } = {}) => {
      const cleanMessage = typeof message === 'string' ? message.trim() : '';
      if (!cleanMessage && !title) return null;
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry = { id, type, title, message: cleanMessage };
      setToasts((prev) => [...prev.slice(-3), entry]);
      if (duration > 0) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, duration);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismissToast]
  );

  const api = {
    toasts,
    showToast,
    dismissToast,
    success: (message, title = 'Başarılı') => showToast({ type: 'success', title, message }),
    info: (message, title = 'Bilgi') => showToast({ type: 'info', title, message }),
    warning: (message, title = 'Uyarı') => showToast({ type: 'warning', title, message }),
    error: (message, title = 'Hata') => showToast({ type: 'error', title, message, duration: 5500 }),
  };

  return <ToastContext.Provider value={api}>{children}</ToastContext.Provider>;
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  return {
    toasts: [],
    showToast: () => null,
    dismissToast: () => {},
    success: () => null,
    info: () => null,
    warning: () => null,
    error: () => null,
  };
}

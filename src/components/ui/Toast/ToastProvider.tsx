'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
  type ReactElement,
} from 'react';
import styles from './Toast.module.scss';
import { Button } from '../Button/Button';
import { CloseButton } from '../CloseButton/CloseButton';
import { haptic } from '@/lib/pwa/haptics';
import { IconTile, type IconTileTone } from '../IconTile/IconTile';
import { UiIcon } from '../UiIcon/UiIcon';

type ToastType = 'success' | 'error' | 'info';

export interface ToastOptions {
  /** A button inside the toast; clicking it does not dismiss the toast (the caller decides). */
  action?: { label: string; onClick: () => void };
  /** No auto-dismiss and no countdown bar: stays until the action ran the page away or the user closes it. */
  sticky?: boolean;
}

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  duration: number;
  visible: boolean;
  exiting: boolean;
  action?: ToastOptions['action'];
  sticky: boolean;
}

interface ToastContextValue {
  toast: (type: ToastType, message: string, duration?: number, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const ANIMATION_DURATION = 300;
const DEFAULT_DURATION = 4000;

let nextId = 0;

function getIcon(type: ToastType): ReactElement {
  if (type === 'success') return <UiIcon name="tick" strokeWidth={2.5} />;
  if (type === 'error') return <UiIcon name="closeLines" strokeWidth={2.5} />;
  return <UiIcon name="alertCircle" strokeWidth={2.5} />;
}

const iconToneMap: Record<ToastType, IconTileTone> = {
  success: 'success',
  error: 'danger',
  info: 'accent',
};

const progressClassMap: Record<ToastType, string> = {
  success: styles.progressSuccess,
  error: styles.progressError,
  info: styles.progressInfo,
};

interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps): ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  // Dismiss a single toast with exit animation
  const dismiss = useCallback((id: number) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)),
    );

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, ANIMATION_DURATION);
  }, []);

  // Show a toast
  const showToast = useCallback(
    (type: ToastType, message: string, duration = DEFAULT_DURATION, options?: ToastOptions) => {
      const id = ++nextId;
      if (type !== 'info') haptic(type);
      const item: ToastItem = { id, type, message, duration, visible: false, exiting: false, action: options?.action, sticky: options?.sticky === true };

      setToasts((prev) => [...prev, item]);

      // Make visible on next frame for slide-in animation
      requestAnimationFrame(() => {
        setToasts((prev) =>
          prev.map((t) => (t.id === id ? { ...t, visible: true } : t)),
        );
      });

      // Auto-dismiss (a sticky toast waits for the user)
      if (item.sticky) return;
      const timer = setTimeout(() => {
        dismiss(id);
        timersRef.current.delete(id);
      }, duration);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  // Sticky toasts (update hint) step aside while the mobile header menu is open: the menu
  // is the user's current action, the toast stays above everything else otherwise.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const onChange = () => setMenuOpen(document.body.dataset.headerMenuOpen === 'true');
    const observer = new MutationObserver(onChange);
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-header-menu-open'] });
    onChange();
    return () => observer.disconnect();
  }, []);

  // Cleanup timers on unmount
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  function handleDismiss(id: number): void {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    dismiss(id);
  }

  const contextValue: ToastContextValue = { toast: showToast };

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      {toasts.length > 0 && (
        <div className={styles.container}>
          {toasts.map((t) => {
            const toastClasses = [
              styles.toast,
              t.visible && styles.toastVisible,
              t.exiting && styles.toastExiting,
              t.sticky && menuOpen && styles.hidden,
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div
                key={t.id}
                className={toastClasses}
                role="alert"
                style={{ '--toast-duration': `${t.duration}ms` } as React.CSSProperties}
              >
                <IconTile size="sm" tone={iconToneMap[t.type]}>{getIcon(t.type)}</IconTile>
                <span className={styles.message}>{t.message}</span>
                {t.action && (
                  <Button variant="ghost" size="sm" className={styles.actionBtn} onClick={t.action.onClick}>
                    {t.action.label}
                  </Button>
                )}
                <CloseButton
                  size="sm"
                  className={styles.closeBtn}
                  onClick={() => handleDismiss(t.id)}
                  aria-label="Dismiss"
                />
                {t.visible && !t.exiting && !t.sticky && (
                  <div className={`${styles.progress} ${progressClassMap[t.type]}`} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

/**
 * Hook to show toast notifications.
 * Must be used within a ToastProvider.
 */
export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}

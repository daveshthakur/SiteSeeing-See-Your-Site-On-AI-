import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title?: string;
  message: string;
  durationMs: number;
}

interface ToastContextValue {
  notify: (input: {
    tone: ToastTone;
    title?: string;
    message: string;
    durationMs?: number;
  }) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const { allowTranslate, durationPage, easeSettle, isOff } = useMotionPreference();

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (input: { tone: ToastTone; title?: string; message: string; durationMs?: number }) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const durationMs = input.durationMs ?? (input.tone === 'error' ? 6000 : 4200);
      const item: ToastItem = {
        id,
        tone: input.tone,
        title: input.title,
        message: input.message,
        durationMs,
      };
      setToasts((prev) => [...prev.slice(-3), item]);
      const timer = window.setTimeout(() => {
        dismiss(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismiss]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ notify, dismiss }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-[380px] flex-col gap-2.5 sm:right-6 sm:bottom-6"
      >
        <AnimatePresence initial={false}>
          {toasts.map((toast) => {
            const borderTone =
              toast.tone === 'error'
                ? 'border-[var(--signal-absent)]/60'
                : toast.tone === 'warning'
                  ? 'border-[var(--signal-caution)]/60'
                  : toast.tone === 'success'
                    ? 'border-[var(--signal-present)]/50'
                    : 'border-[var(--border-strong)]';

            const icon =
              toast.tone === 'error' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-absent)]" aria-hidden="true" />
              ) : toast.tone === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-caution)]" aria-hidden="true" />
              ) : toast.tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-present)]" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              );

            return (
              <motion.div
                key={toast.id}
                role={toast.tone === 'error' ? 'alert' : 'status'}
                initial={isOff ? false : { opacity: 0, y: allowTranslate ? 10 : 0 }}
                animate={{ opacity: 1, y: 0 }}
                exit={isOff ? { opacity: 0 } : { opacity: 0, y: allowTranslate ? 6 : 0 }}
                transition={{ duration: durationPage, ease: easeSettle }}
                className={`pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-md)] border ${borderTone} bg-[var(--bg-surface)] px-3.5 py-3 text-xs text-[var(--text-primary)] shadow-lg`}
              >
                {icon}
                <div className="min-w-0 flex-1">
                  {toast.title && (
                    <p className="font-semibold text-[var(--text-primary)]">{toast.title}</p>
                  )}
                  <p className="leading-relaxed text-[var(--text-secondary)]">{toast.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(toast.id)}
                  aria-label="Dismiss notification"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}

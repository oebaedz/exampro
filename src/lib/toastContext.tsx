import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
  durationMs: number;
}

interface ToastContextValue {
  success: (message: string, title?: string) => void;
  error: (message: string, title?: string) => void;
  warning: (message: string, title?: string) => void;
  info: (message: string, title?: string) => void;
  dismiss: (id: string) => void;
}

const noop = () => {};

const ToastContext = createContext<ToastContextValue>({
  success: noop,
  error: noop,
  warning: noop,
  info: noop,
  dismiss: noop,
});

const MAX_TOASTS = 4;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (type: ToastType, message: string, title?: string, durationMs = 4500) => {
      const id = `toast-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;

      setToasts((prev) => {
        const next = [...prev, { id, type, title, message, durationMs }];
        if (next.length > MAX_TOASTS) {
          const removed = next.slice(0, next.length - MAX_TOASTS);
          for (const item of removed) {
            const t = timersRef.current.get(item.id);
            if (t !== undefined) {
              window.clearTimeout(t);
              timersRef.current.delete(item.id);
            }
          }
          return next.slice(-MAX_TOASTS);
        }
        return next;
      });

      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [],
  );

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      for (const timer of map.values()) {
        window.clearTimeout(timer);
      }
      map.clear();
    };
  }, []);

  const apiValue = useMemo<ToastContextValue>(
    () => ({
      success: (message, title) => push('success', message, title, 4200),
      error: (message, title) => push('error', message, title, 5600),
      warning: (message, title) => push('warning', message, title, 5200),
      info: (message, title) => push('info', message, title, 4200),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={apiValue}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifikasi aplikasi"
        className="no-print pointer-events-none fixed top-3 inset-x-3 sm:top-4 sm:left-auto sm:right-4 sm:w-full sm:max-w-sm z-[70] flex flex-col gap-2.5"
      >
        {toasts.map((item) => {
          const isError = item.type === 'error';
          const isWarning = item.type === 'warning';
          const isSuccess = item.type === 'success';

          const style = isError
            ? 'border-red-200 bg-white text-slate-900'
            : isWarning
              ? 'border-amber-300 bg-white text-slate-900'
              : isSuccess
                ? 'border-emerald-200 bg-white text-slate-900'
                : 'border-slate-200 bg-white text-slate-900';

          return (
            <div
              key={item.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-lg shadow-slate-900/8 transition-all ${style}`}
            >
              <div className="mt-0.5 shrink-0">
                {isError ? (
                  <AlertCircle className="h-4 w-4 text-red-600" aria-hidden="true" />
                ) : isWarning ? (
                  <AlertTriangle
                    className="h-4 w-4 text-amber-600"
                    aria-hidden="true"
                  />
                ) : isSuccess ? (
                  <CheckCircle2
                    className="h-4 w-4 text-emerald-600"
                    aria-hidden="true"
                  />
                ) : (
                  <Info className="h-4 w-4 text-app-accent" aria-hidden="true" />
                )}
              </div>

              <div className="min-w-0 flex-1 text-xs leading-relaxed">
                {item.title && (
                  <p className="font-display font-bold text-slate-900 mb-0.5">
                    {item.title}
                  </p>
                )}
                <p className="text-slate-700 break-words">{item.message}</p>
              </div>

              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Tutup notifikasi"
                className="inline-flex h-8 w-8 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

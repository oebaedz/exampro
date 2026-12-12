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

const DEFAULT_TITLES: Record<ToastType, string> = {
  success: 'Berhasil',
  error: 'Terjadi Kesalahan',
  warning: 'Perhatian',
  info: 'Informasi',
};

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
    (type: ToastType, message: string, title?: string, durationMs = 4800) => {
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
      success: (message, title) => push('success', message, title, 4500),
      error: (message, title) => push('error', message, title, 6000),
      warning: (message, title) => push('warning', message, title, 5500),
      info: (message, title) => push('info', message, title, 4500),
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
        className="no-print pointer-events-none fixed top-3 inset-x-3 sm:top-5 sm:left-auto sm:right-5 sm:w-full sm:max-w-md z-[80] flex flex-col gap-3"
      >
        {toasts.map((item) => {
          const isError = item.type === 'error';
          const isWarning = item.type === 'warning';
          const isSuccess = item.type === 'success';

          const containerTone = isError
            ? 'bg-red-950 border-red-700 text-white'
            : isWarning
              ? 'bg-amber-950 border-amber-600 text-white'
              : isSuccess
                ? 'bg-emerald-950 border-emerald-700 text-white'
                : 'bg-slate-900 border-slate-700 text-white';

          const iconBoxTone = isError
            ? 'bg-red-500/20 text-red-300'
            : isWarning
              ? 'bg-amber-500/20 text-amber-300'
              : isSuccess
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-sky-500/20 text-sky-300';

          const messageTone = isError
            ? 'text-red-50'
            : isWarning
              ? 'text-amber-50'
              : isSuccess
                ? 'text-emerald-50'
                : 'text-slate-100';

          const heading = item.title || DEFAULT_TITLES[item.type];

          return (
            <div
              key={item.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3.5 rounded-2xl border px-4 py-4 shadow-2xl shadow-slate-950/30 ring-1 ring-black/10 transition-all ${containerTone}`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBoxTone}`}
              >
                {isError ? (
                  <AlertCircle className="h-5 w-5" aria-hidden="true" />
                ) : isWarning ? (
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                ) : isSuccess ? (
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Info className="h-5 w-5" aria-hidden="true" />
                )}
              </div>

              <div className="min-w-0 flex-1 pt-0.5">
                <p className="font-display text-sm font-bold tracking-tight text-white leading-snug">
                  {heading}
                </p>
                <p
                  className={`mt-0.5 text-sm leading-relaxed break-words ${messageTone}`}
                >
                  {item.message}
                </p>
              </div>

              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Tutup notifikasi"
                className="inline-flex h-9 w-9 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-xl text-white/75 hover:bg-white/15 hover:text-white transition-colors"
              >
                <X className="h-4.5 w-4.5" aria-hidden="true" />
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

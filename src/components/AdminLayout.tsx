import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Award,
  BookOpen,
  CalendarClock,
  ExternalLink,
  KeyRound,
  LogOut,
  Menu,
  Settings,
  Users,
  X,
} from 'lucide-react';
import {
  api,
  getStoredAdminCode,
  setStoredAdminCode,
} from '../lib/api';
import { subscribeAdminRealtime } from '../lib/realtime';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';
import type {
  Exam,
  StudentAttempt,
  StudentParticipant,
} from '../types/exam';

export interface AdminOutletContext {
  exams: Exam[];
  attempts: StudentAttempt[];
  participants: StudentParticipant[];
  wsConnected: boolean;
  dataLoading: boolean;
  refreshAll: () => Promise<void>;
  updateSessionAdminCode: (nextCode: string) => void;
}

interface AdminLayoutProps {
  children?: ReactNode;
}

function AdminMainSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat data admin">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-56 rounded-lg bg-slate-200" />
          <div className="h-4 w-80 max-w-full rounded bg-slate-100" />
        </div>
        <div className="h-10 w-36 rounded-lg bg-slate-200" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((item) => (
          <div
            key={item}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
          >
            <div className="h-3.5 w-24 rounded bg-slate-100" />
            <div className="h-7 w-14 rounded bg-slate-200" />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 p-4 flex items-center justify-between gap-3">
          <div className="h-9 w-64 rounded-lg bg-slate-100" />
          <div className="h-9 w-32 rounded-lg bg-slate-100" />
        </div>
        <div className="divide-y divide-slate-100 p-4 space-y-3">
          {[1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="pt-3 first:pt-0 flex items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1">
                <div className="h-4 w-48 rounded bg-slate-200" />
                <div className="h-3 w-32 rounded bg-slate-100" />
              </div>
              <div className="h-7 w-20 rounded-lg bg-slate-100 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function AdminLayout({ children }: AdminLayoutProps) {
  const { pathname } = useLocation();
  const { settings, settingsLoaded, setSettingsState } = useAppSettings();
  const toast = useToast();

  const [adminCode, setAdminCode] = useState(getStoredAdminCode());
  const [sessionVerified, setSessionVerified] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<StudentAttempt[]>([]);
  const [participants, setParticipants] = useState<StudentParticipant[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [initialDataLoaded, setInitialDataLoaded] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const onlineAttemptIdsRef = useRef<Set<string> | null>(null);
  const attemptsRef = useRef<StudentAttempt[]>([]);

  useEffect(() => {
    attemptsRef.current = attempts;
  }, [attempts]);

  const refreshAll = useCallback(async () => {
    setDataLoading(true);
    try {
      const [examRes, attRes, partRes] = await Promise.all([
        api.getAdminExams(),
        api.getAdminAttempts(),
        api.getParticipants(),
      ]);
      setExams(examRes.exams);
      const onlineSet = onlineAttemptIdsRef.current;
      setAttempts(
        onlineSet
          ? attRes.attempts.map((a) => ({
              ...a,
              isConnected:
                a.status === 'in_progress' && onlineSet.has(a.id),
            }))
          : attRes.attempts,
      );
      setParticipants(partRes.participants);
      setInitialDataLoaded(true);
    } finally {
      setDataLoading(false);
    }
  }, []);

  const updateSessionAdminCode = useCallback((nextCode: string) => {
    const trimmed = nextCode.trim();
    setStoredAdminCode(trimmed);
    setAdminCode(trimmed);
  }, []);

  useEffect(() => {
    if (!adminCode) {
      setSessionVerified(false);
      setInitialDataLoaded(false);
      return;
    }
    let active = true;
    api
      .verifyAdmin(adminCode)
      .then(() => {
        if (!active) return;
        setSessionVerified(true);
        void refreshAll();
      })
      .catch(() => {
        if (!active) return;
        setStoredAdminCode('');
        setAdminCode('');
        setSessionVerified(false);
      });
    return () => {
      active = false;
    };
  }, [adminCode, refreshAll]);

  useEffect(() => {
    if (!adminCode || !sessionVerified) return;
    return subscribeAdminRealtime({
      onConnectionChange: (connected) => {
        setWsConnected(connected);
      },
      onMonitorInit: (data) => {
        setAttempts(data.attempts);
        setExams(data.exams);
        setParticipants(data.participants);
        setInitialDataLoaded(true);
        if (data.settings) setSettingsState(data.settings);
      },
      onAttemptUpdated: (attempt) => {
        const prevAttempt = attemptsRef.current.find((a) => a.id === attempt.id);
        if (
          attempt.status === 'in_progress' &&
          attempt.isBlocked &&
          (!prevAttempt || !prevAttempt.isBlocked)
        ) {
          toast.warning(
            `${attempt.studentName} (${attempt.className}) terblokir karena pindah tab/aplikasi.`,
            'Sesi Siswa Terblokir',
          );
        } else if (
          attempt.status !== 'in_progress' &&
          prevAttempt?.status === 'in_progress'
        ) {
          toast.info(
            `${attempt.studentName} menyelesaikan "${attempt.examTitle}" (Nilai ${
              attempt.score !== null ? attempt.score.toFixed(1) : '0.0'
            }).`,
            'Ujian Dikumpulkan',
          );
        }

        const onlineSet = onlineAttemptIdsRef.current;
        const normalized =
          onlineSet && attempt.status === 'in_progress'
            ? { ...attempt, isConnected: onlineSet.has(attempt.id) }
            : attempt;
        setAttempts((prev) => {
          const idx = prev.findIndex((a) => a.id === normalized.id);
          if (idx === -1) return [normalized, ...prev];
          const copy = [...prev];
          copy[idx] = normalized;
          return copy;
        });
      },
      onAttemptPresence: (attemptId, isConnected, lastActiveAt) => {
        setAttempts((prev) =>
          prev.map((a) =>
            a.id === attemptId ? { ...a, isConnected, lastActiveAt } : a,
          ),
        );
      },
      onPresenceSync: (onlineIds) => {
        onlineAttemptIdsRef.current = onlineIds;
        setAttempts((prev) =>
          prev.map((a) => ({
            ...a,
            isConnected: a.status === 'in_progress' && onlineIds.has(a.id),
          })),
        );
      },
      onAttemptDeleted: (attemptId) => {
        setAttempts((prev) => prev.filter((a) => a.id !== attemptId));
      },
      onExamsUpdated: (nextExams) => {
        if (nextExams) {
          setExams(nextExams);
        } else {
          void api
            .getAdminExams()
            .then((res) => setExams(res.exams))
            .catch(() => {});
        }
      },
      onParticipantsUpdated: (nextParticipants) => {
        if (nextParticipants) {
          setParticipants(nextParticipants);
        } else {
          void api
            .getParticipants()
            .then((res) => setParticipants(res.participants))
            .catch(() => {});
        }
      },
      onSettingsUpdated: (nextSettings) => {
        setSettingsState(nextSettings);
      },
    });
  }, [adminCode, sessionVerified, setSettingsState, toast]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setAuthError('');
    setVerifying(true);
    try {
      const trimmed = passcodeInput.trim();
      await api.verifyAdmin(trimmed);
      setStoredAdminCode(trimmed);
      setSessionVerified(true);
      setAdminCode(trimmed);
      setPasscodeInput('');
      toast.success('Berhasil masuk Dashboard Admin.');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Kode akses admin tidak sesuai.';
      setAuthError(msg);
      toast.error(msg);
    } finally {
      setVerifying(false);
    }
  }

  function handleLogout() {
    setStoredAdminCode('');
    setAdminCode('');
    setSessionVerified(false);
    setInitialDataLoaded(false);
    setExams([]);
    setAttempts([]);
    setParticipants([]);
  }

  if (!adminCode) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8">
          {!settingsLoaded ? (
            <div className="flex items-center gap-3 animate-pulse" aria-hidden="true">
              <div className="h-9 w-9 rounded-lg bg-slate-200 shrink-0" />
              <div className="space-y-1.5 flex-1">
                <div className="h-4 w-32 rounded bg-slate-200" />
                <div className="h-3 w-44 rounded bg-slate-100" />
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              {settings.logoDataUrl && (
                <img
                  src={settings.logoDataUrl}
                  alt={settings.appName}
                  className="h-9 w-9 rounded-lg object-contain border border-slate-200 shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="font-display text-lg font-bold tracking-tight text-slate-900 truncate">
                  {settings.appName}
                </p>
                {settings.schoolName && (
                  <p className="text-xs text-slate-500 truncate">
                    {settings.schoolName}
                  </p>
                )}
              </div>
            </div>
          )}

          <h1 className="mt-5 font-display text-xl font-bold text-slate-900">
            Masuk Dashboard Admin
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Masukkan kode akses admin untuk mengelola peserta, soal ujian, pantau
            real-time, dan pengaturan aplikasi.
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="adminPasscode"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Kode Akses Admin
              </label>
              <div className="relative">
                <KeyRound
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="adminPasscode"
                  type="password"
                  required
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Masukkan kode akses admin..."
                  className="w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Kode akses dikelola melalui menu Pengaturan setelah masuk.
              </p>
            </div>

            <button
              type="submit"
              disabled={verifying}
              className="w-full min-h-[44px] rounded-xl bg-app-accent px-5 py-2.5 text-sm font-semibold transition-all disabled:opacity-50"
            >
              {verifying ? 'Memverifikasi...' : 'Masuk Dashboard Admin'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!sessionVerified) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div
          className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 space-y-5 animate-pulse"
          aria-busy="true"
          aria-label="Memverifikasi sesi admin"
        >
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-slate-200" />
            <div className="space-y-1.5 flex-1">
              <div className="h-4 w-32 rounded bg-slate-200" />
              <div className="h-3 w-44 rounded bg-slate-100" />
            </div>
          </div>
          <div className="space-y-2 pt-2">
            <div className="h-6 w-48 rounded bg-slate-200" />
            <div className="h-4 w-full rounded bg-slate-100" />
            <div className="h-4 w-3/4 rounded bg-slate-100" />
          </div>
          <div className="h-11 w-full rounded-xl bg-slate-100" />
          <div className="h-11 w-full rounded-xl bg-slate-200" />
        </div>
      </div>
    );
  }

  const navLinks = [
    {
      to: '/admin',
      label: 'Pantau Real-Time',
      icon: Activity,
      exact: true,
    },
    {
      to: '/admin/peserta',
      label: 'Peserta & Kelas',
      icon: Users,
      exact: false,
    },
    {
      to: '/admin/soal',
      label: 'Paket & Bank Soal',
      icon: BookOpen,
      exact: false,
    },
    {
      to: '/admin/jadwal',
      label: 'Jadwal Ujian',
      icon: CalendarClock,
      exact: false,
    },
    {
      to: '/admin/rekap',
      label: 'Rekap Nilai Excel',
      icon: Award,
      exact: false,
    },
    {
      to: '/admin/pengaturan',
      label: 'Pengaturan',
      icon: Settings,
      exact: false,
    },
  ];

  const currentTitle = pathname.startsWith('/admin/peserta')
    ? 'Peserta & Kelas'
    : pathname.startsWith('/admin/soal')
      ? 'Paket & Bank Soal'
      : pathname.startsWith('/admin/jadwal')
        ? 'Jadwal Ujian'
        : pathname.startsWith('/admin/rekap/')
          ? 'Rincian Jawaban Siswa'
          : pathname.startsWith('/admin/rekap')
            ? 'Rekap Nilai Excel'
            : pathname.startsWith('/admin/pengaturan')
              ? 'Pengaturan Aplikasi & Keamanan'
              : 'Pantau Real-Time';

  const outletContext: AdminOutletContext = {
    exams,
    attempts,
    participants,
    wsConnected,
    dataLoading,
    refreshAll,
    updateSessionAdminCode,
  };

  const showInitialSkeleton =
    !initialDataLoaded && !pathname.startsWith('/admin/pengaturan');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Sticky Full-Screen-Height Desktop Sidebar */}
      <aside className="no-print hidden lg:flex sticky top-0 h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white overflow-y-auto">
        <div className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 px-5">
          {!settingsLoaded ? (
            <div className="flex items-center gap-3 w-full animate-pulse" aria-hidden="true">
              <div className="h-8 w-8 rounded-lg bg-slate-200 shrink-0" />
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-24 rounded bg-slate-200" />
                <div className="h-2.5 w-32 rounded bg-slate-100" />
              </div>
            </div>
          ) : (
            <>
              {settings.logoDataUrl && (
                <img
                  src={settings.logoDataUrl}
                  alt={settings.appName}
                  className="h-8 w-8 rounded-lg object-contain border border-slate-200 shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="font-display text-sm font-bold tracking-tight text-slate-900 truncate">
                  {settings.appName}
                </p>
                {settings.schoolName && (
                  <p className="text-[11px] text-slate-500 truncate">
                    {settings.schoolName}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        <nav className="flex-1 space-y-1 p-4">
          {navLinks.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.to
              : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-100 text-app-accent font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-slate-200 p-4 space-y-2">
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span>Buka Halaman Siswa</span>
            <ExternalLink className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Keluar Admin</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 bg-white h-screen flex flex-col border-r border-slate-200 overflow-y-auto">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-5">
              {settingsLoaded ? (
                <span className="font-display text-base font-bold text-slate-900 truncate">
                  {settings.appName}
                </span>
              ) : (
                <div className="h-4 w-28 rounded bg-slate-200 animate-pulse" />
              )}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu"
                className="p-2 text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-4">
              {navLinks.map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.to
                  : pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium ${
                      active
                        ? 'bg-slate-100 text-app-accent font-semibold'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="shrink-0 border-t border-slate-200 p-4 space-y-2">
              <a
                href="/"
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[40px] items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <span>Buka Halaman Siswa</span>
                <ExternalLink className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Keluar Admin</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 flex h-14 sm:h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka navigasi"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="hidden sm:inline">Admin</span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {currentTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-slate-600 whitespace-nowrap">
              <span
                className={`h-2 w-2 rounded-full ${
                  wsConnected ? 'bg-emerald-600' : 'bg-amber-500'
                }`}
              />
              <span className="hidden sm:inline">
                {wsConnected ? 'Sinkron Real-Time' : 'Menghubungkan...'}
              </span>
              <span className="sm:hidden">
                {wsConnected ? 'Live' : 'Sync...'}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto print:p-0 print:max-w-none">
          {showInitialSkeleton ? (
            <AdminMainSkeleton />
          ) : (
            children ?? <Outlet context={outletContext} />
          )}
        </main>
      </div>
    </div>
  );
}

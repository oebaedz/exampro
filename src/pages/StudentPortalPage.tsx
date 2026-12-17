import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  LogOut,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  api,
  type StudentLoginExam,
  type StudentSessionUser,
} from '../lib/api';
import {
  formatCountdownToStart,
  formatIndonesianClock,
  formatIndonesianFullDate,
  formatScheduleRange,
  getExamScheduleState,
  isExamScheduledForDate,
  toLocalDateKeyFromMs,
  type ExamScheduleState,
} from '../lib/schedule';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';

const STUDENT_SESSION_KEY = 'scolaujian_student_creds';

interface StoredCreds {
  participantNumber: string;
  password: string;
}

type ExamFilterTab = 'all' | 'ready' | 'today' | 'upcoming' | 'done';
type ExamSortMode = 'priority' | 'schedule' | 'subject';

interface ClassifiedExam {
  exam: StudentLoginExam;
  isCompleted: boolean;
  isInProgress: boolean;
  isBlocked: boolean;
  hasSchedule: boolean;
  isToday: boolean;
  scheduleState: ExamScheduleState;
  isReadyToWork: boolean;
  isUpcoming: boolean;
  isEndedLocked: boolean;
  isEndedInProgress: boolean;
  priorityRank: number;
}

function classifyExam(
  exam: StudentLoginExam,
  nowMs: number,
  todayKey: string,
): ClassifiedExam {
  const isCompleted = Boolean(
    exam.existingAttemptStatus && exam.existingAttemptStatus !== 'in_progress',
  );
  const isInProgress = exam.existingAttemptStatus === 'in_progress';
  const isBlocked = isInProgress && Boolean(exam.existingAttemptBlocked);
  const hasSchedule = Boolean(exam.scheduledStart || exam.scheduledEnd);
  const isToday = hasSchedule && isExamScheduledForDate(exam, todayKey);
  const scheduleState = getExamScheduleState(exam, nowMs);

  const isUpcoming =
    !isCompleted && !isInProgress && scheduleState === 'upcoming';
  const isEndedLocked =
    !isCompleted && !isInProgress && scheduleState === 'ended';
  const isEndedInProgress =
    !isCompleted && isInProgress && scheduleState === 'ended';

  const isReadyToWork =
    !isCompleted &&
    (isInProgress || scheduleState === 'open');

  // Smart priority order so the most urgent / actionable exams always appear first
  let priorityRank = 8;
  if (isBlocked) {
    priorityRank = 0;
  } else if (isInProgress && scheduleState !== 'ended') {
    priorityRank = 1;
  } else if (!isCompleted && !isInProgress && scheduleState === 'open') {
    priorityRank = hasSchedule ? 2 : 3;
  } else if (isUpcoming && isToday) {
    priorityRank = 4;
  } else if (isUpcoming) {
    priorityRank = 5;
  } else if (isEndedInProgress) {
    priorityRank = 6;
  } else if (isCompleted) {
    priorityRank = 7;
  } else {
    priorityRank = 8;
  }

  return {
    exam,
    isCompleted,
    isInProgress,
    isBlocked,
    hasSchedule,
    isToday,
    scheduleState,
    isReadyToWork,
    isUpcoming,
    isEndedLocked,
    isEndedInProgress,
    priorityRank,
  };
}

function getScheduleSortMs(exam: StudentLoginExam): number {
  if (exam.scheduledStart) {
    const ms = Date.parse(exam.scheduledStart);
    if (!Number.isNaN(ms)) return ms;
  }
  if (exam.scheduledEnd) {
    const ms = Date.parse(exam.scheduledEnd);
    if (!Number.isNaN(ms)) return ms;
  }
  return Number.POSITIVE_INFINITY;
}

export default function StudentPortalPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { settings, settingsLoaded } = useAppSettings();
  const toast = useToast();
  const navNotice = (location.state as { notice?: string } | undefined)?.notice;

  const [participantNumber, setParticipantNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [student, setStudent] = useState<StudentSessionUser | null>(null);
  const [exams, setExams] = useState<StudentLoginExam[]>([]);
  const [creds, setCreds] = useState<StoredCreds | null>(() => {
    try {
      const raw = sessionStorage.getItem(STUDENT_SESSION_KEY);
      return raw ? (JSON.parse(raw) as StoredCreds) : null;
    } catch {
      return null;
    }
  });

  const [loading, setLoading] = useState(false);
  const [refreshingExams, setRefreshingExams] = useState(false);
  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Dashboard filters & sort
  const [filterTab, setFilterTab] = useState<ExamFilterTab>('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<ExamSortMode>('priority');

  // Keep live clock updated every second for today's date, clock, and exam countdowns
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!creds || student) return;
    let active = true;
    api
      .studentLogin(creds.participantNumber, creds.password)
      .then((res) => {
        if (!active) return;
        setStudent(res.participant);
        setExams(res.exams);
      })
      .catch(() => {
        if (!active) return;
        sessionStorage.removeItem(STUDENT_SESSION_KEY);
        setCreds(null);
      });
    return () => {
      active = false;
    };
  }, [creds, student]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const num = participantNumber.trim();
      const pwd = password.trim();
      const res = await api.studentLogin(num, pwd);
      const nextCreds = { participantNumber: num, password: pwd };
      sessionStorage.setItem(STUDENT_SESSION_KEY, JSON.stringify(nextCreds));
      setCreds(nextCreds);
      setStudent(res.participant);
      setExams(res.exams);
      setFilterTab('all');
      setSubjectFilter('all');
      setSearchQuery('');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Nomor peserta atau password salah.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleRefreshExams() {
    if (!creds || refreshingExams) return;
    setRefreshingExams(true);
    setError('');
    try {
      const res = await api.studentLogin(creds.participantNumber, creds.password);
      setStudent(res.participant);
      setExams(res.exams);
      toast.success('Daftar dan jadwal ujian diperbarui.');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memuat ulang daftar ujian.';
      toast.error(msg);
    } finally {
      setRefreshingExams(false);
    }
  }

  function handleLogout() {
    sessionStorage.removeItem(STUDENT_SESSION_KEY);
    setCreds(null);
    setStudent(null);
    setExams([]);
    setParticipantNumber('');
    setPassword('');
    setError('');
    setFilterTab('all');
    setSubjectFilter('all');
    setSearchQuery('');
    toast.info('Anda telah keluar dari portal peserta.');
  }

  async function handleOpenExam(exam: StudentLoginExam) {
    if (!creds) return;
    if (
      exam.existingAttemptId &&
      exam.existingAttemptStatus &&
      exam.existingAttemptStatus !== 'in_progress'
    ) {
      navigate(`/ujian/${exam.id}/hasil/${exam.existingAttemptId}`);
      return;
    }

    setError('');
    setStartingExamId(exam.id);
    try {
      const res = await api.startAttempt({
        examId: exam.id,
        participantNumber: creds.participantNumber,
        password: creds.password,
      });

      sessionStorage.setItem(`scolaujian_attempt_${exam.id}`, res.attempt.id);

      if (res.alreadySubmitted || res.attempt.status !== 'in_progress') {
        navigate(`/ujian/${exam.id}/hasil/${res.attempt.id}`);
        return;
      }

      navigate(`/ujian/${exam.id}`, {
        state: { attempt: res.attempt, exam: res.exam },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal membuka ujian.';
      setError(msg);
      toast.error(msg);
    } finally {
      setStartingExamId(null);
    }
  }

  const todayKey = useMemo(() => toLocalDateKeyFromMs(nowMs), [nowMs]);
  const todayDateLabel = useMemo(
    () => formatIndonesianFullDate(nowMs),
    [todayKey],
  );
  const liveClockLabel = useMemo(() => formatIndonesianClock(nowMs), [nowMs]);

  const classifiedExams = useMemo(
    () => exams.map((exam) => classifyExam(exam, nowMs, todayKey)),
    [exams, nowMs, todayKey],
  );

  const summaryCounts = useMemo(() => {
    let ready = 0;
    let today = 0;
    let upcoming = 0;
    let done = 0;
    for (const item of classifiedExams) {
      if (item.isReadyToWork) ready += 1;
      if (item.isToday || item.isInProgress) today += 1;
      if (item.isUpcoming) upcoming += 1;
      if (item.isCompleted || item.isEndedLocked) done += 1;
    }
    return {
      all: classifiedExams.length,
      ready,
      today,
      upcoming,
      done,
    };
  }, [classifiedExams]);

  const subjectOptions = useMemo(() => {
    const set = new Set<string>();
    for (const exam of exams) {
      if (exam.subject.trim()) set.add(exam.subject.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [exams]);

  const filteredAndSortedExams = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = classifiedExams.filter((item) => {
      if (filterTab === 'ready' && !item.isReadyToWork) return false;
      if (filterTab === 'today' && !item.isToday && !item.isInProgress) {
        return false;
      }
      if (filterTab === 'upcoming' && !item.isUpcoming) return false;
      if (filterTab === 'done' && !item.isCompleted && !item.isEndedLocked) {
        return false;
      }
      if (
        subjectFilter !== 'all' &&
        item.exam.subject.trim() !== subjectFilter
      ) {
        return false;
      }
      if (query) {
        const hay = `${item.exam.title} ${item.exam.subject}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'subject') {
        const subjCmp = a.exam.subject.localeCompare(b.exam.subject, 'id');
        if (subjCmp !== 0) return subjCmp;
        return a.exam.title.localeCompare(b.exam.title, 'id');
      }

      if (sortMode === 'schedule') {
        const aTime = getScheduleSortMs(a.exam);
        const bTime = getScheduleSortMs(b.exam);
        if (aTime !== bTime) return aTime - bTime;
        if (a.priorityRank !== b.priorityRank) {
          return a.priorityRank - b.priorityRank;
        }
        return a.exam.title.localeCompare(b.exam.title, 'id');
      }

      // Default: 'priority'
      if (a.priorityRank !== b.priorityRank) {
        return a.priorityRank - b.priorityRank;
      }

      // Within open scheduled exams, sort by earliest closing or starting time
      if (a.priorityRank === 2) {
        const aEnd = a.exam.scheduledEnd
          ? Date.parse(a.exam.scheduledEnd)
          : Number.POSITIVE_INFINITY;
        const bEnd = b.exam.scheduledEnd
          ? Date.parse(b.exam.scheduledEnd)
          : Number.POSITIVE_INFINITY;
        if (!Number.isNaN(aEnd) && !Number.isNaN(bEnd) && aEnd !== bEnd) {
          return aEnd - bEnd;
        }
      }

      const aTime = getScheduleSortMs(a.exam);
      const bTime = getScheduleSortMs(b.exam);
      if (aTime !== bTime) return aTime - bTime;

      const subjCmp = a.exam.subject.localeCompare(b.exam.subject, 'id');
      if (subjCmp !== 0) return subjCmp;
      return a.exam.title.localeCompare(b.exam.title, 'id');
    });
  }, [classifiedExams, filterTab, subjectFilter, searchQuery, sortMode]);

  const hasActiveFilters =
    filterTab !== 'all' || subjectFilter !== 'all' || searchQuery.trim() !== '';

  function resetFilters() {
    setFilterTab('all');
    setSubjectFilter('all');
    setSearchQuery('');
  }

  // Skeleton when restoring saved student session
  if (creds && !student) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-6 sm:py-10">
        <div
          className="mx-auto w-full max-w-5xl space-y-6 animate-pulse"
          aria-busy="true"
          aria-label="Memuat sesi peserta"
        >
          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-1">
              <div className="h-10 w-10 rounded-lg bg-slate-200 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-5 w-44 rounded bg-slate-200" />
                <div className="h-3.5 w-64 max-w-full rounded bg-slate-100" />
              </div>
            </div>
            <div className="h-10 w-24 rounded-xl bg-slate-100 shrink-0" />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((box) => (
              <div
                key={box}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
              >
                <div className="h-3 w-24 rounded bg-slate-100" />
                <div className="h-7 w-10 rounded bg-slate-200" />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((card) => (
              <div
                key={card}
                className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="space-y-2">
                  <div className="h-3.5 w-48 rounded bg-slate-100" />
                  <div className="h-6 w-3/4 rounded bg-slate-200" />
                </div>
                <div className="h-11 w-full rounded-xl bg-slate-200" />
              </div>
            ))}
          </div>
        </div>
      </main>
    );
  }

  // Skeleton while initial app settings load on login view (prevents placeholder text flash)
  if (!settingsLoaded && !student) {
    return (
      <main className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-8">
        <div
          className="mx-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6 animate-pulse"
          aria-busy="true"
          aria-label="Memuat halaman login"
        >
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-slate-200 shrink-0" />
              <div className="space-y-1.5 flex-1">
                <div className="h-5 w-32 rounded bg-slate-200" />
                <div className="h-3 w-44 rounded bg-slate-100" />
              </div>
            </div>
            <div className="space-y-2 pt-2">
              <div className="h-7 w-48 rounded bg-slate-200" />
              <div className="h-4 w-full rounded bg-slate-100" />
              <div className="h-4 w-2/3 rounded bg-slate-100" />
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="h-4 w-28 rounded bg-slate-200" />
              <div className="h-11 w-full rounded-xl bg-slate-100" />
            </div>
            <div className="space-y-1.5">
              <div className="h-4 w-20 rounded bg-slate-200" />
              <div className="h-11 w-full rounded-xl bg-slate-100" />
            </div>
            <div className="h-12 w-full rounded-xl bg-slate-200" />
          </div>
        </div>
      </main>
    );
  }

  // View 1: Mobile-first isolated Login Form (Nomor Peserta + Password ONLY, ZERO links to Admin)
  if (!student) {
    return (
      <main className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center px-4 py-8">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="mb-6">
            <div className="flex items-center gap-3">
              {settings.logoDataUrl && (
                <img
                  src={settings.logoDataUrl}
                  alt={settings.schoolName || settings.appName}
                  className="h-10 w-10 rounded-lg object-contain border border-slate-200 bg-white p-1 shrink-0"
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

            <div className="mt-4 flex items-center gap-1.5 text-xs font-medium text-slate-500 tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>{todayDateLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{liveClockLabel}</span>
            </div>

            <h1 className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-900">
              Masuk Ruang Ujian
            </h1>
            <p className="mt-1.5 text-sm text-slate-600">
              {settings.loginSubtitle ||
                'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.'}
            </p>
          </div>

          {navNotice && (
            <div
              role="status"
              className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              {navNotice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label
                htmlFor="participantNumber"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Nomor Peserta
              </label>
              <input
                id="participantNumber"
                type="text"
                inputMode="text"
                autoComplete="username"
                required
                value={participantNumber}
                onChange={(e) => setParticipantNumber(e.target.value)}
                placeholder="Contoh: 2026-8A-001"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-mono text-base text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="participantPassword"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="participantPassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-4 pr-12 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword ? 'Sembunyikan password' : 'Tampilkan password'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:text-slate-800"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-app-accent px-5 py-3 text-base font-semibold transition-all disabled:opacity-50"
            >
              <span>{loading ? 'Memeriksa...' : 'Masuk'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
            <span>Ingin melihat jadwal ujian terlebih dahulu?</span>
            <Link
              to="/jadwal"
              className="inline-flex items-center gap-1 font-semibold text-app-accent hover:underline whitespace-nowrap shrink-0"
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lihat Jadwal</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // View 2: Logged-in Student Dashboard (Responsive mobile-first + 2-column desktop, NO admin links)
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 px-4 py-5 sm:py-8">
      <div className="mx-auto w-full max-w-5xl space-y-5">
        {/* Student Identity, Today Date/Clock & Quick Actions */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="flex items-center gap-3 min-w-0">
              {settings.logoDataUrl && (
                <img
                  src={settings.logoDataUrl}
                  alt={settings.schoolName || settings.appName}
                  className="h-11 w-11 rounded-xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                  {student.fullName}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {student.participantNumber}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Kelas {student.className}</span>
                  {settings.schoolName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{settings.schoolName}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={refreshingExams}
                onClick={() => void handleRefreshExams()}
                className="flex-1 sm:flex-initial inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingExams ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{refreshingExams ? 'Memuat...' : 'Muat Ulang'}</span>
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Keluar</span>
              </button>
            </div>
          </div>

          {/* Today Date & Live Clock Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <Calendar
                className="h-3.5 w-3.5 text-app-accent shrink-0"
                aria-hidden="true"
              />
              <span className="font-semibold text-slate-800">
                Hari Ini: {todayDateLabel}
              </span>
            </div>
            <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-900 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>{liveClockLabel}</span>
            </div>
          </div>
        </section>

        {navNotice && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {navNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        {/* Quick Interactive Summary Cards (click to filter) */}
        {exams.length > 0 && (
          <section
            aria-label="Ringkasan jadwal ujian"
            className="grid grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <button
              type="button"
              onClick={() =>
                setFilterTab((prev) => (prev === 'ready' ? 'all' : 'ready'))
              }
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                filterTab === 'ready'
                  ? 'border-app-accent bg-white ring-1 ring-app-accent'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Siap Dikerjakan
              </p>
              <p
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  summaryCounts.ready > 0
                    ? 'text-emerald-700'
                    : 'text-slate-900'
                }`}
              >
                {summaryCounts.ready}
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                setFilterTab((prev) => (prev === 'today' ? 'all' : 'today'))
              }
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                filterTab === 'today'
                  ? 'border-app-accent bg-white ring-1 ring-app-accent'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Jadwal Hari Ini
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summaryCounts.today}
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                setFilterTab((prev) =>
                  prev === 'upcoming' ? 'all' : 'upcoming',
                )
              }
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                filterTab === 'upcoming'
                  ? 'border-app-accent bg-white ring-1 ring-app-accent'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">Akan Datang</p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-700 tabular-nums">
                {summaryCounts.upcoming}
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                setFilterTab((prev) => (prev === 'done' ? 'all' : 'done'))
              }
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                filterTab === 'done'
                  ? 'border-app-accent bg-white ring-1 ring-app-accent'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Selesai / Tutup
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {summaryCounts.done}
              </p>
            </button>
          </section>
        )}

        {/* Exam Directory Header + Filter & Sort Bar */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-0.5">
            <div>
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Daftar Ujian Kelas {student.className}
              </h1>
              <p className="text-xs text-slate-500 tabular-nums">
                Menampilkan {filteredAndSortedExams.length} dari{' '}
                {exams.length} ujian aktif
              </p>
            </div>
          </div>

          {exams.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
              {/* Filter Tabs */}
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 overflow-x-auto max-w-full">
                {(
                  [
                    { key: 'all', label: 'Semua', count: summaryCounts.all },
                    {
                      key: 'ready',
                      label: 'Siap Dikerjakan',
                      count: summaryCounts.ready,
                    },
                    {
                      key: 'today',
                      label: 'Hari Ini',
                      count: summaryCounts.today,
                    },
                    {
                      key: 'upcoming',
                      label: 'Akan Datang',
                      count: summaryCounts.upcoming,
                    },
                    {
                      key: 'done',
                      label: 'Selesai',
                      count: summaryCounts.done,
                    },
                  ] as const
                ).map((tab) => {
                  const active = filterTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setFilterTab(tab.key)}
                      className={`min-h-[38px] sm:min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                })}
              </div>

              {/* Search, Subject Filter, and Sort */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama ujian atau mata pelajaran..."
                    className="w-full min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-1.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Hapus pencarian ujian"
                      className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {subjectOptions.length > 1 && (
                    <select
                      aria-label="Filter mata pelajaran"
                      value={subjectFilter}
                      onChange={(e) => setSubjectFilter(e.target.value)}
                      className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="all">Semua Mapel</option>
                      {subjectOptions.map((subj) => (
                        <option key={subj} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Urutkan tampilan ujian"
                    value={sortMode}
                    onChange={(e) =>
                      setSortMode(e.target.value as ExamSortMode)
                    }
                    className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="priority">Urutkan: Prioritas Utama</option>
                    <option value="schedule">Urutkan: Jadwal Terdekat</option>
                    <option value="subject">Urutkan: Mapel A–Z</option>
                  </select>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="min-h-[38px] px-2.5 text-xs font-semibold text-app-accent hover:underline whitespace-nowrap"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Exam Cards / Empty States */}
          {exams.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-3">
              <p className="font-display text-base font-semibold text-slate-900">
                Belum ada ujian aktif untuk kelas Anda
              </p>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Tunggu pengawas membuka sesi ujian, lalu klik Muat Ulang untuk
                memeriksa daftar ujian terbaru.
              </p>
              <button
                type="button"
                disabled={refreshingExams}
                onClick={() => void handleRefreshExams()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingExams ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Muat Ulang Daftar Ujian</span>
              </button>
            </div>
          ) : filteredAndSortedExams.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-3">
              <p className="font-display text-base font-semibold text-slate-900">
                Tidak ada ujian pada filter ini
              </p>
              <p className="text-sm text-slate-600">
                Ubah filter status, mata pelajaran, atau kata kunci pencarian.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Tampilkan Semua Ujian ({exams.length})
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredAndSortedExams.map((item) => {
                const {
                  exam,
                  isCompleted,
                  isInProgress,
                  isBlocked,
                  hasSchedule,
                  isToday,
                  scheduleState,
                  isUpcoming,
                  isEndedLocked,
                  isEndedInProgress,
                } = item;

                // Remaining window countdown when scheduled exam is currently open
                const showClosingCountdown =
                  !isCompleted &&
                  scheduleState === 'open' &&
                  Boolean(exam.scheduledEnd) &&
                  Date.parse(exam.scheduledEnd!) - nowMs <= 6 * 3600_000;

                return (
                  <article
                    key={exam.id}
                    className={`rounded-2xl border bg-white p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isBlocked
                        ? 'border-red-300'
                        : isInProgress
                          ? 'border-app-accent'
                          : isToday && scheduleState === 'open' && !isCompleted
                            ? 'border-emerald-300'
                            : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-2.5">
                      {/* Top Metadata + Explicit State Label */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500">
                          <span className="font-semibold text-slate-800">
                            {exam.subject}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {exam.durationMinutes}m
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {exam.effectiveQuestionCount} soal
                          </span>
                        </div>

                        {/* Semantic Status Indicator (always icon + text, never pill) */}
                        {isCompleted ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap">
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Sudah Selesai</span>
                          </span>
                        ) : isBlocked ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700 whitespace-nowrap">
                            <ShieldAlert
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Terblokir</span>
                          </span>
                        ) : isInProgress ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-app-accent whitespace-nowrap">
                            <PlayCircle
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Sedang Dikerjakan</span>
                          </span>
                        ) : isUpcoming ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 whitespace-nowrap">
                            <CalendarClock
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>{isToday ? 'Hari Ini' : 'Akan Datang'}</span>
                          </span>
                        ) : isEndedLocked ? (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-500 whitespace-nowrap">
                            <CalendarClock
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Berakhir</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap">
                            <PlayCircle
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>
                              {isToday ? 'Berlangsung Hari Ini' : 'Dibuka'}
                            </span>
                          </span>
                        )}
                      </div>

                      {/* Title */}
                      <h2 className="font-display text-lg font-bold text-slate-900 leading-snug">
                        {exam.title}
                      </h2>

                      {/* Schedule Date/Time Info */}
                      {hasSchedule ? (
                        <div className="space-y-1 text-xs text-slate-600 tabular-nums">
                          <div className="flex items-start gap-1.5">
                            <CalendarClock
                              className="h-3.5 w-3.5 shrink-0 text-slate-400 mt-0.5"
                              aria-hidden="true"
                            />
                            <span className="font-medium text-slate-700">
                              {formatScheduleRange(
                                exam.scheduledStart,
                                exam.scheduledEnd,
                              )}
                            </span>
                          </div>
                          {showClosingCountdown && exam.scheduledEnd && (
                            <p className="pl-5 font-mono text-[11px] font-semibold text-emerald-700">
                              Batas akses tutup dalam{' '}
                              {formatCountdownToStart(exam.scheduledEnd, nowMs)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Jadwal fleksibel · Dapat dikerjakan sekarang
                        </p>
                      )}
                    </div>

                    {/* Primary Action Button */}
                    <button
                      type="button"
                      disabled={
                        startingExamId === exam.id ||
                        isUpcoming ||
                        isEndedLocked
                      }
                      onClick={() => void handleOpenExam(exam)}
                      className={`mt-auto w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-all ${
                        isCompleted
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : isBlocked
                            ? 'border border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                            : isUpcoming
                              ? 'border border-amber-200 bg-amber-50 text-amber-900 cursor-not-allowed'
                              : isEndedLocked
                                ? 'border border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                                : isEndedInProgress
                                  ? 'bg-slate-900 text-white hover:bg-slate-800'
                                  : 'bg-app-accent'
                      } ${startingExamId === exam.id ? 'opacity-60' : ''}`}
                    >
                      {isCompleted ? (
                        <>
                          <CheckCircle2
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          <span>Sudah Selesai · Lihat Nilai</span>
                        </>
                      ) : isBlocked ? (
                        <>
                          <ShieldAlert
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          <span>Sesi Terblokir · Periksa Status</span>
                        </>
                      ) : isUpcoming ? (
                        <>
                          <CalendarClock
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          <span className="font-mono tabular-nums">
                            Mulai dalam{' '}
                            {exam.scheduledStart
                              ? formatCountdownToStart(
                                  exam.scheduledStart,
                                  nowMs,
                                )
                              : '--:--:--'}
                          </span>
                        </>
                      ) : isEndedLocked ? (
                        <>
                          <CalendarClock
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          <span>Jadwal Ujian Berakhir</span>
                        </>
                      ) : isEndedInProgress ? (
                        <>
                          <span>
                            {startingExamId === exam.id
                              ? 'Memproses Hasil...'
                              : 'Jadwal Berakhir · Lihat Hasil'}
                          </span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </>
                      ) : (
                        <>
                          <span>
                            {startingExamId === exam.id
                              ? 'Menyiapkan Soal...'
                              : isInProgress
                                ? 'Lanjutkan Ujian'
                                : 'Mulai Ujian'}
                          </span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import {
  api,
  type StudentLoginExam,
  type StudentSessionUser,
} from '../lib/api';
import {
  formatCountdownToStart,
  formatScheduleRange,
  getExamScheduleState,
} from '../lib/schedule';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';

const STUDENT_SESSION_KEY = 'scolaujian_student_creds';

interface StoredCreds {
  participantNumber: string;
  password: string;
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
  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasScheduledExam = exams.some(
    (exam) => Boolean(exam.scheduledStart || exam.scheduledEnd),
  );

  useEffect(() => {
    if (!student || !hasScheduledExam) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [student, hasScheduledExam]);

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
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Nomor peserta atau password salah.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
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

  // Skeleton when restoring saved student session
  if (creds && !student) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-6 sm:py-10">
        <div
          className="mx-auto w-full max-w-2xl space-y-6 animate-pulse"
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

          <div className="h-5 w-48 rounded bg-slate-200 mx-1" />

          {[1, 2].map((card) => (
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

            <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-slate-900">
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
        </div>
      </main>
    );
  }

  // View 2: Logged-in Student Exam List (clean, mobile-first, NO links to admin/other pages)
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        {/* School Branding + Student Identity Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {settings.logoDataUrl && (
              <img
                src={settings.logoDataUrl}
                alt={settings.schoolName}
                className="h-10 w-10 rounded-lg object-contain border border-slate-200 bg-white p-1 shrink-0"
              />
            )}
            <div className="min-w-0">
              <p className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                {student.fullName}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                <span className="font-mono tabular-nums">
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

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </button>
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

        {/* Active Exam List for Student's Class */}
        <section className="space-y-3">
          <h1 className="font-display text-base font-bold text-slate-900 px-1">
            Daftar Ujian Kelas {student.className}
          </h1>

          {exams.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
              <p className="font-display text-base font-semibold text-slate-900">
                Belum ada ujian aktif untuk kelas Anda
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Tunggu pengawas membuka sesi ujian, lalu muat ulang halaman ini.
              </p>
            </div>
          ) : (
            exams.map((exam) => {
              const isCompleted =
                exam.existingAttemptStatus &&
                exam.existingAttemptStatus !== 'in_progress';
              const isInProgress = exam.existingAttemptStatus === 'in_progress';
              const isBlocked = isInProgress && Boolean(exam.existingAttemptBlocked);
              const hasSchedule = Boolean(
                exam.scheduledStart || exam.scheduledEnd,
              );
              const scheduleState = getExamScheduleState(exam, nowMs);
              const isUpcoming =
                !isCompleted && !isInProgress && scheduleState === 'upcoming';
              const isEndedLocked =
                !isCompleted && !isInProgress && scheduleState === 'ended';
              const isEndedInProgress =
                !isCompleted && isInProgress && scheduleState === 'ended';

              return (
                <div
                  key={exam.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {exam.subject}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {exam.durationMinutes} menit
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {exam.effectiveQuestionCount} soal
                      </span>
                    </div>
                    <h2 className="mt-1.5 font-display text-lg font-bold text-slate-900 leading-snug">
                      {exam.title}
                    </h2>
                    {hasSchedule && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                          <CalendarClock
                            className="h-3.5 w-3.5 shrink-0 text-slate-500"
                            aria-hidden="true"
                          />
                          <span>
                            {formatScheduleRange(
                              exam.scheduledStart,
                              exam.scheduledEnd,
                            )}
                          </span>
                        </span>
                        {scheduleState === 'upcoming' && (
                          <span className="font-semibold text-amber-700">
                            · Belum Dimulai
                          </span>
                        )}
                        {scheduleState === 'ended' && !isCompleted && (
                          <span className="font-semibold text-red-700">
                            · Jadwal Berakhir
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={
                      startingExamId === exam.id || isUpcoming || isEndedLocked
                    }
                    onClick={() => void handleOpenExam(exam)}
                    className={`w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-all ${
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
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Sudah Selesai · Lihat Nilai</span>
                      </>
                    ) : isBlocked ? (
                      <>
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                        <span>Sesi Terblokir · Periksa Status</span>
                      </>
                    ) : isUpcoming ? (
                      <>
                        <CalendarClock className="h-4 w-4" aria-hidden="true" />
                        <span className="font-mono tabular-nums">
                          Mulai dalam{' '}
                          {exam.scheduledStart
                            ? formatCountdownToStart(exam.scheduledStart, nowMs)
                            : '--:--:--'}
                        </span>
                      </>
                    ) : isEndedLocked ? (
                      <>
                        <CalendarClock className="h-4 w-4" aria-hidden="true" />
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
                </div>
              );
            })
          )}
        </section>
      </div>
    </main>
  );
}

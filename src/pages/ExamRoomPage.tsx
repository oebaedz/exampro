import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  connectStudentRealtime,
  type StudentRealtimeHandle,
} from '../lib/realtime';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';
import type { Exam, OptionKey, StudentAttempt } from '../types/exam';

function formatRemainingTime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function QuestionGridLegend() {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
      <div className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded bg-app-accent border border-app-accent inline-block" />
        <span>Terjawab</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded bg-amber-50 border border-amber-400 inline-block" />
        <span>Ragu</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded bg-slate-50 border border-slate-300 inline-block" />
        <span>Kosong</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded bg-white ring-2 ring-slate-900 inline-block" />
        <span>Aktif</span>
      </div>
    </div>
  );
}

export default function ExamRoomPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { settings, setSettingsState } = useAppSettings();
  const toast = useToast();
  const navState = location.state as
    | { attempt?: StudentAttempt; exam?: Exam }
    | undefined;

  const [exam, setExam] = useState<Exam | null>(navState?.exam || null);
  const [attempt, setAttempt] = useState<StudentAttempt | null>(
    navState?.attempt || null,
  );
  const [answers, setAnswers] = useState<Record<string, OptionKey>>(
    navState?.attempt?.answers || {},
  );
  const [doubtfulIds, setDoubtfulIds] = useState<string[]>(
    navState?.attempt?.doubtfulIds || [],
  );
  const [currentIdx, setCurrentIdx] = useState<number>(
    navState?.attempt?.currentQuestionIndex || 0,
  );
  const [loading, setLoading] = useState(!navState?.attempt || !navState?.exam);
  const [error, setError] = useState('');
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showMobileNav, setShowMobileNav] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tabWarning, setTabWarning] = useState<number | null>(null);
  const [isBlocked, setIsBlocked] = useState<boolean>(
    Boolean(navState?.attempt?.isBlocked),
  );
  const [checkingUnlock, setCheckingUnlock] = useState(false);

  const realtimeRef = useRef<StudentRealtimeHandle | null>(null);
  const autoSubmittedRef = useRef(false);
  const lastSwitchReportRef = useRef<number>(0);
  const mountedAtRef = useRef<number>(Date.now());
  const tabSwitchCountRef = useRef<number>(
    navState?.attempt?.tabSwitchCount || 0,
  );
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const serverCount = attempt?.tabSwitchCount ?? 0;
    tabSwitchCountRef.current = Math.max(
      tabSwitchCountRef.current,
      serverCount,
      tabWarning ?? 0,
    );
  }, [attempt?.tabSwitchCount, tabWarning]);

  // Restore session on page refresh
  useEffect(() => {
    if (exam && attempt) {
      setIsBlocked(Boolean(attempt.isBlocked));
      setLoading(false);
      return;
    }
    if (!examId) return;
    const savedAttemptId = sessionStorage.getItem(`scolaujian_attempt_${examId}`);
    if (!savedAttemptId) {
      navigate('/', { replace: true });
      return;
    }

    let active = true;
    api
      .getAttemptDetail(savedAttemptId)
      .then((res) => {
        if (!active) return;
        if (res.attempt.status !== 'in_progress') {
          navigate(`/ujian/${examId}/hasil/${savedAttemptId}`, { replace: true });
          return;
        }
        setAttempt(res.attempt);
        setIsBlocked(Boolean(res.attempt.isBlocked));
        setAnswers(res.attempt.answers || {});
        setDoubtfulIds(res.attempt.doubtfulIds || []);
        setCurrentIdx(res.attempt.currentQuestionIndex || 0);

        return api.getExamById(examId, false).then((examRes) => {
          if (!active) return;
          const orderedIds = res.attempt.questionOrder;
          if (orderedIds.length > 0) {
            const qMap = new Map(examRes.exam.questions.map((q) => [q.id, q]));
            examRes.exam.questions = orderedIds
              .map((id) => qMap.get(id))
              .filter((q): q is NonNullable<typeof q> => Boolean(q));
          }
          setExam(examRes.exam);
        });
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Sesi ujian tidak dapat dipulihkan.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [examId, exam, attempt, navigate]);

  const handleSubmitExam = useCallback(
    async (timedOut = false) => {
      if (!attempt || !examId || submitting) return;
      setSubmitting(true);
      try {
        await api.submitAttempt(attempt.id, {
          answers,
          doubtfulIds,
          timedOut,
        });
        navigate(`/ujian/${examId}/hasil/${attempt.id}`, { replace: true });
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Gagal mengumpulkan ujian.';
        setError(msg);
        toast.error(msg);
        setSubmitting(false);
      }
    },
    [attempt, examId, answers, doubtfulIds, navigate, submitting, toast],
  );

  // Countdown timer (respects both durationMinutes and scheduledEnd window)
  useEffect(() => {
    if (!exam || !attempt) return;
    const startedMs = new Date(attempt.startedAt).getTime();
    const durationEndMs = startedMs + exam.durationMinutes * 60 * 1000;
    const scheduledEndMs = exam.scheduledEnd
      ? Date.parse(exam.scheduledEnd)
      : Number.NaN;
    const endMs = !Number.isNaN(scheduledEndMs)
      ? Math.min(durationEndMs, scheduledEndMs)
      : durationEndMs;

    const updateTimer = () => {
      const diffSec = Math.floor((endMs - Date.now()) / 1000);
      setRemainingSeconds(Math.max(0, diffSec));
      if (diffSec <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        void handleSubmitExam(true);
      }
    };

    updateTimer();
    const timer = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(timer);
  }, [exam, attempt, handleSubmitExam]);

  // Real-time progress + block/unblock/reset/settings sync (Supabase Realtime or local WS)
  useEffect(() => {
    if (!attempt?.id || !examId) return;
    const handle = connectStudentRealtime(attempt.id, examId, {
      onBlocked: (nextAttempt) => {
        setAttempt(nextAttempt);
        setIsBlocked(true);
        setTabWarning(nextAttempt.tabSwitchCount);
      },
      onUnblocked: (nextAttempt) => {
        setAttempt(nextAttempt);
        setIsBlocked(false);
        toast.success(
          'Blokir sesi telah dibuka oleh pengawas. Silakan lanjutkan mengerjakan.',
          'Blokir Dibuka',
        );
      },
      onForceSubmitted: (submittedAttempt) => {
        setAttempt(submittedAttempt);
        setShowConfirmModal(false);
        toast.info(
          'Ujian Anda telah dikumpulkan oleh pengawas.',
          'Ujian Selesai',
        );
        navigate(`/ujian/${examId}/hasil/${submittedAttempt.id}`, {
          replace: true,
        });
      },
      onReset: () => {
        sessionStorage.removeItem(`scolaujian_attempt_${examId}`);
        toast.warning(
          'Sesi ujian Anda direset oleh pengawas.',
          'Sesi Direset',
        );
        navigate('/', {
          replace: true,
          state: {
            notice:
              'Sesi ujian Anda telah direset oleh pengawas. Silakan mulai ulang ujian jika diperlukan.',
          },
        });
      },
      onSettingsUpdated: (nextSettings) => {
        setSettingsState(nextSettings);
      },
    });
    realtimeRef.current = handle;

    return () => {
      handle.cleanup();
      if (realtimeRef.current === handle) {
        realtimeRef.current = null;
      }
    };
  }, [attempt?.id, examId, navigate, setSettingsState, toast]);

  // Tab & App Switch Detection (respects settings.blockTabSwitch & settings.tabSwitchLimit)
  const activeAttemptId = attempt?.id;
  const activeAttemptStatus = attempt?.status;
  useEffect(() => {
    if (!activeAttemptId || activeAttemptStatus !== 'in_progress') return;

    const threshold = Math.max(1, settings.tabSwitchLimit || 1);

    const clearBlurTimer = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };

    const reportTabOrAppSwitch = () => {
      clearBlurTimer();
      if (Date.now() - mountedAtRef.current < 1200) return;
      const now = Date.now();
      if (now - lastSwitchReportRef.current < 1100) return;
      lastSwitchReportRef.current = now;

      const nextCount = tabSwitchCountRef.current + 1;
      tabSwitchCountRef.current = nextCount;
      setTabWarning(nextCount);
      setAttempt((prev) =>
        prev ? { ...prev, tabSwitchCount: nextCount } : prev,
      );

      if (settings.blockTabSwitch && nextCount >= threshold) {
        setIsBlocked(true);
      } else {
        toast.warning(
          settings.blockTabSwitch && threshold > 1
            ? `Peringatan pindah tab (${nextCount}/${threshold}). Pada pelanggaran ke-${threshold}, layar akan terkunci.`
            : `Perpindahan tab tercatat (${nextCount}x). Tetap berada di layar ujian.`,
          'Peringatan Pindah Tab',
        );
      }

      const sentViaSocket = realtimeRef.current?.sendTabSwitch();
      if (!sentViaSocket) {
        void api
          .reportTabSwitch(activeAttemptId)
          .then((res) => {
            setAttempt(res.attempt);
            setIsBlocked(Boolean(res.attempt.isBlocked));
          })
          .catch(() => {});
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        reportTabOrAppSwitch();
      } else {
        clearBlurTimer();
      }
    };

    const onWindowBlur = () => {
      if (Date.now() - mountedAtRef.current < 1200) return;
      clearBlurTimer();
      const isCoarsePointer =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const graceMs = isCoarsePointer ? 1500 : 1100;
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!document.hasFocus() && !document.hidden) {
          reportTabOrAppSwitch();
        }
      }, graceMs);
    };

    const onWindowFocus = () => {
      clearBlurTimer();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      clearBlurTimer();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [
    activeAttemptId,
    activeAttemptStatus,
    settings.blockTabSwitch,
    settings.tabSwitchLimit,
    toast,
  ]);

  async function handleManualCheckStatus() {
    if (!attempt || !examId) return;
    setCheckingUnlock(true);
    try {
      const res = await api.getAttemptDetail(attempt.id);
      setAttempt(res.attempt);
      const stillBlocked = Boolean(res.attempt.isBlocked);
      setIsBlocked(stillBlocked);
      if (res.attempt.status !== 'in_progress') {
        navigate(`/ujian/${examId}/hasil/${attempt.id}`, { replace: true });
      } else if (!stillBlocked) {
        toast.success('Sesi ujian sudah dibuka kembali oleh pengawas.');
      } else {
        toast.info('Sesi masih terblokir. Minta pengawas untuk membuka blokir.');
      }
    } catch {
      sessionStorage.removeItem(`scolaujian_attempt_${examId}`);
      toast.warning('Sesi ujian Anda telah direset oleh pengawas.');
      navigate('/', {
        replace: true,
        state: {
          notice:
            'Sesi ujian Anda telah direset oleh pengawas. Silakan masuk kembali.',
        },
      });
    } finally {
      setCheckingUnlock(false);
    }
  }

  const syncProgress = useCallback(
    (
      nextAnswers: Record<string, OptionKey>,
      nextDoubtful: string[],
      nextIndex: number,
    ) => {
      if (!attempt || !examId || isBlocked) return;
      const sentViaSocket = realtimeRef.current?.sendProgress({
        answers: nextAnswers,
        doubtfulIds: nextDoubtful,
        currentQuestionIndex: nextIndex,
      });
      if (!sentViaSocket) {
        void api
          .saveAttemptProgress(attempt.id, {
            answers: nextAnswers,
            doubtfulIds: nextDoubtful,
            currentQuestionIndex: nextIndex,
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : '';
            if (
              msg.includes('sudah dikumpulkan') ||
              msg.includes('dikumpulkan otomatis')
            ) {
              toast.info(msg);
              navigate(`/ujian/${examId}/hasil/${attempt.id}`, {
                replace: true,
              });
            }
          });
      }
    },
    [attempt, examId, isBlocked, navigate, toast],
  );

  const questions = exam?.questions || [];
  const currentQuestion = questions[currentIdx] || null;

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answers[q.id])).length,
    [questions, answers],
  );
  const unansweredCount = Math.max(0, questions.length - answeredCount);

  const safePromptHtml = useMemo(() => {
    if (!currentQuestion) return '';
    if (currentQuestion.promptHtml) {
      return sanitizeQuestionHtml(currentQuestion.promptHtml);
    }
    return '';
  }, [currentQuestion]);

  function selectAnswer(questionId: string, key: OptionKey) {
    if (isBlocked) return;
    const nextAnswers = { ...answers, [questionId]: key };
    setAnswers(nextAnswers);
    syncProgress(nextAnswers, doubtfulIds, currentIdx);
  }

  function toggleDoubtful(questionId: string) {
    if (isBlocked) return;
    const exists = doubtfulIds.includes(questionId);
    const nextDoubtful = exists
      ? doubtfulIds.filter((id) => id !== questionId)
      : [...doubtfulIds, questionId];
    setDoubtfulIds(nextDoubtful);
    syncProgress(answers, nextDoubtful, currentIdx);
  }

  function goToQuestion(idx: number) {
    if (isBlocked || idx < 0 || idx >= questions.length) return;
    setCurrentIdx(idx);
    setShowMobileNav(false);
    syncProgress(answers, doubtfulIds, idx);
  }

  if (loading) {
    return (
      <div
        className="min-h-screen bg-slate-50 flex flex-col animate-pulse"
        aria-busy="true"
        aria-label="Memuat ruang ujian"
      >
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="space-y-1.5">
              <div className="h-4 w-40 rounded bg-slate-200" />
              <div className="h-3 w-32 rounded bg-slate-100" />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-8 w-20 rounded-lg bg-slate-200" />
              <div className="h-9 w-24 rounded-lg bg-slate-200" />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 space-y-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="h-6 w-28 rounded-lg bg-slate-200" />
                <div className="h-4 w-24 rounded bg-slate-100" />
              </div>

              <div className="space-y-2.5">
                <div className="h-4 w-full rounded bg-slate-200" />
                <div className="h-4 w-11/12 rounded bg-slate-200" />
                <div className="h-4 w-3/4 rounded bg-slate-100" />
              </div>

              <div className="space-y-3">
                {[1, 2, 3, 4].map((opt) => (
                  <div
                    key={opt}
                    className="h-14 w-full rounded-xl border border-slate-200 bg-slate-50"
                  />
                ))}
              </div>
            </section>

            <aside className="hidden lg:block lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="h-4 w-36 rounded bg-slate-200" />
              <div className="grid grid-cols-5 gap-2">
                {Array.from({ length: 15 }).map((_, idx) => (
                  <div key={idx} className="h-10 rounded-lg bg-slate-100" />
                ))}
              </div>
            </aside>
          </div>
        </main>
      </div>
    );
  }

  if (error || !exam || !attempt || !currentQuestion) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-sm w-full rounded-2xl border border-slate-200 bg-white p-6 text-center">
          <p className="font-display text-lg font-bold text-slate-900">
            Sesi Ujian Tidak Tersedia
          </p>
          <p className="mt-2 text-sm text-slate-600">
            {error || 'Silakan kembali ke halaman login peserta.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="mt-5 w-full min-h-[44px] rounded-xl bg-app-accent px-5 py-2.5 text-sm font-semibold"
          >
            Kembali ke Login Peserta
          </button>
        </div>
      </div>
    );
  }

  const isLowTime = remainingSeconds !== null && remainingSeconds <= 300;
  const isCurrentDoubtful = doubtfulIds.includes(currentQuestion.id);
  const tabLimit = Math.max(1, settings.tabSwitchLimit || 1);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col pb-20 lg:pb-0">
      {/* Mobile-First Compact Sticky Exam Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2.5 px-4 py-2 sm:py-3 sm:px-6">
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
              {exam.subject}
            </h1>
            <p className="text-xs text-slate-500 truncate">
              {attempt.studentName} · {attempt.className}
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs sm:text-sm font-semibold tabular-nums ${
                isLowTime
                  ? 'border-red-300 bg-red-50 text-red-700'
                  : 'border-slate-200 bg-slate-50 text-slate-900'
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {remainingSeconds !== null
                  ? formatRemainingTime(remainingSeconds)
                  : '--:--'}
              </span>
            </div>

            <button
              type="button"
              disabled={isBlocked}
              onClick={() => setShowConfirmModal(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-app-accent px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Selesai</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 sm:py-8">
        {tabWarning !== null && !isBlocked && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <span>
                {settings.blockTabSwitch && tabLimit > 1
                  ? `Peringatan pindah tab/aplikasi (${tabWarning}/${tabLimit}). Pada pelanggaran ke-${tabLimit}, layar ujian akan terkunci.`
                  : `Perpindahan tab/aplikasi tercatat (${tabWarning}x). Tetap berada di layar ujian.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setTabWarning(null)}
              className="text-xs font-semibold underline shrink-0"
            >
              Tutup
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Question Stage */}
          <section className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                Soal {currentIdx + 1} / {questions.length}
              </span>

              <button
                type="button"
                onClick={() => toggleDoubtful(currentQuestion.id)}
                className={`inline-flex min-h-[40px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  isCurrentDoubtful
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isCurrentDoubtful ? 'Ragu-Ragu' : 'Tandai Ragu'}</span>
              </button>
            </div>

            {/* Question Prompt with Embedded Images & Tables */}
            <div className="mt-5">
              {safePromptHtml ? (
                <div
                  className="rich-content overflow-x-auto text-sm sm:text-base font-medium leading-relaxed text-slate-900"
                  dangerouslySetInnerHTML={{ __html: safePromptHtml }}
                />
              ) : (
                <p className="text-sm sm:text-base font-medium leading-relaxed text-slate-900">
                  {currentQuestion.prompt}
                </p>
              )}
            </div>

            {/* Pilihan Ganda A-D */}
            <div
              className="mt-6 space-y-3"
              role="radiogroup"
              aria-label="Pilihan jawaban"
            >
              {currentQuestion.options.map((opt) => {
                const selected = answers[currentQuestion.id] === opt.key;
                const safeOptHtml = opt.html ? sanitizeQuestionHtml(opt.html) : '';
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => selectAnswer(currentQuestion.id, opt.key)}
                    className={`w-full min-h-[52px] flex items-center gap-3.5 rounded-xl border p-3.5 sm:p-4 text-left transition-colors ${
                      selected
                        ? 'border-app-accent bg-slate-50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-bold ${
                        selected
                          ? 'bg-app-accent'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {opt.key}
                    </span>
                    <div className="flex-1 min-w-0 text-sm sm:text-base leading-snug">
                      {safeOptHtml ? (
                        <div
                          className="rich-content overflow-x-auto"
                          dangerouslySetInnerHTML={{ __html: safeOptHtml }}
                        />
                      ) : (
                        <span>{opt.text}</span>
                      )}
                    </div>
                    {selected && (
                      <Check
                        className="h-4 w-4 shrink-0 text-app-accent"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Desktop Next/Prev Controls */}
            <div className="hidden lg:flex mt-8 items-center justify-between border-t border-slate-100 pt-6">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => goToQuestion(currentIdx - 1)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Sebelumnya</span>
              </button>

              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => goToQuestion(currentIdx + 1)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  <span>Selanjutnya</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowConfirmModal(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-5 py-2 text-sm font-semibold"
                >
                  <span>Kumpulkan Ujian</span>
                </button>
              )}
            </div>
          </section>

          {/* Desktop Question Grid Sidebar */}
          <aside className="hidden lg:block lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <h2 className="font-display text-sm font-bold text-slate-900">
                Nomor Soal
              </h2>
              <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                {answeredCount}/{questions.length} Terjawab
              </span>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2.5">
              {questions.map((q, idx) => {
                const isAnswered = Boolean(answers[q.id]);
                const isDoubt = doubtfulIds.includes(q.id);
                const isCurrent = idx === currentIdx;

                let cellStyle =
                  'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300';
                if (isDoubt) {
                  cellStyle =
                    'border-amber-400 bg-amber-50 text-amber-900 font-semibold';
                } else if (isAnswered) {
                  cellStyle =
                    'border-app-accent bg-app-accent font-semibold';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => goToQuestion(idx)}
                    className={`h-10 rounded-lg border font-mono text-sm tabular-nums ${cellStyle} ${
                      isCurrent ? 'ring-2 ring-slate-900 ring-offset-2' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <QuestionGridLegend />
          </aside>
        </div>
      </main>

      {/* Mobile Bottom Thumb Bar (Consistent Bahasa Indonesia labels) */}
      <nav className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-slate-200 bg-white/95 backdrop-blur-sm px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={currentIdx === 0}
            onClick={() => goToQuestion(currentIdx - 1)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span className="ml-1">Seb.</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMobileNav(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-xs font-semibold text-slate-800 tabular-nums"
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            <span>
              {answeredCount}/{questions.length}
            </span>
          </button>

          {currentIdx < questions.length - 1 ? (
            <button
              type="button"
              onClick={() => goToQuestion(currentIdx + 1)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white"
            >
              <span className="mr-1">Lanjut</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-app-accent px-4 text-sm font-semibold"
            >
              Kumpulkan
            </button>
          )}
        </div>
      </nav>

      {/* Mobile Question Grid Drawer */}
      {showMobileNav && (
        <div className="fixed inset-0 z-40 lg:hidden flex items-end bg-slate-900/50">
          <div className="w-full rounded-t-2xl bg-white p-6 max-h-[75vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="font-display text-base font-bold text-slate-900">
                Pilih Nomor Soal ({answeredCount}/{questions.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowMobileNav(false)}
                aria-label="Tutup daftar soal"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-5 gap-2.5">
              {questions.map((q, idx) => {
                const isAnswered = Boolean(answers[q.id]);
                const isDoubt = doubtfulIds.includes(q.id);
                const isCurrent = idx === currentIdx;
                let cellStyle = 'border-slate-200 bg-slate-50 text-slate-700';
                if (isDoubt) {
                  cellStyle =
                    'border-amber-400 bg-amber-50 text-amber-900 font-semibold';
                } else if (isAnswered) {
                  cellStyle =
                    'border-app-accent bg-app-accent font-semibold';
                }
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => goToQuestion(idx)}
                    className={`h-11 rounded-xl border font-mono text-sm tabular-nums ${cellStyle} ${
                      isCurrent ? 'ring-2 ring-slate-900' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <QuestionGridLegend />
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showConfirmModal && !isBlocked && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-w-sm w-full rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Kumpulkan Jawaban?
            </h2>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">Soal terjawab</span>
                <strong className="font-mono text-slate-900 tabular-nums">
                  {answeredCount} / {questions.length}
                </strong>
              </div>
              {unansweredCount > 0 && (
                <div className="flex justify-between text-red-700">
                  <span>Belum dijawab (kosong)</span>
                  <strong className="font-mono tabular-nums">
                    {unansweredCount} soal
                  </strong>
                </div>
              )}
              {doubtfulIds.length > 0 && (
                <div className="flex justify-between text-amber-800">
                  <span>Ditandai Ragu-Ragu</span>
                  <strong className="font-mono tabular-nums">
                    {doubtfulIds.length} soal
                  </strong>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Jawaban tidak dapat diubah setelah dikumpulkan. Pastikan seluruh soal
              telah diperiksa kembali.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[44px] w-full sm:w-auto rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitExam(false)}
                className="min-h-[44px] w-full sm:w-auto rounded-xl bg-app-accent px-5 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {submitting ? 'Memproses...' : 'Ya, Kumpulkan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Tab/App Switch Block Overlay */}
      {isBlocked && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-4 text-slate-900"
        >
          <div className="max-w-md w-full rounded-2xl border border-red-200 bg-white p-6 sm:p-8 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-700">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>

            <h2 className="font-display text-xl font-bold text-slate-900">
              Akses Ujian Terblokir Sementara
            </h2>

            <p className="text-sm text-slate-600 leading-relaxed">
              Sistem mendeteksi perpindahan tab atau aplikasi saat ujian
              berlangsung. Hubungi pengawas ujian untuk membuka blokir atau mereset
              sesi Anda.
            </p>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 space-y-1">
              <p className="font-semibold text-slate-900">
                {attempt.studentName} ({attempt.participantNumber})
              </p>
              <p className="font-mono tabular-nums text-red-700">
                Perpindahan terdeteksi: {tabWarning ?? attempt.tabSwitchCount}x
              </p>
            </div>

            <button
              type="button"
              disabled={checkingUnlock}
              onClick={() => void handleManualCheckStatus()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${checkingUnlock ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {checkingUnlock ? 'Memeriksa Status...' : 'Periksa Status Sesi'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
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
import type {
  Exam,
  OptionKey,
  SnapshotTrigger,
  StudentAttempt,
} from '../types/exam';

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
  const [cameraRequiredBlocked, setCameraRequiredBlocked] = useState(false);
  const [cameraGateError, setCameraGateError] = useState('');
  const [cameraRequesting, setCameraRequesting] = useState(false);
  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);

  const realtimeRef = useRef<StudentRealtimeHandle | null>(null);
  const autoSubmittedRef = useRef(false);
  const lastSwitchReportRef = useRef<number>(0);
  const mountedAtRef = useRef<number>(Date.now());
  const tabSwitchCountRef = useRef<number>(
    navState?.attempt?.tabSwitchCount || 0,
  );
  const blurTimerRef = useRef<number | null>(null);
  const isAwayRef = useRef(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraPromptingRef = useRef(false);
  const cameraDisposingRef = useRef(false);
  const currentIdxRef = useRef(currentIdx);
  currentIdxRef.current = currentIdx;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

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

  const captureAndUploadSnapshot = useCallback(
    async (trigger: SnapshotTrigger): Promise<void> => {
      if (!attempt?.id) return;
      if (attempt.status !== 'in_progress' && trigger !== 'submit') return;

      const video = videoRef.current;
      const stream = cameraStreamRef.current;
      if (!video || !stream || video.readyState < 2 || video.videoWidth === 0) {
        if (trigger === 'camera_lost') {
          await api
            .uploadAttemptSnapshot(attempt.id, {
              trigger: 'camera_lost',
              questionIndex: currentIdxRef.current,
              isDark: true,
            })
            .catch(() => {});
        }
        return;
      }

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const targetWidth = 320;
      const targetHeight = Math.max(
        180,
        Math.round((video.videoHeight / Math.max(1, video.videoWidth)) * targetWidth) ||
          240,
      );
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

      // Fast dark/covered camera pixel check (<1ms)
      let isDark = false;
      try {
        const pixels = ctx.getImageData(0, 0, targetWidth, targetHeight).data;
        let darkCount = 0;
        let sampleCount = 0;
        for (let i = 0; i < pixels.length; i += 16) {
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (luma < 18) darkCount += 1;
          sampleCount += 1;
        }
        isDark = sampleCount > 0 && darkCount / sampleCount >= 0.94;
      } catch {
        isDark = false;
      }

      const effectiveTrigger: SnapshotTrigger =
        trigger === 'interval' && isDark ? 'camera_dark' : trigger;
      const imageDataUrl = canvas.toDataURL('image/jpeg', 0.62);

      await api
        .uploadAttemptSnapshot(attempt.id, {
          imageDataUrl,
          trigger: effectiveTrigger,
          questionIndex: currentIdxRef.current,
          isDark,
        })
        .catch(() => {});
    },
    [attempt?.id, attempt?.status],
  );

  const captureRef = useRef(captureAndUploadSnapshot);
  captureRef.current = captureAndUploadSnapshot;

  const stopCameraStream = useCallback(() => {
    cameraDisposingRef.current = true;
    const stream = cameraStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleSubmitExam = useCallback(
    async (timedOut = false) => {
      if (!attempt || !examId || submitting) return;
      setSubmitting(true);
      try {
        if (cameraStreamRef.current) {
          await Promise.race([
            captureRef.current('submit'),
            new Promise((resolve) => window.setTimeout(resolve, 750)),
          ]);
        }
        stopCameraStream();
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
    [attempt, examId, answers, doubtfulIds, navigate, stopCameraStream, submitting, toast],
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
        isAwayRef.current = false;
        tabSwitchCountRef.current = nextAttempt.tabSwitchCount;
        setTabWarning(nextAttempt.tabSwitchCount);
      },
      onUnblocked: (nextAttempt) => {
        setAttempt(nextAttempt);
        setIsBlocked(false);
        setTabWarning(null);
        isAwayRef.current = false;
        lastSwitchReportRef.current = Date.now();
        tabSwitchCountRef.current = nextAttempt.tabSwitchCount;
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
    if (
      !activeAttemptId ||
      activeAttemptStatus !== 'in_progress' ||
      isBlocked ||
      cameraRequiredBlocked ||
      submitting
    ) {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      isAwayRef.current = false;
      return;
    }

    mountedAtRef.current = Date.now();
    isAwayRef.current = false;

    const clearBlurTimer = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };

    const reportTabOrAppSwitch = () => {
      clearBlurTimer();
      if (cameraPromptingRef.current || isAwayRef.current) return;
      if (Date.now() - mountedAtRef.current < 1200) return;
      const now = Date.now();
      if (now - lastSwitchReportRef.current < 1100) return;
      lastSwitchReportRef.current = now;
      isAwayRef.current = true;

      void captureRef.current('tab_switch');

      const threshold = Math.max(1, settings.tabSwitchLimit || 1);
      const nextCount = tabSwitchCountRef.current + 1;
      tabSwitchCountRef.current = nextCount;
      setTabWarning(nextCount);
      setAttempt((prev) =>
        prev ? { ...prev, tabSwitchCount: nextCount } : prev,
      );

      if (settings.blockTabSwitch && nextCount >= threshold) {
        setIsBlocked(true);
      }

      void api
        .reportTabSwitch(activeAttemptId)
        .then((res) => {
          const serverAttempt = res.attempt;
          const serverLimit = Math.max(
            1,
            res.tabSwitchLimit ?? settings.tabSwitchLimit ?? 1,
          );
          const serverBlockEnabled =
            res.blockTabSwitch ?? settings.blockTabSwitch;

          tabSwitchCountRef.current = serverAttempt.tabSwitchCount;
          setAttempt(serverAttempt);
          setIsBlocked(Boolean(serverAttempt.isBlocked));

          const currentSettings = settingsRef.current;
          if (
            (res.blockTabSwitch !== undefined &&
              res.blockTabSwitch !== currentSettings.blockTabSwitch) ||
            (res.tabSwitchLimit !== undefined &&
              res.tabSwitchLimit !== currentSettings.tabSwitchLimit)
          ) {
            setSettingsState({
              ...currentSettings,
              blockTabSwitch: serverBlockEnabled,
              tabSwitchLimit: serverLimit,
            });
          }

          if (serverAttempt.isBlocked) {
            setTabWarning(serverAttempt.tabSwitchCount);
          } else {
            const count = serverAttempt.tabSwitchCount;
            setTabWarning(count > 0 ? count : null);
            toast.warning(
              serverBlockEnabled && serverLimit > 1 && count < serverLimit
                ? `Peringatan pindah tab (${count}/${serverLimit}). Pada pelanggaran ke-${serverLimit}, layar akan terkunci.`
                : `Perpindahan tab tercatat (${count}x). Tetap berada di layar ujian.`,
              'Peringatan Pindah Tab',
            );
          }
        })
        .catch(() => {
          if (!(settings.blockTabSwitch && nextCount >= threshold)) {
            toast.warning(
              settings.blockTabSwitch && threshold > 1 && nextCount < threshold
                ? `Peringatan pindah tab (${nextCount}/${threshold}). Pada pelanggaran ke-${threshold}, layar akan terkunci.`
                : `Perpindahan tab tercatat (${nextCount}x). Tetap berada di layar ujian.`,
              'Peringatan Pindah Tab',
            );
          }
        });
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        reportTabOrAppSwitch();
      } else {
        clearBlurTimer();
        isAwayRef.current = false;
      }
    };

    const onWindowBlur = () => {
      if (cameraPromptingRef.current || isAwayRef.current) return;
      if (Date.now() - mountedAtRef.current < 1200) return;
      clearBlurTimer();
      const isCoarsePointer =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const graceMs = isCoarsePointer ? 1500 : 1100;
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (
          !cameraPromptingRef.current &&
          !isAwayRef.current &&
          !document.hasFocus() &&
          !document.hidden
        ) {
          reportTabOrAppSwitch();
        }
      }, graceMs);
    };

    const onWindowFocus = () => {
      clearBlurTimer();
      isAwayRef.current = false;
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
    isBlocked,
    cameraRequiredBlocked,
    submitting,
    settings.blockTabSwitch,
    settings.tabSwitchLimit,
    setSettingsState,
    toast,
  ]);

  // Silent Stealth Camera Snapshot Proctoring (no in-exam indicator/overlay during test)
  const examCameraMode = exam?.cameraMode || 'off';
  useEffect(() => {
    if (
      !activeAttemptId ||
      activeAttemptStatus !== 'in_progress' ||
      examCameraMode === 'off'
    ) {
      return;
    }

    const attemptId = activeAttemptId;
    let cancelled = false;
    let intervalTimer: number | null = null;
    let splitTimer: number | null = null;
    let startTimer: number | null = null;
    cameraDisposingRef.current = false;

    let baselineWidth = window.innerWidth;
    let baselineHeight = window.innerHeight;
    let lastSplitCaptureAt = 0;

    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const wasLandscape = baselineWidth > baselineHeight;
      const nowLandscape = w > h;
      if (wasLandscape !== nowLandscape) {
        baselineWidth = w;
        baselineHeight = h;
        return;
      }
      const heightShrunk = h < baselineHeight * 0.7;
      const widthShrunk = w < baselineWidth * 0.7;
      if (heightShrunk || widthShrunk) {
        if (splitTimer !== null) window.clearTimeout(splitTimer);
        splitTimer = window.setTimeout(() => {
          if (cancelled || Date.now() - lastSplitCaptureAt < 20000) return;
          lastSplitCaptureAt = Date.now();
          void captureRef.current('split_screen');
        }, 650);
      }
    };

    const scheduleNextJitter = () => {
      if (cancelled) return;
      const delayMs = 45000 + Math.floor(Math.random() * 30000);
      intervalTimer = window.setTimeout(() => {
        if (cancelled) return;
        void captureRef.current('interval').finally(() => {
          scheduleNextJitter();
        });
      }, delayMs);
    };

    async function initCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (examCameraMode === 'required') {
          setCameraRequiredBlocked(true);
          setCameraGateError(
            'Browser atau perangkat Anda tidak mendukung akses kamera yang diwajibkan untuk ujian ini.',
          );
        } else {
          void api
            .uploadAttemptSnapshot(attemptId, {
              trigger: 'camera_lost',
              questionIndex: currentIdxRef.current,
              isDark: true,
            })
            .catch(() => {});
        }
        return;
      }

      cameraPromptingRef.current = true;
      setCameraRequesting(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 320 },
            height: { ideal: 240 },
          },
          audio: false,
        });

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        cameraStreamRef.current = stream;
        setCameraRequiredBlocked(false);
        setCameraGateError('');
        mountedAtRef.current = Date.now();

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }

        const primaryTrack = stream.getVideoTracks()[0];
        if (primaryTrack) {
          primaryTrack.onended = () => {
            if (cancelled || cameraDisposingRef.current) return;
            void api
              .uploadAttemptSnapshot(attemptId, {
                trigger: 'camera_lost',
                questionIndex: currentIdxRef.current,
                isDark: true,
              })
              .catch(() => {});
          };
        }

        startTimer = window.setTimeout(() => {
          if (!cancelled) {
            void captureRef.current('start');
          }
        }, 600);
        scheduleNextJitter();
        window.addEventListener('resize', handleResize);
      } catch {
        if (cancelled) return;
        if (examCameraMode === 'required') {
          setCameraRequiredBlocked(true);
          setCameraGateError(
            'Izin kamera ditolak atau sedang digunakan aplikasi lain. Aktifkan izin kamera browser untuk melanjutkan ujian.',
          );
        } else {
          void api
            .uploadAttemptSnapshot(attemptId, {
              trigger: 'camera_lost',
              questionIndex: currentIdxRef.current,
              isDark: true,
            })
            .catch(() => {});
        }
      } finally {
        cameraPromptingRef.current = false;
        mountedAtRef.current = Date.now();
        if (!cancelled) setCameraRequesting(false);
      }
    }

    void initCamera();

    return () => {
      cancelled = true;
      cameraPromptingRef.current = false;
      if (intervalTimer !== null) window.clearTimeout(intervalTimer);
      if (splitTimer !== null) window.clearTimeout(splitTimer);
      if (startTimer !== null) window.clearTimeout(startTimer);
      window.removeEventListener('resize', handleResize);
      stopCameraStream();
    };
  }, [activeAttemptId, activeAttemptStatus, examCameraMode, cameraRetryNonce, stopCameraStream]);

  async function handleManualCheckStatus() {
    if (!attempt || !examId) return;
    setCheckingUnlock(true);
    try {
      const res = await api.getAttemptDetail(attempt.id);
      setAttempt(res.attempt);
      tabSwitchCountRef.current = res.attempt.tabSwitchCount;
      const stillBlocked = Boolean(res.attempt.isBlocked);
      setIsBlocked(stillBlocked);
      if (res.attempt.status !== 'in_progress') {
        navigate(`/ujian/${examId}/hasil/${attempt.id}`, { replace: true });
      } else if (!stillBlocked) {
        setTabWarning(null);
        isAwayRef.current = false;
        lastSwitchReportRef.current = Date.now();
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

  if (cameraRequiredBlocked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-800">
            <Camera className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Izin Kamera Diperlukan
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {cameraGateError ||
              'Paket ujian ini mewajibkan verifikasi kamera perangkat di awal sesi sebelum soal dapat dibuka.'}
          </p>
          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              disabled={cameraRequesting}
              onClick={() => setCameraRetryNonce((n) => n + 1)}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-app-accent px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${cameraRequesting ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {cameraRequesting ? 'Memeriksa Kamera...' : 'Izinkan Kamera & Lanjutkan'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Kembali ke Portal Peserta
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isLowTime = remainingSeconds !== null && remainingSeconds <= 300;
  const isCurrentDoubtful = doubtfulIds.includes(currentQuestion.id);
  const tabLimit = Math.max(1, settings.tabSwitchLimit || 1);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col pb-20 lg:pb-0">
      {/* Offscreen video element for silent snapshot capture (zero visual indicator) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none fixed -top-[9999px] left-0 h-px w-px opacity-0"
      />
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
                {settings.blockTabSwitch && tabLimit > 1 && tabWarning < tabLimit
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

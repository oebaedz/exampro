import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  HelpCircle,
  LayoutGrid,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Unlock,
  UserX,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import ConfirmDialog from '../components/ConfirmDialog';
import PaginationBar from '../components/PaginationBar';
import { api } from '../lib/api';
import {
  compareClassNames,
  examMatchesClass,
  formatAttemptDuration,
} from '../lib/examUtils';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import { useToast } from '../lib/toastContext';
import type {
  AttemptSnapshot,
  Exam,
  OptionKey,
  Question,
  SnapshotTrigger,
  StudentAttempt,
  StudentParticipant,
} from '../types/exam';

function getSnapshotTriggerMeta(trigger: SnapshotTrigger): {
  label: string;
  alert: boolean;
} {
  switch (trigger) {
    case 'start':
      return { label: 'Awal Ujian', alert: false };
    case 'interval':
      return { label: 'Berkala', alert: false };
    case 'submit':
      return { label: 'Selesai Ujian', alert: false };
    case 'tab_switch':
      return { label: 'Pindah Tab', alert: true };
    case 'split_screen':
      return { label: 'Layar Belah', alert: true };
    case 'camera_dark':
      return { label: 'Kamera Gelap', alert: true };
    case 'camera_lost':
      return { label: 'Kamera Mati', alert: true };
    default:
      return { label: 'Snapshot', alert: false };
  }
}

type MonitorViewMode = 'students' | 'questions';
type StatusFilter = 'all' | 'in_progress' | 'blocked' | 'completed' | 'not_started';

interface NotStartedEntry {
  key: string;
  participant: StudentParticipant;
  exam: Exam;
}

interface QuestionLiveRow {
  question: Question;
  displayIndex: number;
  viewingStudents: StudentAttempt[];
  answeredCount: number;
  correctCount: number;
  doubtfulCount: number;
  optionCounts: Record<OptionKey, number>;
  unansweredCount: number;
  accuracyPct: number;
  totalAttempts: number;
  studentEntries: {
    attempt: StudentAttempt;
    selected: OptionKey | null;
    isDoubtful: boolean;
    isViewing: boolean;
  }[];
}

export default function AdminMonitorPage() {
  const { attempts, exams, participants, refreshAll } =
    useOutletContext<AdminOutletContext>();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const initialExamParam = searchParams.get('examId') || 'all';

  const [viewMode, setViewMode] = useState<MonitorViewMode>('students');
  const [selectedExamId, setSelectedExamId] = useState(initialExamParam);

  useEffect(() => {
    const param = searchParams.get('examId');
    if (param) {
      setSelectedExamId(param);
    }
  }, [searchParams]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [resetTarget, setResetTarget] = useState<StudentAttempt | null>(null);
  const [resetting, setResetting] = useState(false);
  const [forceSubmitTarget, setForceSubmitTarget] =
    useState<StudentAttempt | null>(null);
  const [forceSubmitting, setForceSubmitting] = useState(false);
  const [unblockingIds, setUnblockingIds] = useState<Record<string, boolean>>(
    {},
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasInProgressAttempt = useMemo(
    () => attempts.some((a) => a.status === 'in_progress'),
    [attempts],
  );

  useEffect(() => {
    if (!hasInProgressAttempt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, [hasInProgressAttempt]);

  // Live per-student question inspector modal (tracks ID so updates stream live)
  const [inspectorAttemptId, setInspectorAttemptId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'questions' | 'photos'>(
    'questions',
  );
  const [inspectorQuestionIdx, setInspectorQuestionIdx] = useState<number | null>(
    null,
  );
  const [inspectorSnapshots, setInspectorSnapshots] = useState<
    AttemptSnapshot[]
  >([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [snapshotFilter, setSnapshotFilter] = useState<'all' | 'alerts'>('all');
  const [previewSnapshot, setPreviewSnapshot] =
    useState<AttemptSnapshot | null>(null);

  // Live per-question breakdown modal (tracks questionId so updates stream live)
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);

  const examById = useMemo(() => {
    const map = new Map(exams.map((ex) => [ex.id, ex]));
    return map;
  }, [exams]);

  const effectiveQuestionExam = useMemo(() => {
    if (selectedExamId !== 'all') {
      const found = examById.get(selectedExamId);
      if (found) return found;
    }
    return exams.find((e) => e.status === 'active') || exams[0] || null;
  }, [exams, examById, selectedExamId]);

  const filteredAttempts = useMemo(() => {
    return attempts.filter((a) => {
      if (selectedExamId !== 'all' && a.examId !== selectedExamId) return false;
      if (statusFilter === 'in_progress' && a.status !== 'in_progress') return false;
      if (
        statusFilter === 'blocked' &&
        !(a.status === 'in_progress' && a.isBlocked)
      ) {
        return false;
      }
      if (statusFilter === 'completed' && a.status === 'in_progress') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          a.studentName.toLowerCase().includes(q) ||
          a.participantNumber.toLowerCase().includes(q) ||
          a.className.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [attempts, selectedExamId, statusFilter, searchQuery]);

  const notStartedEntries = useMemo<NotStartedEntry[]>(() => {
    const targetExams =
      selectedExamId !== 'all'
        ? exams.filter((e) => e.id === selectedExamId)
        : exams.filter((e) => e.status === 'active');

    if (targetExams.length === 0 || participants.length === 0) return [];

    const attemptSet = new Set(
      attempts.map(
        (a) => `${a.examId}::${a.participantNumber.trim().toLowerCase()}`,
      ),
    );
    const q = searchQuery.trim().toLowerCase();
    const list: NotStartedEntry[] = [];

    for (const exam of targetExams) {
      for (const participant of participants) {
        if (!examMatchesClass(exam.className, participant.className)) continue;
        const key = `${exam.id}::${participant.participantNumber.trim().toLowerCase()}`;
        if (attemptSet.has(key)) continue;
        if (q) {
          const match =
            participant.fullName.toLowerCase().includes(q) ||
            participant.participantNumber.toLowerCase().includes(q) ||
            participant.className.toLowerCase().includes(q) ||
            exam.subject.toLowerCase().includes(q) ||
            exam.title.toLowerCase().includes(q);
          if (!match) continue;
        }
        list.push({ key, participant, exam });
      }
    }

    return list.sort((a, b) => {
      const clsCmp = compareClassNames(
        a.participant.className,
        b.participant.className,
      );
      if (clsCmp !== 0) return clsCmp;
      return a.participant.fullName.localeCompare(b.participant.fullName, 'id');
    });
  }, [exams, participants, attempts, selectedExamId, searchQuery]);

  const notStartedTotalForBadge = useMemo(() => {
    const targetExams =
      selectedExamId !== 'all'
        ? exams.filter((e) => e.id === selectedExamId)
        : exams.filter((e) => e.status === 'active');
    if (targetExams.length === 0 || participants.length === 0) return 0;
    const attemptSet = new Set(
      attempts.map(
        (a) => `${a.examId}::${a.participantNumber.trim().toLowerCase()}`,
      ),
    );
    let count = 0;
    for (const exam of targetExams) {
      for (const participant of participants) {
        if (!examMatchesClass(exam.className, participant.className)) continue;
        const key = `${exam.id}::${participant.participantNumber.trim().toLowerCase()}`;
        if (!attemptSet.has(key)) count += 1;
      }
    }
    return count;
  }, [exams, participants, attempts, selectedExamId]);

  const activeStudentRowsCount =
    statusFilter === 'not_started'
      ? notStartedEntries.length
      : filteredAttempts.length;
  const totalPages = Math.max(1, Math.ceil(activeStudentRowsCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const startOffset = (safePage - 1) * pageSize;

  const paginatedAttempts = useMemo(
    () => filteredAttempts.slice(startOffset, startOffset + pageSize),
    [filteredAttempts, startOffset, pageSize],
  );
  const paginatedNotStarted = useMemo(
    () => notStartedEntries.slice(startOffset, startOffset + pageSize),
    [notStartedEntries, startOffset, pageSize],
  );

  const metrics = useMemo(() => {
    const scopeExamId =
      viewMode === 'questions' && selectedExamId === 'all' && effectiveQuestionExam
        ? effectiveQuestionExam.id
        : selectedExamId;
    const scope =
      scopeExamId === 'all'
        ? attempts
        : attempts.filter((a) => a.examId === scopeExamId);

    const onlineCount = scope.filter(
      (a) => a.isConnected && a.status === 'in_progress' && !a.isBlocked,
    ).length;
    const inProgressCount = scope.filter((a) => a.status === 'in_progress').length;
    const submittedCount = scope.filter((a) => a.status !== 'in_progress').length;
    const blockedCount = scope.filter(
      (a) => a.status === 'in_progress' && a.isBlocked,
    ).length;

    return { onlineCount, inProgressCount, submittedCount, blockedCount };
  }, [attempts, selectedExamId, viewMode, effectiveQuestionExam]);

  const questionAnalytics = useMemo<QuestionLiveRow[]>(() => {
    if (!effectiveQuestionExam) return [];
    const examAttempts = attempts.filter((a) => {
      if (a.examId !== effectiveQuestionExam.id) return false;
      if (statusFilter === 'in_progress' && a.status !== 'in_progress') return false;
      if (
        statusFilter === 'blocked' &&
        !(a.status === 'in_progress' && a.isBlocked)
      ) {
        return false;
      }
      if (statusFilter === 'completed' && a.status === 'in_progress') return false;
      return true;
    });

    const query = searchQuery.trim().toLowerCase();

    return effectiveQuestionExam.questions
      .map((question, index) => {
        const optionCounts: Record<OptionKey, number> = {
          A: 0,
          B: 0,
          C: 0,
          D: 0,
        };
        const viewingStudents: StudentAttempt[] = [];
        const studentEntries: QuestionLiveRow['studentEntries'] = [];
        let answeredCount = 0;
        let correctCount = 0;
        let doubtfulCount = 0;
        let unansweredCount = 0;

        for (const attempt of examAttempts) {
          // Only count attempts where this question is part of the student's questionOrder (if defined)
          const hasOrder = attempt.questionOrder && attempt.questionOrder.length > 0;
          if (hasOrder && !attempt.questionOrder.includes(question.id)) {
            continue;
          }

          const selected = (attempt.answers?.[question.id] as OptionKey | undefined) || null;
          const isDoubtful = (attempt.doubtfulIds || []).includes(question.id);
          const activeQuestionId =
            attempt.status === 'in_progress'
              ? attempt.questionOrder?.[attempt.currentQuestionIndex]
              : undefined;
          const isViewing = activeQuestionId === question.id;

          if (isViewing) viewingStudents.push(attempt);
          if (isDoubtful) doubtfulCount += 1;
          if (selected && optionCounts[selected] !== undefined) {
            answeredCount += 1;
            optionCounts[selected] += 1;
            if (selected === question.correctOption) {
              correctCount += 1;
            }
          } else {
            unansweredCount += 1;
          }

          studentEntries.push({
            attempt,
            selected,
            isDoubtful,
            isViewing,
          });
        }

        const totalAttempts = studentEntries.length;
        const accuracyPct =
          answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

        return {
          question,
          displayIndex: index + 1,
          viewingStudents,
          answeredCount,
          correctCount,
          doubtfulCount,
          optionCounts,
          unansweredCount,
          accuracyPct,
          totalAttempts,
          studentEntries,
        };
      })
      .filter((row) => {
        if (!query) return true;
        return (
          row.question.prompt.toLowerCase().includes(query) ||
          String(row.displayIndex).includes(query) ||
          String(row.question.number).includes(query)
        );
      });
  }, [effectiveQuestionExam, attempts, statusFilter, searchQuery]);

  const inspectorAttempt = useMemo(
    () =>
      inspectorAttemptId
        ? attempts.find((a) => a.id === inspectorAttemptId) || null
        : null,
    [attempts, inspectorAttemptId],
  );

  const inspectorExam = useMemo(
    () => (inspectorAttempt ? examById.get(inspectorAttempt.examId) || null : null),
    [inspectorAttempt, examById],
  );

  const inspectorQuestions = useMemo(() => {
    if (!inspectorAttempt || !inspectorExam) return [];
    const qMap = new Map(inspectorExam.questions.map((q) => [q.id, q]));
    if (inspectorAttempt.questionOrder && inspectorAttempt.questionOrder.length > 0) {
      return inspectorAttempt.questionOrder
        .map((id) => qMap.get(id))
        .filter((q): q is Question => Boolean(q));
    }
    return inspectorExam.questions;
  }, [inspectorAttempt, inspectorExam]);

  const activeInspectorIdx = useMemo(() => {
    if (!inspectorAttempt || inspectorQuestions.length === 0) return 0;
    const rawIdx =
      inspectorQuestionIdx !== null
        ? inspectorQuestionIdx
        : inspectorAttempt.currentQuestionIndex;
    return Math.max(0, Math.min(rawIdx, inspectorQuestions.length - 1));
  }, [inspectorAttempt, inspectorQuestionIdx, inspectorQuestions.length]);

  const selectedQuestionRow = useMemo(
    () =>
      selectedQuestionId
        ? questionAnalytics.find((row) => row.question.id === selectedQuestionId) ||
          null
        : null,
    [questionAnalytics, selectedQuestionId],
  );

  async function handleManualRefresh() {
    setRefreshing(true);
    try {
      await refreshAll();
      toast.success('Data pemantauan real-time diperbarui.');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal memuat ulang data pemantauan.',
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function handleUnblock(attempt: StudentAttempt) {
    if (unblockingIds[attempt.id]) return;
    setUnblockingIds((prev) => ({ ...prev, [attempt.id]: true }));
    try {
      await api.unblockAttempt(attempt.id);
      await refreshAll();
      toast.success(`Blokir sesi "${attempt.studentName}" berhasil dibuka.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal membuka blokir sesi siswa.',
      );
    } finally {
      setUnblockingIds((prev) => {
        const next = { ...prev };
        delete next[attempt.id];
        return next;
      });
    }
  }

  async function confirmResetAttempt() {
    if (!resetTarget) return;
    setResetting(true);
    const targetName = resetTarget.studentName;
    try {
      await api.deleteAttempt(resetTarget.id);
      if (inspectorAttemptId === resetTarget.id) {
        setInspectorAttemptId(null);
      }
      setResetTarget(null);
      toast.success(`Sesi ujian "${targetName}" telah direset.`);
    } catch (err: unknown) {
      setResetTarget(null);
      toast.error(
        err instanceof Error ? err.message : 'Gagal mereset sesi siswa.',
      );
    } finally {
      setResetting(false);
    }
  }

  async function confirmForceSubmitAttempt() {
    if (!forceSubmitTarget) return;
    setForceSubmitting(true);
    const targetName = forceSubmitTarget.studentName;
    try {
      const res = await api.forceSubmitAttempt(forceSubmitTarget.id);
      setForceSubmitTarget(null);
      await refreshAll();
      toast.success(
        `Ujian "${targetName}" dikumpulkan paksa (Nilai ${
          res.attempt.score !== null ? res.attempt.score.toFixed(1) : '0.0'
        }).`,
      );
    } catch (err: unknown) {
      setForceSubmitTarget(null);
      toast.error(
        err instanceof Error
          ? err.message
          : 'Gagal mengumpulkan paksa ujian siswa.',
      );
    } finally {
      setForceSubmitting(false);
    }
  }

  async function loadInspectorSnapshots(targetAttemptId: string) {
    setLoadingSnapshots(true);
    try {
      const res = await api.getAttemptSnapshots(targetAttemptId);
      setInspectorSnapshots(res.snapshots);
    } catch {
      setInspectorSnapshots([]);
    } finally {
      setLoadingSnapshots(false);
    }
  }

  function openStudentInspector(
    attempt: StudentAttempt,
    initialTab: 'questions' | 'photos' = 'questions',
  ) {
    setInspectorAttemptId(attempt.id);
    setInspectorTab(initialTab);
    setInspectorQuestionIdx(null);
    setSnapshotFilter('all');
    setPreviewSnapshot(null);
    void loadInspectorSnapshots(attempt.id);
  }

  function renderAttemptStatus(a: StudentAttempt) {
    if (a.status === 'in_progress') {
      if (a.isBlocked) {
        return (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Diblokir (Pindah Tab)</span>
          </div>
        );
      }
      return (
        <div className="flex items-center gap-1.5 text-xs font-medium">
          {a.isConnected ? (
            <>
              <Wifi
                className="h-3.5 w-3.5 shrink-0 text-app-accent"
                aria-hidden="true"
              />
              <span className="text-app-accent">Mengerjakan (Live)</span>
            </>
          ) : (
            <>
              <WifiOff
                className="h-3.5 w-3.5 shrink-0 text-slate-400"
                aria-hidden="true"
              />
              <span className="text-slate-600">Mengerjakan (Jeda)</span>
            </>
          )}
        </div>
      );
    }
    if (a.status === 'timed_out') {
      return (
        <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Waktu Habis</span>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Selesai</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Pemantauan Ujian Siswa Real-Time
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Pantau progres per siswa dan distribusi jawaban setiap butir soal secara
            langsung.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Segmented Mode Switch */}
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/80 p-1">
            <button
              type="button"
              onClick={() => {
                setViewMode('students');
                setPage(1);
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'students'
                  ? 'bg-white text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Per Siswa</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('questions');
                if (statusFilter === 'not_started') {
                  setStatusFilter('all');
                }
                if (selectedExamId === 'all' && effectiveQuestionExam) {
                  setSelectedExamId(effectiveQuestionExam.id);
                }
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'questions'
                  ? 'bg-white text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Per Soal</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Terhubung Online</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.onlineCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Sedang Mengerjakan</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-app-accent tabular-nums">
            {metrics.inProgressCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Sudah Selesai</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {metrics.submittedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Sesi Terblokir</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {metrics.blockedCount}
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 overflow-x-auto max-w-full">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'in_progress', label: 'Mengerjakan' },
              { id: 'blocked', label: `Terblokir (${metrics.blockedCount})` },
              { id: 'completed', label: 'Selesai' },
              ...(viewMode === 'students'
                ? [
                    {
                      id: 'not_started',
                      label: `Belum Mulai (${notStartedTotalForBadge})`,
                    },
                  ]
                : []),
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id as StatusFilter);
                  setPage(1);
                }}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter paket ujian"
            value={
              viewMode === 'questions' && effectiveQuestionExam
                ? effectiveQuestionExam.id
                : selectedExamId
            }
            onChange={(e) => {
              setSelectedExamId(e.target.value);
              setPage(1);
            }}
            className="min-h-[42px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
          >
            {viewMode === 'students' && (
              <option value="all">Semua Paket Ujian</option>
            )}
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.subject} — {exam.className}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder={
              viewMode === 'students'
                ? 'Cari nama, nomor peserta, kelas...'
                : 'Cari nomor atau teks soal...'
            }
            className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* VIEW 1: PER SISWA */}
      {viewMode === 'students' ? (
        statusFilter === 'not_started' ? (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {selectedExamId === 'all' && (
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 flex items-center gap-2">
                <UserX className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                <span>
                  Menampilkan peserta terdaftar yang belum memulai pada paket ujian berstatus{' '}
                  <strong className="text-slate-800">Aktif</strong>. Pilih paket tertentu di dropdown untuk memeriksa paket lainnya.
                </span>
              </div>
            )}

            {notStartedEntries.length === 0 ? (
              <div className="p-10 sm:p-12 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  Semua peserta yang sesuai sudah memulai ujian
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  Tidak ada peserta terdaftar yang belum masuk pada paket ujian dan kata kunci pencarian ini.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4">No</th>
                        <th className="py-3 px-4">Peserta</th>
                        <th className="py-3 px-4">Kelas</th>
                        <th className="py-3 px-4">Paket Ujian</th>
                        <th className="py-3 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {paginatedNotStarted.map(({ key, participant, exam }, idx) => (
                        <tr key={key} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                            {startOffset + idx + 1}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {participant.fullName}
                            </div>
                            <div className="font-mono text-xs text-slate-500 tabular-nums">
                              {participant.participantNumber}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                            {participant.className}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 max-w-[260px] truncate">
                            {exam.subject} — {exam.title}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-500 whitespace-nowrap">
                            Belum Mulai
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-200">
                  {paginatedNotStarted.map(({ key, participant, exam }) => (
                    <div key={key} className="p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-sm text-slate-900 truncate">
                          {participant.fullName}
                        </p>
                        <span className="text-[11px] font-medium text-slate-500 shrink-0">
                          Belum Mulai
                        </span>
                      </div>
                      <p className="font-mono text-xs text-slate-500 tabular-nums">
                        {participant.participantNumber} · Kelas {participant.className}
                      </p>
                      <p className="text-xs text-slate-600 truncate">
                        {exam.subject} — {exam.title}
                      </p>
                    </div>
                  ))}
                </div>

                <PaginationBar
                  totalItems={notStartedEntries.length}
                  page={safePage}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                  itemLabel="peserta belum mulai"
                />
              </>
            )}
          </div>
        ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {filteredAttempts.length === 0 ? (
            <div className="p-10 sm:p-12 text-center">
              <p className="font-display text-base font-semibold text-slate-900">
                Belum ada peserta pada filter ini
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Siswa yang login melalui halaman utama akan langsung muncul di sini
                secara real-time.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Peserta</th>
                      <th className="py-3 px-4">Kelas</th>
                      <th className="py-3 px-4">Paket Ujian</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Progres &amp; Posisi Soal</th>
                      <th className="py-3 px-4 text-right">Tab</th>
                      <th className="py-3 px-4">Kamera</th>
                      <th className="py-3 px-4 text-right">Nilai</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {paginatedAttempts.map((a) => {
                      const answeredCount = Object.keys(a.answers || {}).length;
                      const pct =
                        a.totalQuestions > 0
                          ? Math.round((answeredCount / a.totalQuestions) * 100)
                          : 0;
                      const activeQuestionNumber =
                        a.totalQuestions > 0
                          ? Math.min(a.currentQuestionIndex + 1, a.totalQuestions)
                          : 1;

                      return (
                        <tr
                          key={a.id}
                          className={`transition-colors ${
                            a.isBlocked && a.status === 'in_progress'
                              ? 'bg-red-50/50 hover:bg-red-50/80'
                              : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {a.studentName}
                            </div>
                            <div className="font-mono text-xs text-slate-500 tabular-nums">
                              {a.participantNumber}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {a.className}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 max-w-[180px] truncate">
                            {a.examTitle}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {renderAttemptStatus(a)}
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                              Durasi:{' '}
                              {formatAttemptDuration(
                                a.startedAt,
                                a.submittedAt,
                                nowMs,
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 min-w-[155px]">
                            <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums mb-1 gap-2">
                              <span>
                                {answeredCount}/{a.totalQuestions} dijawab
                              </span>
                              <span className="font-mono font-semibold text-slate-800">
                                {a.status === 'in_progress'
                                  ? `Soal #${activeQuestionNumber}`
                                  : `${pct}%`}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  a.status === 'in_progress'
                                    ? a.isBlocked
                                      ? 'bg-red-600'
                                      : 'bg-app-accent'
                                    : 'bg-emerald-600'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {a.tabSwitchCount > 0 ? (
                              <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-700 tabular-nums">
                                <AlertTriangle
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                {a.tabSwitchCount}x
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-slate-400 tabular-nums">
                                0
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-xs">
                            {a.cameraWarning ? (
                              <button
                                type="button"
                                onClick={() => openStudentInspector(a, 'photos')}
                                className="inline-flex items-center gap-1 font-semibold text-red-700 hover:underline text-left"
                                title="Lihat foto pengawasan"
                              >
                                <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {a.cameraWarning} ({a.snapshotCount ?? 0})
                                </span>
                              </button>
                            ) : (a.snapshotCount ?? 0) > 0 ? (
                              <button
                                type="button"
                                onClick={() => openStudentInspector(a, 'photos')}
                                className="inline-flex items-center gap-1 font-mono text-slate-700 hover:text-app-accent tabular-nums"
                                title="Buka foto pengawasan"
                              >
                                <Camera className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                                <span>{a.snapshotCount} foto</span>
                              </button>
                            ) : (
                              <span className="font-mono text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap">
                            {a.score !== null ? (
                              <span
                                className={
                                  a.passed ? 'text-emerald-700' : 'text-red-700'
                                }
                              >
                                {a.score.toFixed(1)}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openStudentInspector(a)}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Pantau Soal</span>
                              </button>
                              {a.status === 'in_progress' && a.isBlocked && (
                                <button
                                  type="button"
                                  disabled={Boolean(unblockingIds[a.id])}
                                  onClick={() => void handleUnblock(a)}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                  {unblockingIds[a.id] ? (
                                    <RefreshCw
                                      className="h-3.5 w-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Unlock
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>
                                    {unblockingIds[a.id]
                                      ? 'Membuka...'
                                      : 'Buka Blokir'}
                                  </span>
                                </button>
                              )}
                              {a.status === 'in_progress' && (
                                <button
                                  type="button"
                                  onClick={() => setForceSubmitTarget(a)}
                                  title="Kumpulkan paksa jawaban siswa saat ini"
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                >
                                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Kumpulkan</span>
                                </button>
                              )}
                              {a.status !== 'in_progress' && (
                                <Link
                                  to={`/admin/rekap/${a.id}`}
                                  state={{
                                    from: '/admin',
                                    fromLabel: 'Pantau Real-Time',
                                  }}
                                  className="inline-flex min-h-[36px] items-center px-2 text-xs font-semibold text-app-accent hover:underline"
                                >
                                  Detail
                                </Link>
                              )}
                              <button
                                type="button"
                                onClick={() => setResetTarget(a)}
                                title="Reset / Hapus sesi siswa"
                                aria-label={`Reset sesi ${a.studentName}`}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-red-200 hover:text-red-700 transition-colors"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Reset</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Student Cards */}
              <div className="md:hidden divide-y divide-slate-200">
                {paginatedAttempts.map((a) => {
                  const answeredCount = Object.keys(a.answers || {}).length;
                  const pct =
                    a.totalQuestions > 0
                      ? Math.round((answeredCount / a.totalQuestions) * 100)
                      : 0;
                  const activeQuestionNumber =
                    a.totalQuestions > 0
                      ? Math.min(a.currentQuestionIndex + 1, a.totalQuestions)
                      : 1;

                  return (
                    <div
                      key={a.id}
                      className={`p-4 space-y-3 ${
                        a.isBlocked && a.status === 'in_progress'
                          ? 'bg-red-50/50'
                          : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-slate-900 truncate">
                            {a.studentName}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                            {a.participantNumber} · Kelas {a.className}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600 truncate">
                            {a.examTitle}
                          </p>
                        </div>

                        {a.score !== null && (
                          <div className="text-right shrink-0">
                            <span className="block text-[11px] text-slate-500">
                              Nilai
                            </span>
                            <span
                              className={`font-mono text-base font-bold tabular-nums ${
                                a.passed ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {a.score.toFixed(1)}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        {renderAttemptStatus(a)}
                        <span className="font-mono text-slate-600 tabular-nums">
                          {a.status === 'in_progress'
                            ? `Aktif: Soal #${activeQuestionNumber}`
                            : `${pct}% selesai`}
                          {' · '}
                          {formatAttemptDuration(
                            a.startedAt,
                            a.submittedAt,
                            nowMs,
                          )}
                          {a.tabSwitchCount > 0 ? ` · Tab ${a.tabSwitchCount}x` : ''}
                          {(a.snapshotCount ?? 0) > 0
                            ? ` · ${a.snapshotCount} foto`
                            : ''}
                        </span>
                      </div>

                      {a.cameraWarning && (
                        <button
                          type="button"
                          onClick={() => openStudentInspector(a, 'photos')}
                          className="w-full flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 text-left"
                        >
                          <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Peringatan Kamera: {a.cameraWarning}</span>
                        </button>
                      )}

                      <div>
                        <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums mb-1">
                          <span>
                            Terjawab {answeredCount}/{a.totalQuestions}
                          </span>
                          <span className="font-mono">{pct}%</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              a.status === 'in_progress'
                                ? a.isBlocked
                                  ? 'bg-red-600'
                                  : 'bg-app-accent'
                                : 'bg-emerald-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openStudentInspector(a)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pantau Soal</span>
                        </button>

                        {a.status === 'in_progress' && a.isBlocked ? (
                          <button
                            type="button"
                            disabled={Boolean(unblockingIds[a.id])}
                            onClick={() => void handleUnblock(a)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {unblockingIds[a.id] ? (
                              <RefreshCw
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Unlock
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            )}
                            <span>
                              {unblockingIds[a.id]
                                ? 'Membuka...'
                                : 'Buka Blokir'}
                            </span>
                          </button>
                        ) : a.status === 'in_progress' ? (
                          <button
                            type="button"
                            onClick={() => setForceSubmitTarget(a)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Kumpulkan Paksa</span>
                          </button>
                        ) : (
                          <Link
                            to={`/admin/rekap/${a.id}`}
                            state={{ from: '/admin', fromLabel: 'Pantau Real-Time' }}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-app-accent hover:bg-slate-50"
                          >
                            Detail Hasil
                          </Link>
                        )}
                      </div>

                      {a.status === 'in_progress' && a.isBlocked && (
                        <button
                          type="button"
                          onClick={() => setForceSubmitTarget(a)}
                          className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Kumpulkan Paksa</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setResetTarget(a)}
                        className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-red-200 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reset Sesi</span>
                      </button>
                    </div>
                  );
                })}
              </div>

              <PaginationBar
                totalItems={filteredAttempts.length}
                page={safePage}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
                itemLabel="sesi siswa"
              />
            </>
          )}
        </div>
        )
      ) : (
        /* VIEW 2: REAL-TIME PER SOAL */
        <div className="space-y-4">
          {effectiveQuestionExam && (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
              <div>
                <span className="font-semibold text-slate-900">
                  {effectiveQuestionExam.title}
                </span>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                <span>{effectiveQuestionExam.questions.length} butir soal</span>
              </div>
              <span className="font-mono text-slate-500 tabular-nums">
                Klik butir soal untuk melihat siapa yang memilih tiap opsi secara live
              </span>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {!effectiveQuestionExam || questionAnalytics.length === 0 ? (
              <div className="p-10 sm:p-12 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  Belum ada soal yang sesuai
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  Pilih paket ujian yang memiliki bank soal atau ubah kata kunci
                  pencarian.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Per-Question Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4 w-16">No</th>
                        <th className="py-3 px-4">Cuplikan Pertanyaan</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">
                          Sedang Dilihat
                        </th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">
                          Terjawab
                        </th>
                        <th className="py-3 px-4 text-right">Ragu</th>
                        <th className="py-3 px-4">Distribusi Opsi (Live)</th>
                        <th className="py-3 px-4 text-right">% Benar</th>
                        <th className="py-3 px-4 text-right">Rincian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {questionAnalytics.map((row) => (
                        <tr
                          key={row.question.id}
                          className="hover:bg-slate-50/70 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono text-xs font-bold text-slate-700 tabular-nums">
                            #{row.displayIndex}
                          </td>
                          <td className="py-3 px-4 max-w-xs">
                            <p className="text-xs font-medium text-slate-900 line-clamp-2">
                              {row.question.prompt || '(Soal berisi media/tabel)'}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              Kunci: {row.question.correctOption} · Bobot{' '}
                              {row.question.weight}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {row.viewingStudents.length > 0 ? (
                              <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-app-accent tabular-nums">
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                {row.viewingStudents.length} siswa
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-slate-400 tabular-nums">
                                0
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                            {row.answeredCount}/{row.totalAttempts}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <span
                              className={
                                row.doubtfulCount > 0
                                  ? 'font-semibold text-amber-700'
                                  : 'text-slate-400'
                              }
                            >
                              {row.doubtfulCount}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="grid grid-cols-4 gap-1.5 min-w-[190px]">
                              {(['A', 'B', 'C', 'D'] as OptionKey[]).map((key) => {
                                const isKey = row.question.correctOption === key;
                                return (
                                  <div
                                    key={key}
                                    className={`rounded-md border px-2 py-1 text-center font-mono text-[11px] tabular-nums ${
                                      isKey
                                        ? 'border-emerald-300 bg-emerald-50 font-bold text-emerald-800'
                                        : 'border-slate-200 bg-slate-50 text-slate-700'
                                    }`}
                                  >
                                    {key}:{row.optionCounts[key]}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                            {row.answeredCount > 0 ? (
                              <span
                                className={
                                  row.accuracyPct >= 70
                                    ? 'text-emerald-700'
                                    : row.accuracyPct >= 40
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {row.accuracyPct}%
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedQuestionId(row.question.id)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Lihat Siswa</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Per-Question Cards */}
                <div className="md:hidden divide-y divide-slate-200">
                  {questionAnalytics.map((row) => (
                    <div key={row.question.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs font-mono text-slate-500 tabular-nums">
                            <span className="font-bold text-slate-900">
                              Soal #{row.displayIndex}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Kunci {row.question.correctOption}</span>
                            <span aria-hidden="true">·</span>
                            <span>Bobot {row.question.weight}</span>
                          </div>
                          <p className="mt-1 text-sm font-medium text-slate-900 line-clamp-2">
                            {row.question.prompt || '(Soal berisi media/tabel)'}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="block text-[11px] text-slate-500">
                            Benar
                          </span>
                          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {row.answeredCount > 0 ? `${row.accuracyPct}%` : '—'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                        <span>
                          Terjawab{' '}
                          <strong className="font-mono text-slate-900">
                            {row.answeredCount}/{row.totalAttempts}
                          </strong>
                        </span>
                        <span
                          className={
                            row.viewingStudents.length > 0
                              ? 'font-semibold text-app-accent'
                              : ''
                          }
                        >
                          Dibuka: {row.viewingStudents.length} siswa
                        </span>
                        <span
                          className={
                            row.doubtfulCount > 0
                              ? 'font-semibold text-amber-700'
                              : ''
                          }
                        >
                          Ragu: {row.doubtfulCount}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5">
                        {(['A', 'B', 'C', 'D'] as OptionKey[]).map((key) => {
                          const isKey = row.question.correctOption === key;
                          return (
                            <div
                              key={key}
                              className={`rounded-lg border px-2 py-1.5 text-center font-mono text-xs tabular-nums ${
                                isKey
                                  ? 'border-emerald-300 bg-emerald-50 font-bold text-emerald-800'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              {key}: {row.optionCounts[key]}
                            </div>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedQuestionId(row.question.id)}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Rincian Jawaban Siswa</span>
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* LIVE PER-STUDENT QUESTION INSPECTOR MODAL */}
      {inspectorAttempt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pantau soal ${inspectorAttempt.studentName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
        >
          <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                    {inspectorAttempt.studentName}
                  </h2>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {inspectorAttempt.participantNumber} · Kelas{' '}
                    {inspectorAttempt.className}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                  {renderAttemptStatus(inspectorAttempt)}
                  <span className="font-mono text-slate-500 tabular-nums">
                    Tab: {inspectorAttempt.tabSwitchCount}x
                  </span>
                  <span className="font-mono text-slate-700 tabular-nums">
                    Terjawab: {Object.keys(inspectorAttempt.answers || {}).length}/
                    {inspectorAttempt.totalQuestions}
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    Durasi:{' '}
                    {formatAttemptDuration(
                      inspectorAttempt.startedAt,
                      inspectorAttempt.submittedAt,
                      nowMs,
                    )}
                  </span>
                  {inspectorAttempt.cameraWarning && (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      {inspectorAttempt.cameraWarning}
                    </span>
                  )}
                </div>

                {/* Modal Tabs */}
                <div className="mt-3 inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setInspectorTab('questions')}
                    className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                      inspectorTab === 'questions'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Peta &amp; Jawaban Soal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInspectorTab('photos');
                      void loadInspectorSnapshots(inspectorAttempt.id);
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors tabular-nums ${
                      inspectorTab === 'photos'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      Foto Pengawasan (
                      {Math.max(
                        inspectorSnapshots.length,
                        inspectorAttempt.snapshotCount ?? 0,
                      )}
                      )
                    </span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setInspectorAttemptId(null)}
                aria-label="Tutup pantauan soal siswa"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {/* Quick Proctor Action Bar if blocked */}
              {inspectorAttempt.status === 'in_progress' &&
                inspectorAttempt.isBlocked && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
                    <span className="font-medium">
                      Sesi siswa sedang terkunci karena pindah tab/aplikasi.
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(unblockingIds[inspectorAttempt.id])}
                      onClick={() => void handleUnblock(inspectorAttempt)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    >
                      {unblockingIds[inspectorAttempt.id] ? (
                        <RefreshCw
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {unblockingIds[inspectorAttempt.id]
                          ? 'Membuka Blokir...'
                          : 'Buka Blokir Sekarang'}
                      </span>
                    </button>
                  </div>
                )}

              {inspectorTab === 'photos' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                      <button
                        type="button"
                        onClick={() => setSnapshotFilter('all')}
                        className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold ${
                          snapshotFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Semua ({inspectorSnapshots.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSnapshotFilter('alerts')}
                        className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold ${
                          snapshotFilter === 'alerts'
                            ? 'bg-white text-red-700 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Peringatan Saja
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={loadingSnapshots}
                      onClick={() =>
                        void loadInspectorSnapshots(inspectorAttempt.id)
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${loadingSnapshots ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Muat Ulang Foto</span>
                    </button>
                  </div>

                  {loadingSnapshots && inspectorSnapshots.length === 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 animate-pulse">
                      {[1, 2, 3].map((idx) => (
                        <div
                          key={idx}
                          className="aspect-4/3 rounded-xl bg-slate-100"
                        />
                      ))}
                    </div>
                  ) : (
                    (() => {
                      const visibleSnapshots = inspectorSnapshots.filter((s) =>
                        snapshotFilter === 'alerts'
                          ? getSnapshotTriggerMeta(s.trigger).alert || s.isDark
                          : true,
                      );
                      if (visibleSnapshots.length === 0) {
                        return (
                          <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center space-y-1.5">
                            <Camera
                              className="mx-auto h-7 w-7 text-slate-300"
                              aria-hidden="true"
                            />
                            <p className="text-sm font-semibold text-slate-800">
                              Belum ada foto pengawasan
                            </p>
                            <p className="text-xs text-slate-500">
                              Snapshot akan muncul otomatis apabila mode kamera
                              diaktifkan pada paket ujian ini.
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          {visibleSnapshots.map((snap) => {
                            const meta = getSnapshotTriggerMeta(snap.trigger);
                            const isAlert = meta.alert || snap.isDark;
                            return (
                              <div
                                key={snap.id}
                                className={`overflow-hidden rounded-xl border bg-white ${
                                  isAlert
                                    ? 'border-red-300 bg-red-50/40'
                                    : 'border-slate-200'
                                }`}
                              >
                                {snap.hasImage && snap.url ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewSnapshot(snap)}
                                    className="block w-full aspect-4/3 bg-slate-900 overflow-hidden focus:outline-none"
                                  >
                                    <img
                                      src={snap.url}
                                      alt={`Snapshot ${meta.label}`}
                                      loading="lazy"
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ) : (
                                  <div className="flex aspect-4/3 items-center justify-center bg-slate-100 text-slate-400">
                                    <div className="text-center px-2">
                                      <Camera className="mx-auto h-5 w-5 mb-1" />
                                      <span className="text-[11px] font-medium">
                                        Kamera Nonaktif
                                      </span>
                                    </div>
                                  </div>
                                )}

                                <div className="p-2.5 space-y-0.5 text-xs">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span
                                      className={`font-semibold truncate ${
                                        isAlert ? 'text-red-700' : 'text-slate-900'
                                      }`}
                                    >
                                      {meta.label}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                      Soal #{snap.questionIndex + 1}
                                    </span>
                                  </div>
                                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                    {new Date(snap.capturedAt).toLocaleTimeString(
                                      'id-ID',
                                      {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        second: '2-digit',
                                      },
                                    )}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}
                </div>
              ) : (
                <>

              {/* Question Number Matrix */}
              {inspectorQuestions.length === 0 ? (
                <p className="text-sm text-slate-600 text-center py-6">
                  Butir soal paket ujian ini belum tersedia.
                </p>
              ) : (
                <>
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 text-xs text-slate-600">
                      <span className="font-semibold text-slate-900">
                        Peta Soal Real-Time (Klik nomor untuk inspeksi)
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Cincin biru = sedang dibuka · ? = ragu-ragu
                      </span>
                    </div>

                    <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                      {inspectorQuestions.map((q, idx) => {
                        const selected = inspectorAttempt.answers?.[q.id] as
                          | OptionKey
                          | undefined;
                        const isDoubtful = (
                          inspectorAttempt.doubtfulIds || []
                        ).includes(q.id);
                        const isStudentActive =
                          inspectorAttempt.status === 'in_progress' &&
                          inspectorAttempt.currentQuestionIndex === idx;
                        const isInspected = activeInspectorIdx === idx;
                        const isCorrect = selected
                          ? selected === q.correctOption
                          : false;

                        let cellStyle =
                          'border-slate-200 bg-white text-slate-600 hover:bg-slate-50';
                        if (selected) {
                          cellStyle = isCorrect
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-red-300 bg-red-50 text-red-900';
                        } else if (isDoubtful) {
                          cellStyle = 'border-amber-300 bg-amber-50 text-amber-900';
                        }

                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => setInspectorQuestionIdx(idx)}
                            className={`relative min-h-[44px] rounded-lg border p-1.5 text-center transition-all ${cellStyle} ${
                              isInspected ? 'ring-2 ring-slate-900' : ''
                            } ${
                              isStudentActive && !isInspected
                                ? 'ring-2 ring-sky-500'
                                : ''
                            }`}
                          >
                            <span className="block font-mono text-[11px] font-bold leading-none">
                              {idx + 1}
                            </span>
                            <span className="mt-1 block font-mono text-[11px] font-semibold leading-none">
                              {selected || (isDoubtful ? '?' : '—')}
                            </span>
                            {isStudentActive && (
                              <span
                                title="Sedang dilihat siswa"
                                className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-sky-500 border border-white"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Inspected Question Preview */}
                  {inspectorQuestions[activeInspectorIdx] &&
                    (() => {
                      const q = inspectorQuestions[activeInspectorIdx];
                      const selected = (inspectorAttempt.answers?.[q.id] as
                        | OptionKey
                        | undefined) || null;
                      const isDoubtful = (
                        inspectorAttempt.doubtfulIds || []
                      ).includes(q.id);
                      const isStudentHere =
                        inspectorAttempt.status === 'in_progress' &&
                        inspectorAttempt.currentQuestionIndex === activeInspectorIdx;
                      const safeHtml = q.promptHtml
                        ? sanitizeQuestionHtml(q.promptHtml)
                        : '';

                      return (
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 text-xs">
                            <div className="flex flex-wrap items-center gap-2 font-mono">
                              <span className="font-bold text-slate-900">
                                Soal #{activeInspectorIdx + 1}
                              </span>
                              {isStudentHere && (
                                <span className="font-semibold text-app-accent">
                                  · Sedang Dibuka Siswa
                                </span>
                              )}
                              {isDoubtful && (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                  <HelpCircle className="h-3.5 w-3.5" />
                                  Ragu-ragu
                                </span>
                              )}
                            </div>

                            <div className="font-mono text-xs tabular-nums">
                              Jawaban:{' '}
                              <strong className="text-slate-900">
                                {selected || 'Belum dijawab'}
                              </strong>{' '}
                              · Kunci:{' '}
                              <strong className="text-emerald-700">
                                {q.correctOption}
                              </strong>
                            </div>
                          </div>

                          {safeHtml ? (
                            <div
                              className="rich-content text-sm text-slate-900 overflow-x-auto"
                              dangerouslySetInnerHTML={{ __html: safeHtml }}
                            />
                          ) : (
                            <p className="text-sm font-medium text-slate-900">
                              {q.prompt}
                            </p>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {q.options.map((opt) => {
                              const isSel = selected === opt.key;
                              const isKey = q.correctOption === opt.key;
                              return (
                                <div
                                  key={opt.key}
                                  className={`rounded-lg border p-2.5 ${
                                    isKey
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold'
                                      : isSel
                                        ? 'border-red-300 bg-red-50 text-red-900 font-semibold'
                                        : 'border-slate-200 bg-white text-slate-700'
                                  }`}
                                >
                                  <span className="font-mono mr-1.5">
                                    {opt.key}.
                                  </span>
                                  <span>{opt.text}</span>
                                  {isSel && (
                                    <span className="ml-1.5 font-mono text-[11px]">
                                      (Pilihan Siswa)
                                    </span>
                                  )}
                                  {isKey && (
                                    <span className="ml-1.5 font-mono text-[11px]">
                                      [Kunci]
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                </>
              )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Preview for Snapshot */}
      {previewSnapshot && previewSnapshot.url && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewSnapshot(null)}
          className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3 text-white"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold">
                  {getSnapshotTriggerMeta(previewSnapshot.trigger).label} · Soal #
                  {previewSnapshot.questionIndex + 1}
                </p>
                <p className="font-mono text-slate-400">
                  {new Date(previewSnapshot.capturedAt).toLocaleString('id-ID')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewSnapshot(null)}
                aria-label="Tutup pratinjau foto"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewSnapshot.url}
              alt="Pratinjau foto pengawasan"
              className="w-full rounded-xl bg-black object-contain max-h-[70vh]"
            />
          </div>
        </div>
      )}

      {/* LIVE PER-QUESTION STUDENT BREAKDOWN MODAL */}
      {selectedQuestionRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Rincian siswa soal ${selectedQuestionRow.displayIndex}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
        >
          <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Monitoring Live Soal #{selectedQuestionRow.displayIndex}
                </h2>
                <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                  Kunci: {selectedQuestionRow.question.correctOption} · Bobot{' '}
                  {selectedQuestionRow.question.weight} ·{' '}
                  {selectedQuestionRow.answeredCount}/
                  {selectedQuestionRow.totalAttempts} terjawab ·{' '}
                  {selectedQuestionRow.accuracyPct}% benar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedQuestionId(null)}
                aria-label="Tutup rincian soal"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {/* Question Prompt & Options */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                {selectedQuestionRow.question.promptHtml ? (
                  <div
                    className="rich-content text-sm text-slate-900 overflow-x-auto"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeQuestionHtml(
                        selectedQuestionRow.question.promptHtml,
                      ),
                    }}
                  />
                ) : (
                  <p className="text-sm font-medium text-slate-900">
                    {selectedQuestionRow.question.prompt}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {selectedQuestionRow.question.options.map((opt) => {
                    const isKey =
                      selectedQuestionRow.question.correctOption === opt.key;
                    const count = selectedQuestionRow.optionCounts[opt.key];
                    return (
                      <div
                        key={opt.key}
                        className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 ${
                          isKey
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-mono mr-1.5">{opt.key}.</span>
                          <span>{opt.text}</span>
                        </div>
                        <span className="font-mono text-xs font-bold shrink-0 tabular-nums">
                          {count} siswa
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Student Live Table / List */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Status Jawaban Peserta ({selectedQuestionRow.totalAttempts})
                </h3>

                {selectedQuestionRow.studentEntries.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-500">
                    Belum ada peserta yang mengerjakan soal ini pada filter aktif.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {selectedQuestionRow.studentEntries.map(
                      ({ attempt, selected, isDoubtful, isViewing }) => {
                        const isCorrect =
                          selected === selectedQuestionRow.question.correctOption;
                        return (
                          <div
                            key={attempt.id}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-900 truncate">
                                  {attempt.studentName}
                                </span>
                                {isViewing && (
                                  <span className="font-mono text-[11px] font-semibold text-app-accent">
                                    · Sedang Dibuka
                                  </span>
                                )}
                                {isDoubtful && (
                                  <span className="font-mono text-[11px] font-semibold text-amber-700">
                                    · Ragu
                                  </span>
                                )}
                              </div>
                              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {attempt.participantNumber} · Kelas{' '}
                                {attempt.className}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 font-mono font-bold tabular-nums">
                              {selected ? (
                                <span
                                  className={
                                    isCorrect
                                      ? 'text-emerald-700'
                                      : 'text-red-700'
                                  }
                                >
                                  {selected} {isCorrect ? '(Benar)' : '(Salah)'}
                                </span>
                              ) : (
                                <span className="text-slate-400">Belum</span>
                              )}
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(resetTarget)}
        title="Reset Sesi Ujian Siswa?"
        description={
          resetTarget
            ? `Sesi ujian milik ${resetTarget.studentName} (${resetTarget.participantNumber}) pada paket "${resetTarget.examTitle}" akan dihapus permanen beserta seluruh jawaban dan nilainya sehingga siswa dapat mengulang dari awal.`
            : ''
        }
        confirmLabel="Ya, Reset Sesi"
        busy={resetting}
        onCancel={() => setResetTarget(null)}
        onConfirm={() => void confirmResetAttempt()}
      />

      <ConfirmDialog
        open={Boolean(forceSubmitTarget)}
        title="Kumpulkan Paksa Ujian Siswa?"
        description={
          forceSubmitTarget
            ? `Jawaban tersimpan milik ${forceSubmitTarget.studentName} (${forceSubmitTarget.participantNumber}) akan langsung dinilai dan sesi ujian pada perangkat siswa akan otomatis diakhiri.`
            : ''
        }
        confirmLabel="Ya, Kumpulkan Paksa"
        tone="warning"
        busy={forceSubmitting}
        onCancel={() => setForceSubmitTarget(null)}
        onConfirm={() => void confirmForceSubmitAttempt()}
      />
    </div>
  );
}

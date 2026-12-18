import {
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  CalendarClock,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Settings2,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import ConfirmDialog from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import {
  formatScheduleRange,
  fromDateTimeLocalInput,
  getExamScheduleState,
  toDateTimeLocalInput,
} from '../lib/schedule';
import { useToast } from '../lib/toastContext';
import {
  parseExamPackagesTsv,
  parseQuestionsTsv,
  type ParsedExamPackageRow,
  type ParsedTsvQuestionsResult,
} from '../lib/tsvParser';
import {
  downloadWordTemplate,
  parseWordQuestionsFromFile,
  type ParsedWordResult,
} from '../lib/wordTemplate';
import type {
  Exam,
  ExamCameraMode,
  ExamStatus,
  OptionKey,
  Question,
} from '../types/exam';

const SAMPLE_PACKAGE_TSV = `Judul Ujian\tMata Pelajaran\tKelas\tDurasi\tJml Soal\tNilai Maks\tKKM\tStatus\tJadwal Mulai\tJadwal Selesai
PTS Bahasa Indonesia Kelas 8\tBahasa Indonesia\t8A, 8B\t60\t40\t100\t75\tactive\t2026-12-15 08:00\t2026-12-15 10:00
PTS Matematika Kelas 8\tMatematika\t8A, 8B\t90\t35\t100\t75\tdraft\t\t`;

const SAMPLE_QUESTION_TSV = `NO SOAL\tPERTANYAAN\tA\tB\tC\tD\tKUNCI
1\tTujuan utama teks laporan hasil observasi adalah ....\tmengajak pembaca membeli produk\tmenceritakan kisah imajinatif\tmemerintahkan pembaca bertindak\tmenyampaikan hasil pengamatan secara objektif\tD
2\tSinonim kata fenomena adalah ....\tteori\tgejala\tbencana\tpercobaan\tB`;

type PackageSortKey = 'newest' | 'title' | 'subject' | 'schedule' | 'questions';
type WorkspaceTab = 'bank' | 'word' | 'tsv' | 'settings';

function extractRichMediaBlocks(rawHtml: string): string {
  if (!rawHtml || typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const blocks: string[] = [];

  for (const el of Array.from(doc.body.querySelectorAll('table, img'))) {
    const tag = el.tagName.toUpperCase();
    if (el.parentElement?.closest('table')) continue;
    if (tag === 'TABLE' || tag === 'IMG') {
      blocks.push(el.outerHTML);
    }
  }
  return blocks.join('\n');
}

function questionHasImage(q: Question): boolean {
  if (/<img\b/i.test(q.promptHtml || '')) return true;
  return q.options.some((o) => /<img\b/i.test(o.html || ''));
}

function questionHasTable(q: Question): boolean {
  if (/<table\b/i.test(q.promptHtml || '')) return true;
  return q.options.some((o) => /<table\b/i.test(o.html || ''));
}

function escapePlainTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<p>${escaped.replace(/\n/g, '<br/>')}</p>`;
}

function splitClasses(className: string): string[] {
  return className
    .split(/[,;/]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

interface QuestionWeightInputProps {
  questionId: string;
  weight: number;
  saving: boolean;
  onCommit: (questionId: string, nextWeight: number) => Promise<void>;
}

function QuestionWeightInput({
  questionId,
  weight,
  saving,
  onCommit,
}: QuestionWeightInputProps) {
  const [draft, setDraft] = useState(String(weight));

  useEffect(() => {
    setDraft(String(weight));
  }, [weight]);

  function commitValue() {
    const parsed = Math.max(1, Math.min(100, Math.round(Number(draft) || 1)));
    setDraft(String(parsed));
    if (parsed !== weight) {
      void onCommit(questionId, parsed);
    }
  }

  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      <span>Bobot</span>
      <div className="relative inline-flex items-center">
        <input
          type="number"
          min={1}
          max={100}
          disabled={saving}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitValue}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          className="w-16 min-h-[38px] sm:min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-right tabular-nums focus:border-slate-900 focus:outline-none disabled:opacity-60"
        />
        {saving && (
          <Loader2
            className="ml-1 h-3.5 w-3.5 animate-spin text-app-accent shrink-0"
            aria-label="Menyimpan bobot"
          />
        )}
      </div>
    </label>
  );
}

export default function AdminQuestionsPage() {
  const { exams, refreshAll } = useOutletContext<AdminOutletContext>();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // Master-detail navigation: null = Daftar Paket Ujian, string = Detail Paket Workspace
  const [selectedExamId, setSelectedExamId] = useState<string | null>(
    () => searchParams.get('examId') || null,
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('bank');

  useEffect(() => {
    const paramId = searchParams.get('examId');
    if (paramId) {
      setSelectedExamId(paramId);
    }
  }, [searchParams]);

  // Package directory filters, search, sort & pagination (handles 10-100+ packages smoothly)
  const [pkgSearch, setPkgSearch] = useState('');
  const [pkgStatusFilter, setPkgStatusFilter] = useState<'all' | ExamStatus>(
    'all',
  );
  const [pkgSubjectFilter, setPkgSubjectFilter] = useState('all');
  const [pkgClassFilter, setPkgClassFilter] = useState('all');
  const [pkgSort, setPkgSort] = useState<PackageSortKey>('newest');
  const [pkgPage, setPkgPage] = useState(1);
  const [pkgPageSize, setPkgPageSize] = useState<number>(12);

  // Question bank search, filter & pagination inside selected package
  const [qSearch, setQSearch] = useState('');
  const [qKeyFilter, setQKeyFilter] = useState<'all' | OptionKey>('all');
  const [qMediaFilter, setQMediaFilter] = useState<
    'all' | 'with_image' | 'with_table'
  >('all');
  const [qPage, setQPage] = useState(1);
  const [qPageSize, setQPageSize] = useState<number>(20);
  const [showWordFormatGuide, setShowWordFormatGuide] = useState(false);

  // Question bank preview modal & image lightbox
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewShowKey, setPreviewShowKey] = useState(true);
  const [zoomImageSrc, setZoomImageSrc] = useState<string | null>(null);

  // Create new exam modal state
  const [showNewExamModal, setShowNewExamModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newClass, setNewClass] = useState('8A, 8B');
  const [newDuration, setNewDuration] = useState(45);
  const [newQuestionCount, setNewQuestionCount] = useState(0);
  const [newMaxScore, setNewMaxScore] = useState(100);
  const [newPassing, setNewPassing] = useState(75);
  const [newShuffle, setNewShuffle] = useState(false);
  const [newCameraMode, setNewCameraMode] = useState<ExamCameraMode>('off');
  const [newScheduledStart, setNewScheduledStart] = useState('');
  const [newScheduledEnd, setNewScheduledEnd] = useState('');
  const [creatingExam, setCreatingExam] = useState(false);

  // Batch import exam packages via TSV modal
  const [showPackageTsvModal, setShowPackageTsvModal] = useState(false);
  const [packageTsvText, setPackageTsvText] = useState('');
  const [parsedPackages, setParsedPackages] = useState<ParsedExamPackageRow[]>(
    [],
  );
  const [packageTsvErrors, setPackageTsvErrors] = useState<string[]>([]);
  const [importingPackages, setImportingPackages] = useState(false);

  // Edit settings & metadata for selected exam
  const [editTitle, setEditTitle] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editDuration, setEditDuration] = useState(45);
  const [editQuestionCount, setEditQuestionCount] = useState(0);
  const [editMaxScore, setEditMaxScore] = useState(100);
  const [editPassing, setEditPassing] = useState(75);
  const [editClass, setEditClass] = useState('');
  const [editShuffle, setEditShuffle] = useState(false);
  const [editCameraMode, setEditCameraMode] = useState<ExamCameraMode>('off');
  const [editScheduledStart, setEditScheduledStart] = useState('');
  const [editScheduledEnd, setEditScheduledEnd] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [showClearSnapshotsConfirm, setShowClearSnapshotsConfirm] =
    useState(false);
  const [clearingSnapshots, setClearingSnapshots] = useState(false);
  const [updatingStatusIds, setUpdatingStatusIds] = useState<
    Record<string, boolean>
  >({});
  const [savingWeightIds, setSavingWeightIds] = useState<
    Record<string, boolean>
  >({});

  // Word import state
  const [parseResult, setParseResult] = useState<ParsedWordResult | null>(null);
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [importing, setImporting] = useState(false);

  // TSV Question paste import state
  const [questionTsvText, setQuestionTsvText] = useState('');
  const [questionTsvPreview, setQuestionTsvPreview] =
    useState<ParsedTsvQuestionsResult | null>(null);
  const [questionTsvMode, setQuestionTsvMode] = useState<'append' | 'replace'>(
    'append',
  );
  const [importingQuestionTsv, setImportingQuestionTsv] = useState(false);

  // Manual add question modal state (Pilihan Ganda A-D)
  const [showAddQuestionModal, setShowAddQuestionModal] = useState(false);
  const [qPrompt, setQPrompt] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [qCorrect, setQCorrect] = useState<OptionKey>('A');
  const [qWeight, setQWeight] = useState(1);
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Edit existing question modal state
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [editQPrompt, setEditQPrompt] = useState('');
  const [editQHtml, setEditQHtml] = useState('');
  const [keepRichMedia, setKeepRichMedia] = useState(true);
  const [editOptA, setEditOptA] = useState('');
  const [editOptB, setEditOptB] = useState('');
  const [editOptC, setEditOptC] = useState('');
  const [editOptD, setEditOptD] = useState('');
  const [editQCorrect, setEditQCorrect] = useState<OptionKey>('A');
  const [editQWeight, setEditQWeight] = useState(1);
  const [savingEditedQuestion, setSavingEditedQuestion] = useState(false);

  // Confirmation dialogs for deleting exam package / question
  const [examDeleteTarget, setExamDeleteTarget] = useState<Exam | null>(null);
  const [questionDeleteTarget, setQuestionDeleteTarget] =
    useState<Question | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  // If currently open exam was deleted externally, return to package list
  useEffect(() => {
    if (selectedExamId && !exams.some((e) => e.id === selectedExamId)) {
      setSelectedExamId(null);
    }
  }, [exams, selectedExamId]);

  const selectedExam: Exam | null = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId],
  );

  // Sync edit form whenever selected exam changes
  useEffect(() => {
    if (!selectedExam) return;
    setEditTitle(selectedExam.title);
    setEditSubject(selectedExam.subject);
    setEditDuration(selectedExam.durationMinutes);
    setEditQuestionCount(selectedExam.questionCount);
    setEditMaxScore(selectedExam.maxScore);
    setEditPassing(selectedExam.passingScore);
    setEditClass(selectedExam.className);
    setEditShuffle(selectedExam.shuffleQuestions);
    setEditCameraMode(selectedExam.cameraMode || 'off');
    setEditScheduledStart(toDateTimeLocalInput(selectedExam.scheduledStart));
    setEditScheduledEnd(toDateTimeLocalInput(selectedExam.scheduledEnd));
  }, [selectedExam]);

  // Derived filter options & status counts for the package directory
  const statusCounts = useMemo(() => {
    let active = 0;
    let draft = 0;
    let closed = 0;
    for (const exam of exams) {
      if (exam.status === 'active') active += 1;
      else if (exam.status === 'draft') draft += 1;
      else closed += 1;
    }
    return { all: exams.length, active, draft, closed };
  }, [exams]);

  const subjectOptions = useMemo(() => {
    const set = new Set<string>();
    for (const exam of exams) {
      if (exam.subject.trim()) set.add(exam.subject.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [exams]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const exam of exams) {
      for (const cls of splitClasses(exam.className)) {
        set.add(cls);
      }
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true }),
    );
  }, [exams]);

  const filteredExams = useMemo(() => {
    const query = pkgSearch.trim().toLowerCase();
    const list = exams.filter((exam) => {
      if (pkgStatusFilter !== 'all' && exam.status !== pkgStatusFilter) {
        return false;
      }
      if (
        pkgSubjectFilter !== 'all' &&
        exam.subject.trim() !== pkgSubjectFilter
      ) {
        return false;
      }
      if (pkgClassFilter !== 'all') {
        const classes = splitClasses(exam.className);
        if (!classes.includes(pkgClassFilter)) return false;
      }
      if (query) {
        const haystack =
          `${exam.title} ${exam.subject} ${exam.className}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (pkgSort === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'id'));
    } else if (pkgSort === 'subject') {
      sorted.sort(
        (a, b) =>
          a.subject.localeCompare(b.subject, 'id') ||
          a.title.localeCompare(b.title, 'id'),
      );
    } else if (pkgSort === 'schedule') {
      sorted.sort((a, b) => {
        const aMs = a.scheduledStart
          ? Date.parse(a.scheduledStart)
          : Number.POSITIVE_INFINITY;
        const bMs = b.scheduledStart
          ? Date.parse(b.scheduledStart)
          : Number.POSITIVE_INFINITY;
        if (aMs !== bMs) return aMs - bMs;
        return a.title.localeCompare(b.title, 'id');
      });
    } else if (pkgSort === 'questions') {
      sorted.sort((a, b) => b.questions.length - a.questions.length);
    } else {
      sorted.sort((a, b) => {
        const aMs = a.createdAt ? Date.parse(a.createdAt) : 0;
        const bMs = b.createdAt ? Date.parse(b.createdAt) : 0;
        return bMs - aMs;
      });
    }
    return sorted;
  }, [
    exams,
    pkgSearch,
    pkgStatusFilter,
    pkgSubjectFilter,
    pkgClassFilter,
    pkgSort,
  ]);

  const pkgTotalPages =
    pkgPageSize <= 0
      ? 1
      : Math.max(1, Math.ceil(filteredExams.length / pkgPageSize));

  const safePkgPage = Math.min(pkgPage, pkgTotalPages);

  const visibleExams = useMemo(() => {
    if (pkgPageSize <= 0) return filteredExams;
    const start = (safePkgPage - 1) * pkgPageSize;
    return filteredExams.slice(start, start + pkgPageSize);
  }, [filteredExams, safePkgPage, pkgPageSize]);

  // Reset package page on filter change
  useEffect(() => {
    setPkgPage(1);
  }, [pkgSearch, pkgStatusFilter, pkgSubjectFilter, pkgClassFilter, pkgSort, pkgPageSize]);

  // Filtered & paginated questions for selectedExam
  const filteredQuestions = useMemo(() => {
    if (!selectedExam) return [];
    const query = qSearch.trim().toLowerCase();
    return selectedExam.questions
      .map((q, index) => ({ question: q, index }))
      .filter(({ question, index }) => {
        if (qKeyFilter !== 'all' && question.correctOption !== qKeyFilter) {
          return false;
        }
        if (qMediaFilter === 'with_image' && !questionHasImage(question)) {
          return false;
        }
        if (qMediaFilter === 'with_table' && !questionHasTable(question)) {
          return false;
        }
        if (query) {
          const optsText = question.options.map((o) => o.text).join(' ');
          const haystack =
            `${index + 1} ${question.number} ${question.prompt} ${optsText}`.toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      });
  }, [selectedExam, qSearch, qKeyFilter, qMediaFilter]);

  const qMediaCounts = useMemo(() => {
    const list = selectedExam?.questions || [];
    let images = 0;
    let tables = 0;
    for (const q of list) {
      if (questionHasImage(q)) images += 1;
      if (questionHasTable(q)) tables += 1;
    }
    return { images, tables };
  }, [selectedExam]);

  const qTotalPages =
    qPageSize <= 0
      ? 1
      : Math.max(1, Math.ceil(filteredQuestions.length / qPageSize));

  const safeQPage = Math.min(qPage, qTotalPages);

  const visibleQuestions = useMemo(() => {
    if (qPageSize <= 0) return filteredQuestions;
    const start = (safeQPage - 1) * qPageSize;
    return filteredQuestions.slice(start, start + qPageSize);
  }, [filteredQuestions, safeQPage, qPageSize]);

  useEffect(() => {
    setQPage(1);
  }, [selectedExamId, qSearch, qKeyFilter, qMediaFilter, qPageSize]);

  // Close preview/lightbox on Escape and navigate questions with arrows
  useEffect(() => {
    if (!previewOpen && !zoomImageSrc) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (zoomImageSrc) {
          setZoomImageSrc(null);
        } else {
          setPreviewOpen(false);
        }
      } else if (previewOpen && !zoomImageSrc && selectedExam) {
        if (ev.key === 'ArrowRight') {
          setPreviewIdx((idx) =>
            Math.min(selectedExam.questions.length - 1, idx + 1),
          );
        } else if (ev.key === 'ArrowLeft') {
          setPreviewIdx((idx) => Math.max(0, idx - 1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewOpen, zoomImageSrc, selectedExam]);

  function openPreviewAt(index = 0) {
    if (!selectedExam || selectedExam.questions.length === 0) return;
    const clamped = Math.max(
      0,
      Math.min(index, selectedExam.questions.length - 1),
    );
    setPreviewIdx(clamped);
    setPreviewOpen(true);
  }

  function handleRichContentClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'IMG') {
      const src = (target as HTMLImageElement).currentSrc || target.getAttribute('src');
      if (src) setZoomImageSrc(src);
    }
  }

  const hasActivePackageFilters =
    pkgSearch.trim() !== '' ||
    pkgStatusFilter !== 'all' ||
    pkgSubjectFilter !== 'all' ||
    pkgClassFilter !== 'all';

  function resetPackageFilters() {
    setPkgSearch('');
    setPkgStatusFilter('all');
    setPkgSubjectFilter('all');
    setPkgClassFilter('all');
  }

  function openExamWorkspace(exam: Exam, tab: WorkspaceTab = 'bank') {
    setSelectedExamId(exam.id);
    setActiveTab(tab);
    setParseResult(null);
    setQuestionTsvPreview(null);
    setQSearch('');
    setQKeyFilter('all');
    setQPage(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function returnToPackageList() {
    setSelectedExamId(null);
    if (searchParams.has('examId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('examId');
      setSearchParams(next, { replace: true });
    }
    setParseResult(null);
    setQuestionTsvPreview(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleCreateExam(e: FormEvent) {
    e.preventDefault();
    const scheduledStart = fromDateTimeLocalInput(newScheduledStart);
    const scheduledEnd = fromDateTimeLocalInput(newScheduledEnd);
    if (
      scheduledStart &&
      scheduledEnd &&
      Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
    ) {
      toast.error('Waktu selesai jadwal harus lebih akhir dari waktu mulai.');
      return;
    }

    setCreatingExam(true);
    try {
      const res = await api.createExam({
        title: newTitle.trim(),
        subject: newSubject.trim(),
        className: newClass.trim(),
        durationMinutes: Number(newDuration) || 45,
        questionCount: Math.max(0, Number(newQuestionCount) || 0),
        maxScore: Math.max(1, Number(newMaxScore) || 100),
        passingScore: Number(newPassing) || 75,
        shuffleQuestions: newShuffle,
        cameraMode: newCameraMode,
        scheduledStart,
        scheduledEnd,
        status: 'active',
      });
      await refreshAll();
      setShowNewExamModal(false);
      setNewTitle('');
      setNewSubject('');
      setNewCameraMode('off');
      setNewScheduledStart('');
      setNewScheduledEnd('');
      openExamWorkspace(res.exam, 'bank');
      toast.success(`Paket ujian "${res.exam.title}" berhasil dibuat.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal membuat paket ujian.',
      );
    } finally {
      setCreatingExam(false);
    }
  }

  function handlePreviewPackageTsv(text: string) {
    setPackageTsvText(text);
    if (!text.trim()) {
      setParsedPackages([]);
      setPackageTsvErrors([]);
      return;
    }
    const result = parseExamPackagesTsv(text);
    setParsedPackages(result.packages);
    setPackageTsvErrors(result.errors);
  }

  async function handleConfirmPackageTsvImport() {
    if (parsedPackages.length === 0) return;
    setImportingPackages(true);
    try {
      const res = await api.importExamPackagesTsv(parsedPackages);
      await refreshAll();
      setShowPackageTsvModal(false);
      setPackageTsvText('');
      setParsedPackages([]);
      setPackageTsvErrors([]);
      toast.success(
        `${res.createdCount} paket ujian berhasil diimpor dari TSV.`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal mengimpor paket ujian TSV.',
      );
    } finally {
      setImportingPackages(false);
    }
  }

  async function handleSaveExamSettings(e: FormEvent) {
    e.preventDefault();
    if (!selectedExam) return;
    const scheduledStart = fromDateTimeLocalInput(editScheduledStart);
    const scheduledEnd = fromDateTimeLocalInput(editScheduledEnd);
    if (
      scheduledStart &&
      scheduledEnd &&
      Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
    ) {
      toast.error('Waktu selesai jadwal harus lebih akhir dari waktu mulai.');
      return;
    }

    setSavingSettings(true);
    try {
      await api.updateExam(selectedExam.id, {
        title: editTitle.trim() || selectedExam.title,
        subject: editSubject.trim() || selectedExam.subject,
        className: editClass.trim() || selectedExam.className,
        durationMinutes: Number(editDuration) || 45,
        questionCount: Math.max(0, Number(editQuestionCount) || 0),
        maxScore: Math.max(1, Number(editMaxScore) || 100),
        passingScore: Number(editPassing) || 75,
        shuffleQuestions: editShuffle,
        cameraMode: editCameraMode,
        scheduledStart,
        scheduledEnd,
      });
      await refreshAll();
      toast.success(
        'Pengaturan paket, kamera pengawas, jadwal, dan durasi berhasil disimpan.',
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.',
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function confirmClearSnapshots() {
    if (!selectedExam) return;
    setClearingSnapshots(true);
    try {
      const res = await api.clearExamSnapshots(selectedExam.id);
      setShowClearSnapshotsConfirm(false);
      await refreshAll();
      toast.success(
        res.deletedCount > 0
          ? `${res.deletedCount} foto pengawasan pada paket "${selectedExam.title}" telah dibersihkan.`
          : 'Tidak ada foto pengawasan tersimpan untuk paket ini.',
      );
    } catch (err: unknown) {
      setShowClearSnapshotsConfirm(false);
      toast.error(
        err instanceof Error
          ? err.message
          : 'Gagal membersihkan foto pengawasan.',
      );
    } finally {
      setClearingSnapshots(false);
    }
  }

  async function handleExamStatusChange(exam: Exam, nextStatus: ExamStatus) {
    if (updatingStatusIds[exam.id] || exam.status === nextStatus) return;
    setUpdatingStatusIds((prev) => ({ ...prev, [exam.id]: true }));
    try {
      await api.updateExam(exam.id, { status: nextStatus });
      await refreshAll();
      const label =
        nextStatus === 'active'
          ? 'Aktif'
          : nextStatus === 'draft'
            ? 'Draf'
            : 'Ditutup';
      toast.success(`Status "${exam.title}" diubah ke ${label}.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal mengubah status ujian.',
      );
    } finally {
      setUpdatingStatusIds((prev) => {
        const next = { ...prev };
        delete next[exam.id];
        return next;
      });
    }
  }

  async function confirmDeleteExam() {
    if (!examDeleteTarget) return;
    setDeletingItem(true);
    const targetId = examDeleteTarget.id;
    const title = examDeleteTarget.title;
    try {
      await api.deleteExam(targetId);
      await refreshAll();
      if (selectedExamId === targetId) {
        setSelectedExamId(null);
      }
      toast.success(`Paket "${title}" telah dihapus.`);
      setExamDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menghapus paket ujian.',
      );
    } finally {
      setDeletingItem(false);
    }
  }

  async function handleWordFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseWordQuestionsFromFile(file);
      setParseResult(parsed);
      toast.info(
        `Berhasil membaca ${parsed.questions.length} butir soal dari file Word.`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal membaca dokumen Word.',
      );
    }
    e.target.value = '';
  }

  async function handleConfirmWordImport() {
    if (!selectedExam || !parseResult || parseResult.questions.length === 0) {
      return;
    }
    setImporting(true);
    try {
      await api.importQuestions(
        selectedExam.id,
        parseResult.questions,
        importMode,
      );
      await refreshAll();
      toast.success(
        `${parseResult.questions.length} soal (termasuk gambar & tabel) berhasil disimpan.`,
      );
      setParseResult(null);
      setActiveTab('bank');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menyimpan soal impor.',
      );
    } finally {
      setImporting(false);
    }
  }

  function handlePreviewQuestionTsv(text: string) {
    setQuestionTsvText(text);
    if (!text.trim()) {
      setQuestionTsvPreview(null);
      return;
    }
    setQuestionTsvPreview(parseQuestionsTsv(text));
  }

  async function handleConfirmQuestionTsvImport() {
    if (
      !selectedExam ||
      !questionTsvPreview ||
      questionTsvPreview.questions.length === 0
    ) {
      return;
    }
    setImportingQuestionTsv(true);
    try {
      await api.importQuestions(
        selectedExam.id,
        questionTsvPreview.questions,
        questionTsvMode,
      );
      await refreshAll();
      toast.success(
        `${questionTsvPreview.questions.length} soal dari TSV berhasil diimpor.`,
      );
      setQuestionTsvText('');
      setQuestionTsvPreview(null);
      setActiveTab('bank');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menyimpan soal TSV.',
      );
    } finally {
      setImportingQuestionTsv(false);
    }
  }

  async function handleAddManualQuestion(e: FormEvent) {
    e.preventDefault();
    if (!selectedExam) return;
    setSavingQuestion(true);

    const options = [
      { key: 'A' as OptionKey, text: optA.trim() },
      { key: 'B' as OptionKey, text: optB.trim() },
      { key: 'C' as OptionKey, text: optC.trim() },
      { key: 'D' as OptionKey, text: optD.trim() },
    ];

    const newQuestion: Question = {
      id: `q-${Date.now().toString(36)}`,
      number: selectedExam.questions.length + 1,
      prompt: qPrompt.trim(),
      promptHtml: escapePlainTextToHtml(qPrompt.trim()),
      options,
      correctOption: qCorrect,
      weight: Number(qWeight) > 0 ? Number(qWeight) : 1,
    };

    try {
      await api.updateExam(selectedExam.id, {
        questions: [...selectedExam.questions, newQuestion],
      });
      await refreshAll();
      setQPrompt('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setQCorrect('A');
      setQWeight(1);
      setShowAddQuestionModal(false);
      toast.success('Soal pilihan ganda baru ditambahkan.');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menambahkan soal.',
      );
    } finally {
      setSavingQuestion(false);
    }
  }

  function openEditQuestion(q: Question) {
    setEditingQuestion(q);
    setEditQPrompt(q.prompt);
    setEditQHtml(q.promptHtml || '');
    setKeepRichMedia(/<(img|table)\b/i.test(q.promptHtml || ''));
    const getOpt = (key: OptionKey) =>
      q.options.find((o) => o.key === key)?.text || '';
    setEditOptA(getOpt('A'));
    setEditOptB(getOpt('B'));
    setEditOptC(getOpt('C'));
    setEditOptD(getOpt('D'));
    setEditQCorrect(q.correctOption || 'A');
    setEditQWeight(q.weight || 1);
  }

  async function handleSaveEditedQuestion(e: FormEvent) {
    e.preventDefault();
    if (!selectedExam || !editingQuestion) return;
    setSavingEditedQuestion(true);

    const promptText = editQPrompt.trim();
    const promptChanged = promptText !== editingQuestion.prompt.trim();
    const hasRichTags = /<(img|table)\b/i.test(editQHtml);

    let nextHtml: string;
    if (!promptChanged && hasRichTags && keepRichMedia) {
      nextHtml = editQHtml;
    } else if (hasRichTags && keepRichMedia) {
      const mediaBlocks = extractRichMediaBlocks(editQHtml);
      nextHtml = mediaBlocks
        ? `${escapePlainTextToHtml(promptText)}\n${mediaBlocks}`
        : escapePlainTextToHtml(promptText);
    } else {
      nextHtml = escapePlainTextToHtml(promptText);
    }

    const updatedQuestions = selectedExam.questions.map((q) => {
      if (q.id !== editingQuestion.id) return q;
      const existingByKey = new Map(q.options.map((o) => [o.key, o]));
      return {
        ...q,
        prompt: promptText,
        promptHtml: nextHtml,
        options: (['A', 'B', 'C', 'D'] as OptionKey[]).map((key) => {
          const textVal =
            key === 'A'
              ? editOptA.trim()
              : key === 'B'
                ? editOptB.trim()
                : key === 'C'
                  ? editOptC.trim()
                  : editOptD.trim();
          const prev = existingByKey.get(key);
          const textChanged = prev && prev.text.trim() !== textVal;
          return {
            key,
            text: textVal,
            ...(!textChanged && prev?.html ? { html: prev.html } : {}),
          };
        }),
        correctOption: editQCorrect,
        weight: Number(editQWeight) > 0 ? Number(editQWeight) : 1,
      };
    });

    try {
      await api.updateExam(selectedExam.id, { questions: updatedQuestions });
      await refreshAll();
      const num = editingQuestion.number;
      setEditingQuestion(null);
      toast.success(`Soal #${num} berhasil diperbarui.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal memperbarui soal.',
      );
    } finally {
      setSavingEditedQuestion(false);
    }
  }

  async function handleQuestionWeightChange(
    questionId: string,
    weight: number,
  ) {
    if (!selectedExam) return;
    setSavingWeightIds((prev) => ({ ...prev, [questionId]: true }));
    const nextQuestions = selectedExam.questions.map((q) =>
      q.id === questionId ? { ...q, weight: weight > 0 ? weight : 1 } : q,
    );
    try {
      await api.updateExam(selectedExam.id, { questions: nextQuestions });
      await refreshAll();
      toast.success('Bobot soal diperbarui.');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal mengubah bobot soal.',
      );
    } finally {
      setSavingWeightIds((prev) => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  }

  async function confirmDeleteQuestion() {
    if (!selectedExam || !questionDeleteTarget) return;
    setDeletingItem(true);
    const remaining = selectedExam.questions.filter(
      (q) => q.id !== questionDeleteTarget.id,
    );
    try {
      await api.updateExam(selectedExam.id, { questions: remaining });
      await refreshAll();
      toast.success('Soal berhasil dihapus dari bank soal.');
      setQuestionDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus soal.');
    } finally {
      setDeletingItem(false);
    }
  }

  const pkgRangeStart =
    filteredExams.length === 0
      ? 0
      : pkgPageSize <= 0
        ? 1
        : (safePkgPage - 1) * pkgPageSize + 1;
  const pkgRangeEnd =
    pkgPageSize <= 0
      ? filteredExams.length
      : Math.min(safePkgPage * pkgPageSize, filteredExams.length);

  return (
    <div className="space-y-6">
      {/* ================================================================= */}
      {/* VIEW 1: DAFTAR PAKET UJIAN (FULL-WIDTH SCALABLE DIRECTORY)        */}
      {/* ================================================================= */}
      {!selectedExam ? (
        <>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Paket &amp; Bank Soal
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-slate-600 tabular-nums">
                <span className="font-medium text-slate-800">
                  {statusCounts.all} paket ujian
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-medium">
                  {statusCounts.active} aktif
                </span>
                <span aria-hidden="true">·</span>
                <span>{statusCounts.draft} draf</span>
                <span aria-hidden="true">·</span>
                <span>{statusCounts.closed} ditutup</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void downloadWordTemplate()}
                className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Template Word</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPackageTsvModal(true)}
                className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Paste TSV Paket</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNewExamModal(true)}
                className="col-span-2 sm:col-auto inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Buat Paket Ujian</span>
              </button>
            </div>
          </div>

          {/* Unified Directory Container */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {/* Search, Segmented Status Filter & Dropdown Filters */}
            <div className="border-b border-slate-200 p-4 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* Search */}
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={pkgSearch}
                    onChange={(e) => setPkgSearch(e.target.value)}
                    placeholder="Cari judul ujian, mata pelajaran, atau kelas..."
                    className="w-full min-h-[42px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white pl-9 pr-9 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                  {pkgSearch && (
                    <button
                      type="button"
                      onClick={() => setPkgSearch('')}
                      aria-label="Hapus pencarian paket"
                      className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Status Segmented Filter */}
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto max-w-full">
                  {(
                    [
                      { key: 'all', label: 'Semua', count: statusCounts.all },
                      {
                        key: 'active',
                        label: 'Aktif',
                        count: statusCounts.active,
                      },
                      {
                        key: 'draft',
                        label: 'Draf',
                        count: statusCounts.draft,
                      },
                      {
                        key: 'closed',
                        label: 'Ditutup',
                        count: statusCounts.closed,
                      },
                    ] as const
                  ).map((item) => {
                    const active = pkgStatusFilter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setPkgStatusFilter(item.key)}
                        className={`min-h-[36px] sm:min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {item.label} ({item.count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Secondary Filters: Mapel, Kelas, Sort */}
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Filter mata pelajaran"
                  value={pkgSubjectFilter}
                  onChange={(e) => setPkgSubjectFilter(e.target.value)}
                  className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="all">Semua Mata Pelajaran</option>
                  {subjectOptions.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter kelas"
                  value={pkgClassFilter}
                  onChange={(e) => setPkgClassFilter(e.target.value)}
                  className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="all">Semua Kelas</option>
                  {classOptions.map((cls) => (
                    <option key={cls} value={cls}>
                      Kelas {cls}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Urutkan paket ujian"
                  value={pkgSort}
                  onChange={(e) =>
                    setPkgSort(e.target.value as PackageSortKey)
                  }
                  className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="newest">Urutkan: Terbaru</option>
                  <option value="title">Urutkan: Judul A–Z</option>
                  <option value="subject">Urutkan: Mapel A–Z</option>
                  <option value="schedule">Urutkan: Jadwal Terdekat</option>
                  <option value="questions">Urutkan: Soal Terbanyak</option>
                </select>

                {hasActivePackageFilters && (
                  <button
                    type="button"
                    onClick={resetPackageFilters}
                    className="min-h-[36px] px-2.5 text-xs font-semibold text-app-accent hover:underline whitespace-nowrap"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            </div>

            {/* Empty States */}
            {exams.length === 0 ? (
              <div className="px-6 py-14 text-center space-y-3">
                <FolderOpen
                  className="mx-auto h-9 w-9 text-slate-300"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-display text-base font-bold text-slate-900">
                    Belum ada paket ujian
                  </p>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Buat paket ujian baru atau impor banyak paket sekaligus dari
                    Excel / Google Sheets menggunakan Paste TSV.
                  </p>
                </div>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowNewExamModal(true)}
                    className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Buat Paket Pertama</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPackageTsvModal(true)}
                    className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Paste TSV Paket</span>
                  </button>
                </div>
              </div>
            ) : filteredExams.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2.5">
                <p className="font-display text-sm font-bold text-slate-900">
                  Tidak ada paket ujian yang cocok
                </p>
                <p className="text-xs text-slate-600">
                  Coba ubah kata kunci pencarian atau filter status, mapel, dan
                  kelas.
                </p>
                <button
                  type="button"
                  onClick={resetPackageFilters}
                  className="mt-1 inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Tampilkan Semua Paket
                </button>
              </div>
            ) : (
              <>
                {/* Desktop High-Density Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                        <th className="px-4 py-3">Paket Ujian</th>
                        <th className="px-4 py-3">Kelas</th>
                        <th className="px-4 py-3">Soal &amp; Durasi</th>
                        <th className="px-4 py-3">Jadwal</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {visibleExams.map((exam) => {
                        const isUpdatingStatus = Boolean(
                          updatingStatusIds[exam.id],
                        );
                        const hasSchedule = Boolean(
                          exam.scheduledStart || exam.scheduledEnd,
                        );
                        const scheduleState = hasSchedule
                          ? getExamScheduleState(exam)
                          : null;
                        const displayedCount =
                          exam.questionCount > 0
                            ? exam.questionCount
                            : exam.questions.length;

                        return (
                          <tr
                            key={exam.id}
                            onClick={() => openExamWorkspace(exam, 'bank')}
                            className="cursor-pointer hover:bg-slate-50/90 transition-colors group"
                          >
                            <td className="px-4 py-3.5 max-w-xs">
                              <p className="font-display font-bold text-slate-900 group-hover:text-app-accent transition-colors leading-snug">
                                {exam.title}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                                {exam.subject} · KKM {exam.passingScore} · Maks{' '}
                                {exam.maxScore}
                                {exam.cameraMode && exam.cameraMode !== 'off'
                                  ? exam.cameraMode === 'required'
                                    ? ' · Kamera Wajib'
                                    : ' · Kamera Opsional'
                                  : ''}
                              </p>
                            </td>

                            <td className="px-4 py-3.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                              {exam.className}
                            </td>

                            <td className="px-4 py-3.5 text-xs tabular-nums whitespace-nowrap">
                              <span
                                className={
                                  exam.questions.length === 0
                                    ? 'font-semibold text-amber-700'
                                    : 'font-semibold text-slate-800'
                                }
                              >
                                {exam.questions.length === 0
                                  ? '0 soal (kosong)'
                                  : `${exam.questions.length} soal`}
                              </span>
                              {exam.questions.length > 0 &&
                                exam.questionCount > 0 &&
                                exam.questionCount !== exam.questions.length && (
                                  <span className="text-slate-500">
                                    {' '}
                                    (tampil {displayedCount})
                                  </span>
                                )}
                              <p className="mt-0.5 text-slate-500">
                                {exam.durationMinutes} menit
                              </p>
                            </td>

                            <td className="px-4 py-3.5 text-xs tabular-nums">
                              {hasSchedule ? (
                                <div className="space-y-0.5">
                                  <p className="text-slate-700 whitespace-nowrap">
                                    {formatScheduleRange(
                                      exam.scheduledStart,
                                      exam.scheduledEnd,
                                    )}
                                  </p>
                                  {scheduleState && (
                                    <p
                                      className={`font-semibold ${
                                        scheduleState === 'upcoming'
                                          ? 'text-amber-700'
                                          : scheduleState === 'ended'
                                            ? 'text-red-700'
                                            : 'text-emerald-700'
                                      }`}
                                    >
                                      {scheduleState === 'upcoming'
                                        ? 'Belum Mulai'
                                        : scheduleState === 'ended'
                                          ? 'Berakhir'
                                          : 'Berlangsung'}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">
                                  Fleksibel
                                </span>
                              )}
                            </td>

                            <td
                              className="px-4 py-3.5 whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={`Status ${exam.title}`}
                                  value={exam.status}
                                  disabled={isUpdatingStatus}
                                  onChange={(e) =>
                                    void handleExamStatusChange(
                                      exam,
                                      e.target.value as ExamStatus,
                                    )
                                  }
                                  className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
                                    exam.status === 'active'
                                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                                      : exam.status === 'draft'
                                        ? 'border-amber-300 bg-amber-50/70 text-amber-900'
                                        : 'border-slate-300 bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  <option value="active">Aktif</option>
                                  <option value="draft">Draf</option>
                                  <option value="closed">Ditutup</option>
                                </select>
                                {isUpdatingStatus && (
                                  <span
                                    role="status"
                                    aria-live="polite"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600"
                                  >
                                    <Loader2
                                      className="h-3.5 w-3.5 animate-spin text-app-accent"
                                      aria-hidden="true"
                                    />
                                    <span>Menyimpan...</span>
                                  </span>
                                )}
                              </div>
                            </td>

                            <td
                              className="px-4 py-3.5 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openExamWorkspace(exam, 'bank')}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-slate-900 hover:bg-slate-900 hover:text-white transition-colors"
                                >
                                  <span>Kelola Soal</span>
                                  <ChevronRight
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                                <button
                                  type="button"
                                  disabled={isUpdatingStatus}
                                  onClick={() => setExamDeleteTarget(exam)}
                                  title="Hapus paket ujian"
                                  aria-label={`Hapus paket ${exam.title}`}
                                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Compact Divided List */}
                <div className="md:hidden divide-y divide-slate-200">
                  {visibleExams.map((exam) => {
                    const isUpdatingStatus = Boolean(
                      updatingStatusIds[exam.id],
                    );
                    const hasSchedule = Boolean(
                      exam.scheduledStart || exam.scheduledEnd,
                    );
                    const scheduleState = hasSchedule
                      ? getExamScheduleState(exam)
                      : null;

                    return (
                      <div key={exam.id} className="p-4 space-y-3">
                        <div
                          onClick={() => openExamWorkspace(exam, 'bank')}
                          className="cursor-pointer space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="font-medium text-slate-700 truncate">
                              {exam.subject}
                            </span>
                            <span className="shrink-0">
                              Kelas {exam.className}
                            </span>
                          </div>
                          <p className="font-display text-base font-bold text-slate-900 leading-snug">
                            {exam.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                            <span
                              className={
                                exam.questions.length === 0
                                  ? 'font-semibold text-amber-700'
                                  : 'font-medium text-slate-800'
                              }
                            >
                              {exam.questions.length === 0
                                ? '0 soal (kosong)'
                                : `${exam.questions.length} soal`}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{exam.durationMinutes} menit</span>
                            <span aria-hidden="true">·</span>
                            <span>KKM {exam.passingScore}</span>
                            {exam.cameraMode && exam.cameraMode !== 'off' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-slate-700">
                                  {exam.cameraMode === 'required'
                                    ? 'Kamera Wajib'
                                    : 'Kamera Opsional'}
                                </span>
                              </>
                            )}
                          </div>

                          {hasSchedule && (
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5 text-xs text-slate-600 tabular-nums">
                              <CalendarClock
                                className="h-3.5 w-3.5 shrink-0 text-slate-400"
                                aria-hidden="true"
                              />
                              <span>
                                {formatScheduleRange(
                                  exam.scheduledStart,
                                  exam.scheduledEnd,
                                )}
                              </span>
                              {scheduleState && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={`font-semibold ${
                                      scheduleState === 'upcoming'
                                        ? 'text-amber-700'
                                        : scheduleState === 'ended'
                                          ? 'text-red-700'
                                          : 'text-emerald-700'
                                    }`}
                                  >
                                    {scheduleState === 'upcoming'
                                      ? 'Belum Mulai'
                                      : scheduleState === 'ended'
                                        ? 'Berakhir'
                                        : 'Berlangsung'}
                                  </span>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Status ${exam.title}`}
                              value={exam.status}
                              disabled={isUpdatingStatus}
                              onChange={(e) =>
                                void handleExamStatusChange(
                                  exam,
                                  e.target.value as ExamStatus,
                                )
                              }
                              className={`min-h-[42px] rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
                                exam.status === 'active'
                                  ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                                  : exam.status === 'draft'
                                    ? 'border-amber-300 bg-amber-50/70 text-amber-900'
                                    : 'border-slate-300 bg-slate-100 text-slate-700'
                              }`}
                            >
                              <option value="active">Aktif</option>
                              <option value="draft">Draf</option>
                              <option value="closed">Ditutup</option>
                            </select>
                            {isUpdatingStatus && (
                              <span
                                role="status"
                                aria-live="polite"
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600"
                              >
                                <Loader2
                                  className="h-3.5 w-3.5 animate-spin text-app-accent"
                                  aria-hidden="true"
                                />
                                <span>Menyimpan...</span>
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openExamWorkspace(exam, 'bank')}
                              className="inline-flex min-h-[42px] items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white"
                            >
                              <span>Kelola Soal</span>
                              <ChevronRight
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </button>
                            <button
                              type="button"
                              disabled={isUpdatingStatus}
                              onClick={() => setExamDeleteTarget(exam)}
                              aria-label={`Hapus paket ${exam.title}`}
                              className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagination Footer */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
                  <div className="flex flex-wrap items-center gap-3 tabular-nums">
                    <span>
                      Menampilkan{' '}
                      <strong className="text-slate-900">
                        {pkgRangeStart}–{pkgRangeEnd}
                      </strong>{' '}
                      dari{' '}
                      <strong className="text-slate-900">
                        {filteredExams.length}
                      </strong>{' '}
                      paket
                    </span>

                    <select
                      aria-label="Jumlah paket per halaman"
                      value={pkgPageSize}
                      onChange={(e) => setPkgPageSize(Number(e.target.value))}
                      className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                    >
                      <option value={12}>12 / halaman</option>
                      <option value={25}>25 / halaman</option>
                      <option value={50}>50 / halaman</option>
                      <option value={0}>Tampilkan semua</option>
                    </select>
                  </div>

                  {pkgTotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePkgPage <= 1}
                        onClick={() => setPkgPage((p) => Math.max(1, p - 1))}
                        className="inline-flex min-h-[36px] sm:min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <span className="px-2 font-mono font-semibold text-slate-800 tabular-nums">
                        {safePkgPage} / {pkgTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePkgPage >= pkgTotalPages}
                        onClick={() =>
                          setPkgPage((p) => Math.min(pkgTotalPages, p + 1))
                        }
                        className="inline-flex min-h-[36px] sm:min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        /* ================================================================= */
        /* VIEW 2: DETAIL PAKET & BANK SOAL (FULL-WIDTH FOCUSED WORKSPACE)   */
        /* ================================================================= */
        <>
          {/* Breadcrumb + Quick Switcher + Quick Status Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={returnToPackageList}
                className="inline-flex min-h-[42px] sm:min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Daftar Paket ({exams.length})</span>
              </button>

              {exams.length > 1 && (
                <select
                  aria-label="Pindah cepat ke paket ujian lain"
                  value={selectedExam.id}
                  onChange={(e) => {
                    const next = exams.find((x) => x.id === e.target.value);
                    if (next) openExamWorkspace(next, activeTab);
                  }}
                  className="min-h-[42px] sm:min-h-[38px] max-w-full sm:max-w-xs truncate rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                >
                  {exams.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.subject} — {item.title} ({item.questions.length}{' '}
                      soal)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center justify-between md:justify-end gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <select
                  aria-label={`Status ${selectedExam.title}`}
                  value={selectedExam.status}
                  disabled={Boolean(updatingStatusIds[selectedExam.id])}
                  onChange={(e) =>
                    void handleExamStatusChange(
                      selectedExam,
                      e.target.value as ExamStatus,
                    )
                  }
                  className={`min-h-[42px] sm:min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
                    selectedExam.status === 'active'
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                      : selectedExam.status === 'draft'
                        ? 'border-amber-300 bg-amber-50/70 text-amber-900'
                        : 'border-slate-300 bg-slate-100 text-slate-700'
                  }`}
                >
                  <option value="active">Status: Aktif (Dibuka)</option>
                  <option value="draft">Status: Draf</option>
                  <option value="closed">Status: Ditutup</option>
                </select>
                {updatingStatusIds[selectedExam.id] && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap"
                  >
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin text-app-accent"
                      aria-hidden="true"
                    />
                    <span>Menyimpan...</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={Boolean(updatingStatusIds[selectedExam.id])}
                onClick={() => setExamDeleteTarget(selectedExam)}
                title="Hapus paket ujian"
                aria-label={`Hapus paket ${selectedExam.title}`}
                className="inline-flex h-[42px] sm:h-[38px] w-[42px] sm:w-[38px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Unified Package Workspace Container */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {/* Package Summary Header */}
            <div className="border-b border-slate-200 p-4 sm:p-6 space-y-4">
              <div className="space-y-1.5">
                <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                  {selectedExam.title}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-600 tabular-nums">
                  <span className="font-medium text-slate-800">
                    {selectedExam.subject}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Kelas {selectedExam.className}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Bank {selectedExam.questions.length} soal
                    {selectedExam.questionCount > 0 &&
                    selectedExam.questionCount !== selectedExam.questions.length
                      ? ` (tampil ${selectedExam.questionCount})`
                      : ''}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedExam.durationMinutes} menit</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    KKM {selectedExam.passingScore} / Maks{' '}
                    {selectedExam.maxScore}
                  </span>
                  {selectedExam.cameraMode &&
                    selectedExam.cameraMode !== 'off' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-800">
                          {selectedExam.cameraMode === 'required'
                            ? 'Kamera Wajib'
                            : 'Kamera Opsional'}
                        </span>
                      </>
                    )}
                </div>

                {(selectedExam.scheduledStart || selectedExam.scheduledEnd) &&
                  (() => {
                    const schedState = getExamScheduleState(selectedExam);
                    return (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                        <CalendarClock
                          className="h-3.5 w-3.5 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <span>
                          {formatScheduleRange(
                            selectedExam.scheduledStart,
                            selectedExam.scheduledEnd,
                          )}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            schedState === 'upcoming'
                              ? 'text-amber-700'
                              : schedState === 'ended'
                                ? 'text-red-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {schedState === 'upcoming'
                            ? 'Belum Mulai'
                            : schedState === 'ended'
                              ? 'Jadwal Berakhir'
                              : 'Sedang Berlangsung'}
                        </span>
                      </div>
                    );
                  })()}
              </div>

              {/* 4-Tab Workspace Navigation */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-full sm:w-fit overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setActiveTab('bank')}
                  className={`inline-flex min-h-[38px] sm:min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    activeTab === 'bank'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Bank Soal ({selectedExam.questions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('word')}
                  className={`inline-flex min-h-[38px] sm:min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'word'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Impor Word (.docx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('tsv')}
                  className={`inline-flex min-h-[38px] sm:min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'tsv'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Paste TSV Soal</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className={`inline-flex min-h-[38px] sm:min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'settings'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pengaturan &amp; Jadwal</span>
                </button>
              </div>
            </div>

            {/* TAB 1: BANK SOAL */}
            {activeTab === 'bank' && (
              <div>
                {/* Question Toolbar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/50 px-4 sm:px-6 py-3.5">
                  <div className="flex flex-1 flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[200px] max-w-md">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={qSearch}
                        onChange={(e) => setQSearch(e.target.value)}
                        placeholder="Cari nomor, pertanyaan, atau pilihan..."
                        className="w-full min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white pl-9 pr-8 py-1.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                      {qSearch && (
                        <button
                          type="button"
                          onClick={() => setQSearch('')}
                          aria-label="Hapus pencarian soal"
                          className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <select
                      aria-label="Filter kunci jawaban"
                      value={qKeyFilter}
                      onChange={(e) =>
                        setQKeyFilter(e.target.value as 'all' | OptionKey)
                      }
                      className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                    >
                      <option value="all">Semua Kunci</option>
                      <option value="A">Kunci A</option>
                      <option value="B">Kunci B</option>
                      <option value="C">Kunci C</option>
                      <option value="D">Kunci D</option>
                    </select>

                    <select
                      aria-label="Filter media soal"
                      value={qMediaFilter}
                      onChange={(e) =>
                        setQMediaFilter(
                          e.target.value as 'all' | 'with_image' | 'with_table',
                        )
                      }
                      className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                    >
                      <option value="all">Semua Media</option>
                      <option value="with_image">
                        Ada Gambar ({qMediaCounts.images})
                      </option>
                      <option value="with_table">
                        Ada Tabel ({qMediaCounts.tables})
                      </option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedExam.questions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openPreviewAt(0)}
                        className="inline-flex min-h-[42px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Preview Soal</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowAddQuestionModal(true)}
                      className="inline-flex min-h-[42px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Tambah Soal Manual</span>
                    </button>
                  </div>
                </div>

                {/* Question List / Empty States */}
                {selectedExam.questions.length === 0 ? (
                  <div className="px-6 py-14 text-center space-y-3">
                    <BookOpen
                      className="mx-auto h-9 w-9 text-slate-300"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="font-display text-base font-bold text-slate-900">
                        Bank soal masih kosong
                      </p>
                      <p className="text-sm text-slate-600 max-w-md mx-auto">
                        Tambahkan soal dengan mengunggah dokumen Word (.docx),
                        menempel TSV dari Excel/Spreadsheet, atau menulis soal
                        secara manual.
                      </p>
                    </div>
                    <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveTab('word')}
                        className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold"
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Impor Word (.docx)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('tsv')}
                        className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <ClipboardPaste
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        <span>Paste TSV Soal</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddQuestionModal(true)}
                        className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tambah Manual</span>
                      </button>
                    </div>
                  </div>
                ) : filteredQuestions.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-2">
                    <p className="text-sm font-semibold text-slate-900">
                      Tidak ada soal yang cocok dengan filter
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setQSearch('');
                        setQKeyFilter('all');
                        setQMediaFilter('all');
                      }}
                      className="text-xs font-semibold text-app-accent hover:underline"
                    >
                      Tampilkan semua {selectedExam.questions.length} soal
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-200">
                      {visibleQuestions.map(({ question: q, index: idx }) => {
                        const safeHtml = q.promptHtml
                          ? sanitizeQuestionHtml(q.promptHtml)
                          : '';
                        const hasImg = questionHasImage(q);
                        const hasTbl = questionHasTable(q);
                        return (
                          <div key={q.id} className="p-4 sm:px-6 sm:py-5">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="min-w-0 flex-1 text-sm text-slate-900">
                                <div className="flex items-start gap-2.5">
                                  <div className="flex flex-col items-start gap-1 shrink-0 pt-0.5">
                                    <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                                      #{String(idx + 1).padStart(2, '0')}
                                    </span>
                                    {(hasImg || hasTbl) && (
                                      <div className="flex flex-col gap-0.5 text-[10px] font-medium text-slate-500">
                                        {hasImg && (
                                          <span
                                            className="inline-flex items-center gap-0.5"
                                            title="Soal memuat gambar"
                                          >
                                            <ImageIcon
                                              className="h-3 w-3 text-app-accent"
                                              aria-hidden="true"
                                            />
                                          </span>
                                        )}
                                        {hasTbl && (
                                          <span
                                            className="inline-flex items-center gap-0.5"
                                            title="Soal memuat tabel"
                                          >
                                            <Table2
                                              className="h-3 w-3 text-slate-500"
                                              aria-hidden="true"
                                            />
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    {safeHtml ? (
                                      <div
                                        onClick={handleRichContentClick}
                                        className="rich-content overflow-x-auto leading-relaxed [&_img]:cursor-zoom-in"
                                        dangerouslySetInnerHTML={{
                                          __html: safeHtml,
                                        }}
                                      />
                                    ) : (
                                      <p className="font-medium leading-relaxed">
                                        {q.prompt}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 border-t sm:border-t-0 border-slate-100 pt-2.5 sm:pt-0">
                                <QuestionWeightInput
                                  questionId={q.id}
                                  weight={q.weight}
                                  saving={Boolean(savingWeightIds[q.id])}
                                  onCommit={handleQuestionWeightChange}
                                />
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openPreviewAt(idx)}
                                    aria-label={`Preview soal ${idx + 1}`}
                                    title="Preview tampilan peserta"
                                    className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-app-accent"
                                  >
                                    <Eye className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditQuestion(q)}
                                    aria-label={`Edit soal ${idx + 1}`}
                                    title="Edit soal"
                                    className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setQuestionDeleteTarget(q)}
                                    aria-label={`Hapus soal ${idx + 1}`}
                                    title="Hapus soal"
                                    className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            </div>

                            <div className="mt-3 sm:pl-9 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs text-slate-600">
                              {q.options.map((o) => {
                                const isKey = o.key === q.correctOption;
                                const safeOptHtml = o.html
                                  ? sanitizeQuestionHtml(o.html)
                                  : '';
                                return (
                                  <div
                                    key={o.key}
                                    className={`flex items-start gap-1.5 rounded-md px-2.5 py-1.5 ${
                                      isKey
                                        ? 'bg-emerald-50 font-semibold text-emerald-900'
                                        : 'bg-slate-50/60 text-slate-700'
                                    }`}
                                  >
                                    <span className="font-mono shrink-0">
                                      {o.key}.
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      {safeOptHtml ? (
                                        <div
                                          onClick={handleRichContentClick}
                                          className="rich-content overflow-x-auto [&_img]:max-h-40 [&_img]:my-1.5 [&_img]:cursor-zoom-in"
                                          dangerouslySetInnerHTML={{
                                            __html: safeOptHtml,
                                          }}
                                        />
                                      ) : (
                                        <span>{o.text}</span>
                                      )}
                                    </div>
                                    {isKey && (
                                      <span className="shrink-0 text-[11px] text-emerald-700">
                                        (Kunci)
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Question Bank Pagination */}
                    {filteredQuestions.length > 20 && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 sm:px-6 py-3 text-xs text-slate-600">
                        <div className="flex flex-wrap items-center gap-3 tabular-nums">
                          <span>
                            Menampilkan{' '}
                            <strong className="text-slate-900">
                              {qPageSize <= 0
                                ? `1–${filteredQuestions.length}`
                                : `${(safeQPage - 1) * qPageSize + 1}–${Math.min(
                                    safeQPage * qPageSize,
                                    filteredQuestions.length,
                                  )}`}
                            </strong>{' '}
                            dari{' '}
                            <strong className="text-slate-900">
                              {filteredQuestions.length}
                            </strong>{' '}
                            soal
                          </span>
                          <select
                            aria-label="Jumlah soal per halaman"
                            value={qPageSize}
                            onChange={(e) =>
                              setQPageSize(Number(e.target.value))
                            }
                            className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                          >
                            <option value={20}>20 / halaman</option>
                            <option value={50}>50 / halaman</option>
                            <option value={0}>Tampilkan semua</option>
                          </select>
                        </div>

                        {qTotalPages > 1 && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={safeQPage <= 1}
                              onClick={() =>
                                setQPage((p) => Math.max(1, p - 1))
                              }
                              className="inline-flex min-h-[36px] sm:min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                              <span>Sebelumnya</span>
                            </button>
                            <span className="px-2 font-mono font-semibold text-slate-800 tabular-nums">
                              {safeQPage} / {qTotalPages}
                            </span>
                            <button
                              type="button"
                              disabled={safeQPage >= qTotalPages}
                              onClick={() =>
                                setQPage((p) => Math.min(qTotalPages, p + 1))
                              }
                              className="inline-flex min-h-[36px] sm:min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <span>Berikutnya</span>
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 2: IMPOR WORD (.DOCX) */}
            {activeTab === 'word' && (
              <div className="p-4 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="space-y-0.5">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Unggah Dokumen Word (.docx)
                    </h2>
                    <p className="text-xs text-slate-600">
                      Mendukung tabel Word 7 kolom beserta gambar dan tabel
                      bersarang di kolom pertanyaan.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowWordFormatGuide((v) => !v)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Contoh Format</span>
                      {showWordFormatGuide ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadWordTemplate()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-app-accent hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unduh Template .docx</span>
                    </button>
                  </div>
                </div>

                {showWordFormatGuide && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <table className="w-full border-collapse text-xs bg-white">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 font-semibold">
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            NO SOAL
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            PERTANYAAN (Teks / Gambar / Tabel)
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            A
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            B
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            C
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            D
                          </th>
                          <th className="border border-slate-300 px-2.5 py-1.5">
                            KUNCI
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="text-slate-600">
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono">
                            1
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            Tujuan teks laporan observasi adalah...
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            Opsi A
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            Opsi B
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            Opsi C
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">
                            Opsi D
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold">
                            D
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/40 p-8 sm:p-10 text-center cursor-pointer hover:border-app-accent hover:bg-slate-50 transition-colors">
                  <Upload
                    className="h-7 w-7 text-app-accent mb-2"
                    aria-hidden="true"
                  />
                  <span className="text-sm font-semibold text-slate-900">
                    Pilih Dokumen Word (.docx)
                  </span>
                  <span className="mt-1 text-xs text-slate-500">
                    Gambar dikompresi otomatis &amp; tabel bersarang di sel
                    PERTANYAAN diproses utuh
                  </span>
                  <input
                    type="file"
                    accept=".docx"
                    onChange={(e) => void handleWordFileUpload(e)}
                    className="sr-only"
                  />
                </label>

                {parseResult && (
                  <div className="space-y-4 border-t border-slate-200 pt-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          Pratinjau Hasil Baca ({parseResult.questions.length}{' '}
                          Soal)
                        </h3>
                        <p className="text-xs text-slate-500">
                          Format terdeteksi:{' '}
                          {parseResult.formatDetected === 'table-7col'
                            ? 'Tabel Word 7 Kolom (Gambar & Tabel didukung)'
                            : 'Teks Bernomor'}
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        <select
                          aria-label="Mode impor soal"
                          value={importMode}
                          onChange={(e) =>
                            setImportMode(
                              e.target.value as 'append' | 'replace',
                            )
                          }
                          className="min-h-[42px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                        >
                          <option value="append">
                            Tambahkan ke bank soal
                          </option>
                          <option value="replace">
                            Ganti seluruh soal lama
                          </option>
                        </select>

                        <button
                          type="button"
                          disabled={
                            importing || parseResult.questions.length === 0
                          }
                          onClick={() => void handleConfirmWordImport()}
                          className="min-h-[44px] sm:min-h-[38px] rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                        >
                          {importing ? 'Menyimpan...' : 'Simpan Soal Terbaca'}
                        </button>
                      </div>
                    </div>

                    {parseResult.errors.length > 0 && (
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 space-y-1">
                        {parseResult.errors.map((err, i) => (
                          <p key={i}>{err}</p>
                        ))}
                      </div>
                    )}

                    {parseResult.warnings.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 space-y-1">
                        {parseResult.warnings.map((w, i) => (
                          <p key={i}>{w}</p>
                        ))}
                      </div>
                    )}

                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 max-h-[460px] overflow-y-auto">
                      {parseResult.questions.map((q) => (
                        <div key={q.id} className="p-4 text-sm">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <span className="font-mono text-xs text-slate-500 mr-2">
                                Soal #{q.number}
                              </span>
                              {q.promptHtml ? (
                                <div
                                  className="rich-content overflow-x-auto mt-1 text-slate-900"
                                  dangerouslySetInnerHTML={{
                                    __html: sanitizeQuestionHtml(q.promptHtml),
                                  }}
                                />
                              ) : (
                                <p className="font-medium text-slate-900 mt-1">
                                  {q.prompt}
                                </p>
                              )}
                            </div>
                            <span className="font-mono text-xs font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                              Kunci: {q.correctOption}
                            </span>
                          </div>
                          <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600">
                            {q.options.map((opt) => {
                              const safeOptHtml = opt.html
                                ? sanitizeQuestionHtml(opt.html)
                                : '';
                              return (
                                <div
                                  key={opt.key}
                                  className={`flex items-start gap-1 ${
                                    opt.key === q.correctOption
                                      ? 'font-semibold text-emerald-800'
                                      : ''
                                  }`}
                                >
                                  <span className="font-mono shrink-0">
                                    {opt.key}.
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    {safeOptHtml ? (
                                      <div
                                        onClick={handleRichContentClick}
                                        className="rich-content overflow-x-auto [&_img]:max-h-36 [&_img]:my-1 [&_img]:cursor-zoom-in"
                                        dangerouslySetInnerHTML={{
                                          __html: safeOptHtml,
                                        }}
                                      />
                                    ) : (
                                      <span>{opt.text}</span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: PASTE TSV SOAL */}
            {activeTab === 'tsv' && (
              <div className="p-4 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="space-y-0.5">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Tempel Data Soal dari Excel / Google Sheets (TSV)
                    </h2>
                    <p className="font-mono text-[11px] text-slate-600">
                      NO SOAL [Tab] PERTANYAAN [Tab] A [Tab] B [Tab] C [Tab] D
                      [Tab] KUNCI [Tab] BOBOT (opsional)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePreviewQuestionTsv(SAMPLE_QUESTION_TSV)}
                    className="self-start sm:self-auto text-xs font-semibold text-app-accent hover:underline whitespace-nowrap shrink-0"
                  >
                    Isi Contoh TSV Soal
                  </button>
                </div>

                <textarea
                  rows={8}
                  value={questionTsvText}
                  onChange={(e) => handlePreviewQuestionTsv(e.target.value)}
                  placeholder="Salin blok sel soal dari Excel atau Google Sheets lalu tempel (Ctrl+V) di sini..."
                  className="w-full rounded-xl border border-slate-300 p-3.5 font-mono text-xs text-slate-800 focus:border-slate-900 focus:outline-none"
                />

                {questionTsvPreview && (
                  <div className="space-y-4 border-t border-slate-200 pt-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <h3 className="font-display text-base font-bold text-slate-900">
                        Pratinjau TSV ({questionTsvPreview.questions.length}{' '}
                        Soal)
                      </h3>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        <select
                          aria-label="Mode impor soal TSV"
                          value={questionTsvMode}
                          onChange={(e) =>
                            setQuestionTsvMode(
                              e.target.value as 'append' | 'replace',
                            )
                          }
                          className="min-h-[42px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                        >
                          <option value="append">
                            Tambahkan ke bank soal
                          </option>
                          <option value="replace">
                            Ganti seluruh soal lama
                          </option>
                        </select>
                        <button
                          type="button"
                          disabled={
                            importingQuestionTsv ||
                            questionTsvPreview.questions.length === 0
                          }
                          onClick={() => void handleConfirmQuestionTsvImport()}
                          className="min-h-[44px] sm:min-h-[38px] rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                        >
                          {importingQuestionTsv
                            ? 'Menyimpan...'
                            : 'Impor Soal TSV'}
                        </button>
                      </div>
                    </div>

                    {questionTsvPreview.errors.length > 0 && (
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                        {questionTsvPreview.errors.map((err, i) => (
                          <p key={i}>{err}</p>
                        ))}
                      </div>
                    )}

                    {questionTsvPreview.warnings.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-1">
                        {questionTsvPreview.warnings.map((w, i) => (
                          <p key={i}>{w}</p>
                        ))}
                      </div>
                    )}

                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 max-h-80 overflow-y-auto">
                      {questionTsvPreview.questions.map((q) => (
                        <div key={q.id} className="p-3.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-slate-900">
                              <span className="font-mono text-slate-500 mr-1.5">
                                #{q.number}
                              </span>
                              {q.prompt}
                            </p>
                            <span className="font-mono font-semibold text-emerald-700 shrink-0">
                              Kunci: {q.correctOption} · Bobot {q.weight}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 text-slate-600">
                            {q.options.map((o) => (
                              <div key={o.key}>
                                <span className="font-mono mr-1">
                                  {o.key}.
                                </span>
                                {o.text}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: PENGATURAN & JADWAL PAKET */}
            {activeTab === 'settings' && (
              <form
                onSubmit={handleSaveExamSettings}
                className="p-4 sm:p-6 space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Informasi Paket, Penilaian &amp; Jadwal
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      Nilai otomatis = (Bobot Benar ÷ Total Bobot Soal Tampil) ×{' '}
                      {editMaxScore}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {savingSettings ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Judul Paket Ujian
                    </label>
                    <input
                      type="text"
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mata Pelajaran
                    </label>
                    <input
                      type="text"
                      required
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target Kelas
                    </label>
                    <input
                      type="text"
                      value={editClass}
                      onChange={(e) => setEditClass(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Jml Soal Tampil
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={selectedExam.questions.length || 999}
                      value={editQuestionCount}
                      onChange={(e) =>
                        setEditQuestionCount(Number(e.target.value))
                      }
                      title="0 = tampilkan semua soal di bank"
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Skala Nilai Maks
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={editMaxScore}
                      onChange={(e) => setEditMaxScore(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Durasi (Menit)
                    </label>
                    <input
                      type="number"
                      min={5}
                      value={editDuration}
                      onChange={(e) => setEditDuration(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Nilai KKM
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={editPassing}
                      onChange={(e) => setEditPassing(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                {/* Schedule Section */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <CalendarClock
                        className="h-4 w-4 text-slate-500"
                        aria-hidden="true"
                      />
                      <span>Jadwal Ujian (Tanggal &amp; Jam)</span>
                    </div>
                    {(editScheduledStart || editScheduledEnd) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditScheduledStart('');
                          setEditScheduledEnd('');
                        }}
                        className="text-xs font-semibold text-red-700 hover:underline"
                      >
                        Hapus Jadwal
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Jadwal Mulai (Opsional)
                      </label>
                      <input
                        type="datetime-local"
                        value={editScheduledStart}
                        onChange={(e) => setEditScheduledStart(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Jadwal Selesai (Opsional)
                      </label>
                      <input
                        type="datetime-local"
                        value={editScheduledEnd}
                        onChange={(e) => setEditScheduledEnd(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm text-slate-900"
                      />
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Kosongkan keduanya agar ujian dapat diakses kapan saja
                    selama status paket Aktif.
                  </p>
                </div>

                <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={editShuffle}
                    onChange={(e) => setEditShuffle(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Acak urutan soal (jika Jml Soal Tampil &lt; Bank Soal, soal
                    dipilih acak)
                  </span>
                </label>

                {/* Camera Snapshot Proctoring Section */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <Camera
                          className="h-4 w-4 text-slate-500"
                          aria-hidden="true"
                        />
                        <span>Kamera Pengawas (Snapshot HP)</span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Izin kamera hanya diminta di awal. Selama ujian berjalan,
                        tidak ada preview maupun indikator kamera di layar siswa.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowClearSnapshotsConfirm(true)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Bersihkan Foto Paket</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        {
                          value: 'off',
                          title: 'Nonaktif',
                          desc: 'Kamera perangkat siswa tidak digunakan.',
                        },
                        {
                          value: 'optional',
                          title: 'Opsional',
                          desc: 'Meminta izin kamera; tetap boleh ujian jika ditolak dan mencatat peringatan ke pengawas.',
                        },
                        {
                          value: 'required',
                          title: 'Wajib Izin Kamera',
                          desc: 'Peserta wajib mengizinkan kamera sebelum soal terbuka. Pengambilan foto berjalan senyap.',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = editCameraMode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setEditCameraMode(opt.value)}
                          className={`rounded-xl border p-3.5 text-left transition-colors ${
                            active
                              ? 'border-app-accent bg-slate-50 ring-1 ring-app-accent'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <p className="text-xs font-bold text-slate-900">
                            {opt.title}
                          </p>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </form>
            )}
          </div>
        </>
      )}

      {/* ================================================================= */}
      {/* MODAL: BUAT PAKET UJIAN BARU                                      */}
      {/* ================================================================= */}
      {showNewExamModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleCreateExam}
            className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Buat Paket Ujian Baru
              </h2>
              <button
                type="button"
                onClick={() => setShowNewExamModal(false)}
                aria-label="Tutup modal buat paket"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Judul Ujian
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Contoh: Penilaian Akhir Semester — Bahasa Indonesia"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mata Pelajaran
                </label>
                <input
                  type="text"
                  required
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Contoh: Bahasa Indonesia"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Kelas (pisahkan koma)
                </label>
                <input
                  type="text"
                  required
                  value={newClass}
                  onChange={(e) => setNewClass(e.target.value)}
                  placeholder="8A, 8B"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Durasi (Menit)
                </label>
                <input
                  type="number"
                  min={5}
                  value={newDuration}
                  onChange={(e) => setNewDuration(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Soal Tampil (0=All)
                </label>
                <input
                  type="number"
                  min={0}
                  value={newQuestionCount}
                  onChange={(e) => setNewQuestionCount(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Skala Maks
                </label>
                <input
                  type="number"
                  min={1}
                  value={newMaxScore}
                  onChange={(e) => setNewMaxScore(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  KKM
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={newPassing}
                  onChange={(e) => setNewPassing(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <CalendarClock
                  className="h-3.5 w-3.5 text-slate-500"
                  aria-hidden="true"
                />
                <span>Jadwal Ujian (Tanggal &amp; Jam — Opsional)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jadwal Mulai
                  </label>
                  <input
                    type="datetime-local"
                    value={newScheduledStart}
                    onChange={(e) => setNewScheduledStart(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jadwal Selesai
                  </label>
                  <input
                    type="datetime-local"
                    value={newScheduledEnd}
                    onChange={(e) => setNewScheduledEnd(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Kosongkan jika ujian dapat dikerjakan kapan saja selama
                berstatus Aktif.
              </p>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1">
                  Kamera Pengawas (Snapshot HP)
                </label>
                <select
                  aria-label="Mode kamera pengawas"
                  value={newCameraMode}
                  onChange={(e) =>
                    setNewCameraMode(e.target.value as ExamCameraMode)
                  }
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900"
                >
                  <option value="off">Nonaktif (Tanpa Kamera)</option>
                  <option value="optional">
                    Opsional (Catat peringatan ke pengawas jika ditolak)
                  </option>
                  <option value="required">
                    Wajib Izin Kamera di Awal Sesi
                  </option>
                </select>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={newShuffle}
                  onChange={(e) => setNewShuffle(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Acak urutan soal untuk setiap siswa</span>
              </label>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowNewExamModal(false)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={creatingExam}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {creatingExam ? 'Menyimpan...' : 'Simpan Paket Ujian'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: PASTE TSV PAKET UJIAN                                      */}
      {/* ================================================================= */}
      {showPackageTsvModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-w-3xl w-full rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Impor Paket Ujian via Paste TSV
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Salin baris tabel dari Excel / Google Sheets (kolom dipisahkan
                  Tab):{' '}
                  <span className="font-mono">
                    Judul | Mapel | Kelas | Durasi | Jml Soal | Nilai Maks | KKM
                    | Status | Jadwal Mulai (opsional) | Jadwal Selesai
                    (opsional)
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPackageTsvModal(false)}
                aria-label="Tutup modal TSV paket"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Tempel teks TSV di bawah ini:
              </span>
              <button
                type="button"
                onClick={() => handlePreviewPackageTsv(SAMPLE_PACKAGE_TSV)}
                className="text-xs font-semibold text-app-accent hover:underline"
              >
                Isi Contoh TSV
              </button>
            </div>

            <textarea
              rows={5}
              value={packageTsvText}
              onChange={(e) => handlePreviewPackageTsv(e.target.value)}
              placeholder={`Judul Ujian\tMata Pelajaran\tKelas\tDurasi\tJml Soal\tNilai Maks\tKKM\tStatus\tJadwal Mulai\tJadwal Selesai\nPTS IPA Kelas 8\tIPA Terpadu\t8A, 8B\t60\t40\t100\t75\tactive\t2026-12-15 08:00\t2026-12-15 10:00`}
              className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-800 focus:border-slate-900 focus:outline-none"
            />

            {packageTsvErrors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                {packageTsvErrors.map((err, i) => (
                  <p key={i}>{err}</p>
                ))}
              </div>
            )}

            {parsedPackages.length > 0 && (
              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="px-3 py-2">Judul Ujian</th>
                      <th className="px-3 py-2">Mapel</th>
                      <th className="px-3 py-2">Kelas</th>
                      <th className="px-3 py-2 text-right">Durasi</th>
                      <th className="px-3 py-2 text-right">Soal</th>
                      <th className="px-3 py-2 text-right">KKM</th>
                      <th className="px-3 py-2">Jadwal</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedPackages.map((pkg, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {pkg.title}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {pkg.subject}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {pkg.className}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.durationMinutes}m
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.questionCount || 'Semua'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.passingScore}
                        </td>
                        <td className="px-3 py-2 text-slate-600 tabular-nums whitespace-nowrap">
                          {formatScheduleRange(
                            pkg.scheduledStart,
                            pkg.scheduledEnd,
                          ) || 'Fleksibel'}
                        </td>
                        <td className="px-3 py-2 font-mono">{pkg.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowPackageTsvModal(false)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importingPackages || parsedPackages.length === 0}
                onClick={() => void handleConfirmPackageTsvImport()}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {importingPackages
                  ? 'Mengimpor...'
                  : `Simpan ${parsedPackages.length} Paket Ujian`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: TAMBAH SOAL MANUAL (PILIHAN GANDA A-D)                     */}
      {/* ================================================================= */}
      {showAddQuestionModal && selectedExam && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleAddManualQuestion}
            className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Tambah Soal Pilihan Ganda (A–D)
                </h2>
                <p className="text-xs text-slate-500">
                  Soal #{selectedExam.questions.length + 1} ·{' '}
                  {selectedExam.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddQuestionModal(false)}
                aria-label="Tutup modal tambah soal"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pertanyaan
              </label>
              <textarea
                rows={3}
                required
                value={qPrompt}
                onChange={(e) => setQPrompt(e.target.value)}
                placeholder="Ketik pertanyaan soal..."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan A
                </label>
                <input
                  type="text"
                  required
                  value={optA}
                  onChange={(e) => setOptA(e.target.value)}
                  placeholder="Isi pilihan A"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan B
                </label>
                <input
                  type="text"
                  required
                  value={optB}
                  onChange={(e) => setOptB(e.target.value)}
                  placeholder="Isi pilihan B"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan C
                </label>
                <input
                  type="text"
                  required
                  value={optC}
                  onChange={(e) => setOptC(e.target.value)}
                  placeholder="Isi pilihan C"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan D
                </label>
                <input
                  type="text"
                  required
                  value={optD}
                  onChange={(e) => setOptD(e.target.value)}
                  placeholder="Isi pilihan D"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kunci Jawaban
                </label>
                <select
                  aria-label="Kunci jawaban"
                  value={qCorrect}
                  onChange={(e) => setQCorrect(e.target.value as OptionKey)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
                >
                  <option value="A">Kunci Jawaban: A</option>
                  <option value="B">Kunci Jawaban: B</option>
                  <option value="C">Kunci Jawaban: C</option>
                  <option value="D">Kunci Jawaban: D</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bobot Soal
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={qWeight}
                  onChange={(e) => setQWeight(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowAddQuestionModal(false)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingQuestion}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {savingQuestion ? 'Menyimpan...' : 'Simpan Soal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: EDIT EXISTING QUESTION                                     */}
      {/* ================================================================= */}
      {editingQuestion && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveEditedQuestion}
            className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="font-display text-lg font-bold text-slate-900">
                Edit Soal #{editingQuestion.number}
              </h2>
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                aria-label="Tutup modal edit soal"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Teks Pertanyaan
              </label>
              <textarea
                rows={3}
                required
                value={editQPrompt}
                onChange={(e) => setEditQPrompt(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            {/<(img|table)\b/i.test(editQHtml) && (
              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={keepRichMedia}
                    onChange={(e) => setKeepRichMedia(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Pertahankan gambar / tabel lampiran saat menyimpan perubahan
                    teks
                  </span>
                </label>

                {keepRichMedia && (
                  <div
                    className="rich-content rounded-lg border border-slate-200 bg-slate-50 p-3 max-h-48 overflow-auto"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeQuestionHtml(
                        extractRichMediaBlocks(editQHtml) || editQHtml,
                      ),
                    }}
                  />
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan A
                </label>
                <input
                  type="text"
                  required
                  value={editOptA}
                  onChange={(e) => setEditOptA(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan B
                </label>
                <input
                  type="text"
                  required
                  value={editOptB}
                  onChange={(e) => setEditOptB(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan C
                </label>
                <input
                  type="text"
                  required
                  value={editOptC}
                  onChange={(e) => setEditOptC(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilihan D
                </label>
                <input
                  type="text"
                  required
                  value={editOptD}
                  onChange={(e) => setEditOptD(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kunci Jawaban
                </label>
                <select
                  value={editQCorrect}
                  onChange={(e) => setEditQCorrect(e.target.value as OptionKey)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
                >
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                  <option value="D">D</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bobot Soal
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={editQWeight}
                  onChange={(e) => setEditQWeight(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEditedQuestion}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {savingEditedQuestion ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Exam Package */}
      <ConfirmDialog
        open={Boolean(examDeleteTarget)}
        title="Hapus Paket Ujian?"
        description={
          examDeleteTarget
            ? `Paket ujian "${examDeleteTarget.title}" (${examDeleteTarget.questions.length} butir soal) akan dihapus permanen.`
            : ''
        }
        confirmLabel="Ya, Hapus Paket"
        busy={deletingItem}
        onCancel={() => setExamDeleteTarget(null)}
        onConfirm={() => void confirmDeleteExam()}
      />

      {/* Confirm Delete Question */}
      <ConfirmDialog
        open={Boolean(questionDeleteTarget)}
        title="Hapus Butir Soal?"
        description={
          questionDeleteTarget
            ? `Soal #${questionDeleteTarget.number} ("${questionDeleteTarget.prompt.slice(0, 75)}${questionDeleteTarget.prompt.length > 75 ? '...' : ''}") akan dihapus dari paket ini.`
            : ''
        }
        confirmLabel="Ya, Hapus Soal"
        busy={deletingItem}
        onCancel={() => setQuestionDeleteTarget(null)}
        onConfirm={() => void confirmDeleteQuestion()}
      />
      {/* Confirm Clear Exam Snapshots */}
      <ConfirmDialog
        open={showClearSnapshotsConfirm}
        title="Bersihkan Foto Pengawasan?"
        description={
          selectedExam
            ? `Seluruh foto snapshot kamera pengawas pada paket "${selectedExam.title}" akan dihapus permanen untuk menghemat kuota penyimpanan. Nilai dan jawaban siswa tidak akan terpengaruh.`
            : ''
        }
        confirmLabel="Ya, Bersihkan Foto"
        busy={clearingSnapshots}
        onCancel={() => setShowClearSnapshotsConfirm(false)}
        onConfirm={() => void confirmClearSnapshots()}
      />

      {/* ================================================================= */}
      {/* MODAL: PREVIEW BANK SOAL (STUDENT VIEW)                           */}
      {/* ================================================================= */}
      {previewOpen &&
        selectedExam &&
        selectedExam.questions.length > 0 &&
        (() => {
          const total = selectedExam.questions.length;
          const safeIdx = Math.max(0, Math.min(previewIdx, total - 1));
          const q = selectedExam.questions[safeIdx];
          const safeHtml = q.promptHtml ? sanitizeQuestionHtml(q.promptHtml) : '';

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Preview Bank Soal"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4"
            >
              <div className="w-full max-w-5xl max-h-[94vh] flex flex-col rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
                {/* Preview Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
                  <div className="min-w-0">
                    <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                      Preview Bank Soal — {selectedExam.subject}
                    </h2>
                    <p className="text-xs text-slate-500 truncate">
                      {selectedExam.title} · {total} butir soal
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewShowKey((v) => !v)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        previewShowKey
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {previewShowKey ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{previewShowKey ? 'Kunci Tampil' : 'Tampilkan Kunci'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreviewOpen(false)}
                      aria-label="Tutup preview bank soal"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                {/* Preview Body */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* Main Student-Like Card */}
                    <section className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs sm:text-sm font-bold text-slate-900 tabular-nums">
                            Soal {safeIdx + 1} / {total}
                          </span>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            · Bobot {q.weight || 1}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewOpen(false);
                            openEditQuestion(q);
                          }}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit Soal</span>
                        </button>
                      </div>

                      {/* Prompt */}
                      <div>
                        {safeHtml ? (
                          <div
                            onClick={handleRichContentClick}
                            className="rich-content overflow-x-auto text-sm sm:text-base font-medium leading-relaxed text-slate-900 [&_img]:cursor-zoom-in"
                            dangerouslySetInnerHTML={{ __html: safeHtml }}
                          />
                        ) : (
                          <p className="text-sm sm:text-base font-medium leading-relaxed text-slate-900">
                            {q.prompt}
                          </p>
                        )}
                      </div>

                      {/* Options A-D */}
                      <div className="space-y-2.5">
                        {q.options.map((opt) => {
                          const isKey =
                            previewShowKey && opt.key === q.correctOption;
                          const safeOptHtml = opt.html
                            ? sanitizeQuestionHtml(opt.html)
                            : '';
                          return (
                            <div
                              key={opt.key}
                              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left ${
                                isKey
                                  ? 'border-emerald-400 bg-emerald-50/70 text-emerald-950'
                                  : 'border-slate-200 bg-white text-slate-800'
                              }`}
                            >
                              <span
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-bold ${
                                  isKey
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {opt.key}
                              </span>
                              <div className="flex-1 min-w-0 text-sm sm:text-base leading-snug pt-0.5">
                                {safeOptHtml ? (
                                  <div
                                    onClick={handleRichContentClick}
                                    className="rich-content overflow-x-auto [&_img]:max-h-56 [&_img]:my-1.5 [&_img]:cursor-zoom-in"
                                    dangerouslySetInnerHTML={{
                                      __html: safeOptHtml,
                                    }}
                                  />
                                ) : (
                                  <span>{opt.text}</span>
                                )}
                              </div>
                              {isKey && (
                                <Check
                                  className="h-4 w-4 shrink-0 text-emerald-700 mt-1.5"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Prev / Next Footer */}
                      <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                        <button
                          type="button"
                          disabled={safeIdx === 0}
                          onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                          <span>Sebelumnya</span>
                        </button>
                        <span className="hidden sm:inline text-[11px] text-slate-500">
                          Gunakan panah ← / → untuk berpindah · klik gambar untuk memperbesar
                        </span>
                        <button
                          type="button"
                          disabled={safeIdx >= total - 1}
                          onClick={() =>
                            setPreviewIdx((i) => Math.min(total - 1, i + 1))
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                        >
                          <span>Selanjutnya</span>
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </section>

                    {/* Right Sidebar Question Grid */}
                    <aside className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                        <h3 className="font-display text-xs sm:text-sm font-bold text-slate-900">
                          Nomor Soal
                        </h3>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {qMediaCounts.images} gambar · {qMediaCounts.tables} tabel
                        </span>
                      </div>

                      <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-5 gap-2 max-h-[360px] overflow-y-auto p-0.5">
                        {selectedExam.questions.map((item, i) => {
                          const isCurrent = i === safeIdx;
                          const itemHasMedia =
                            questionHasImage(item) || questionHasTable(item);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setPreviewIdx(i)}
                              className={`relative h-9 rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors ${
                                isCurrent
                                  ? 'border-app-accent bg-app-accent'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {i + 1}
                              {itemHasMedia && (
                                <span
                                  className={`absolute top-1 right-1 h-1.5 w-1.5 rounded-full ${
                                    isCurrent ? 'bg-white' : 'bg-app-accent'
                                  }`}
                                  title="Memuat gambar/tabel"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <p className="border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 rounded-full bg-app-accent" />
                        <span>Titik menandakan soal berisi gambar atau tabel</span>
                      </p>
                    </aside>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Image Lightbox Modal */}
      {zoomImageSrc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Perbesar gambar soal"
          onClick={() => setZoomImageSrc(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4"
        >
          <button
            type="button"
            onClick={() => setZoomImageSrc(null)}
            aria-label="Tutup pratinjau gambar"
            className="absolute top-4 right-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={zoomImageSrc}
            alt="Pratinjau gambar soal diperbesar"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-xl bg-white object-contain p-1 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}

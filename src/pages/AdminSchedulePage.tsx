import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarClock,
  CalendarPlus,
  CheckSquare,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  Printer,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import { api } from '../lib/api';
import {
  formatCountdownToStart,
  formatIndonesianFullDate,
  formatScheduleRange,
  fromDateTimeLocalInput,
  getExamScheduleState,
  toDateTimeLocalInput,
} from '../lib/schedule';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';
import type { Exam, ExamStatus } from '../types/exam';

type ScheduleTab = 'scheduled' | 'unscheduled';
type DateRangeMode = 'day' | 'week' | 'all';

interface ConflictInfo {
  otherExamId: string;
  otherTitle: string;
  sharedClasses: string[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateKeyToLocal(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const d = parseDateKeyToLocal(dateKey);
  d.setDate(d.getDate() + deltaDays);
  return toLocalDateKey(d);
}

function splitClasses(className: string): string[] {
  return className
    .split(/[,;/]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

function isAllClassesLabel(className: string): boolean {
  const lower = className.trim().toLowerCase();
  return lower === '' || lower.includes('semua') || lower === 'all';
}

function getSharedClasses(classA: string, classB: string): string[] {
  const allA = isAllClassesLabel(classA);
  const allB = isAllClassesLabel(classB);
  if (allA && allB) return ['Semua Kelas'];
  if (allA) return splitClasses(classB);
  if (allB) return splitClasses(classA);

  const tokensA = splitClasses(classA);
  const mapB = new Map(splitClasses(classB).map((c) => [c.toLowerCase(), c]));
  const shared: string[] = [];
  for (const token of tokensA) {
    if (mapB.has(token.toLowerCase())) {
      shared.push(token);
    }
  }
  return shared;
}

function getEffectiveIntervalMs(exam: Exam): { startMs: number; endMs: number } | null {
  const startMs = exam.scheduledStart ? Date.parse(exam.scheduledStart) : Number.NaN;
  const endMs = exam.scheduledEnd ? Date.parse(exam.scheduledEnd) : Number.NaN;
  const durationMs = Math.max(5, exam.durationMinutes || 45) * 60_000;

  if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
    return { startMs, endMs: Math.max(endMs, startMs + 60_000) };
  }
  if (!Number.isNaN(startMs)) {
    return { startMs, endMs: startMs + durationMs };
  }
  if (!Number.isNaN(endMs)) {
    return { startMs: endMs - durationMs, endMs };
  }
  return null;
}

function getExamCoveredDateKeys(exam: Exam): string[] {
  const startMs = exam.scheduledStart ? Date.parse(exam.scheduledStart) : Number.NaN;
  const endMs = exam.scheduledEnd ? Date.parse(exam.scheduledEnd) : Number.NaN;

  if (Number.isNaN(startMs) && Number.isNaN(endMs)) return [];
  if (!Number.isNaN(startMs) && Number.isNaN(endMs)) {
    return [toLocalDateKey(new Date(startMs))];
  }
  if (Number.isNaN(startMs) && !Number.isNaN(endMs)) {
    return [toLocalDateKey(new Date(endMs))];
  }

  const startKey = toLocalDateKey(new Date(startMs));
  const endKey = toLocalDateKey(new Date(endMs));
  if (startKey === endKey) return [startKey];

  const keys: string[] = [];
  let cursor = startKey;
  let guard = 0;
  while (cursor <= endKey && guard < 14) {
    keys.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
    guard += 1;
  }
  if (keys[keys.length - 1] !== endKey) {
    keys.push(endKey);
  }
  return keys;
}

function getExamPrimaryDateKey(exam: Exam): string | null {
  if (exam.scheduledStart) {
    const ms = Date.parse(exam.scheduledStart);
    if (!Number.isNaN(ms)) return toLocalDateKey(new Date(ms));
  }
  if (exam.scheduledEnd) {
    const ms = Date.parse(exam.scheduledEnd);
    if (!Number.isNaN(ms)) return toLocalDateKey(new Date(ms));
  }
  return null;
}

function formatShortDayLabel(dateKey: string): string {
  const d = parseDateKeyToLocal(dateKey);
  return d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function formatFullDateHeading(
  dateKey: string,
  todayKey: string,
  tomorrowKey: string,
): string {
  const d = parseDateKeyToLocal(dateKey);
  const formatted = d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  if (dateKey === todayKey) return `${formatted} · Hari Ini`;
  if (dateKey === tomorrowKey) return `${formatted} · Besok`;
  return formatted;
}

function formatTimeOnly(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function getTimeSlotLabel(exam: Exam): string {
  const startTime = formatTimeOnly(exam.scheduledStart);
  const endTime = formatTimeOnly(exam.scheduledEnd);
  if (startTime && endTime) {
    const sKey = toLocalDateKey(new Date(exam.scheduledStart!));
    const eKey = toLocalDateKey(new Date(exam.scheduledEnd!));
    if (sKey === eKey) {
      return `${startTime} – ${endTime}`;
    }
    return `${startTime} – ${formatShortDayLabel(eKey)} ${endTime}`;
  }
  if (startTime) return `Mulai ${startTime}`;
  if (endTime) return `Selesai ${endTime}`;
  return 'Fleksibel';
}

function getSortTimestamp(exam: Exam): number {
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

function addMinutesToLocalInput(localValue: string, minutes: number): string {
  if (!localValue) return '';
  const d = new Date(localValue);
  if (Number.isNaN(d.getTime())) return '';
  d.setMinutes(d.getMinutes() + minutes);
  return toDateTimeLocalInput(d.toISOString());
}

export default function AdminSchedulePage() {
  const { exams, refreshAll } = useOutletContext<AdminOutletContext>();
  const { settings } = useAppSettings();
  const toast = useToast();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayKey = useMemo(() => toLocalDateKey(new Date(nowMs)), [nowMs]);
  const tomorrowKey = useMemo(() => addDaysToDateKey(todayKey, 1), [todayKey]);

  const [activeTab, setActiveTab] = useState<ScheduleTab>('scheduled');
  const [dateMode, setDateMode] = useState<DateRangeMode>('day');
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    toLocalDateKey(new Date()),
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ExamStatus>('all');

  // Inline status loading per exam
  const [updatingStatusIds, setUpdatingStatusIds] = useState<
    Record<string, boolean>
  >({});

  // Multi-select checkboxes for bulk scheduling
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Quick Edit Schedule Modal (single exam)
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [quickStart, setQuickStart] = useState('');
  const [quickEnd, setQuickEnd] = useState('');
  const [quickStatus, setQuickStatus] = useState<ExamStatus>('active');
  const [savingQuick, setSavingQuick] = useState(false);

  // Bulk Schedule Modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkMode, setBulkMode] = useState<'set' | 'clear'>('set');
  const [bulkStart, setBulkStart] = useState('');
  const [bulkEnd, setBulkEnd] = useState('');
  const [bulkStatusAction, setBulkStatusAction] = useState<'keep' | ExamStatus>(
    'keep',
  );
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  // Print Schedule Modal & Options
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printDocTitle, setPrintDocTitle] = useState(
    settings.scheduleDocumentTitle || 'JADWAL PELAKSANAAN UJIAN',
  );
  const [printSubtitle, setPrintSubtitle] = useState('');
  const [printScope, setPrintScope] = useState<'current' | 'all_scheduled'>(
    'current',
  );
  const [printOnlyActive, setPrintOnlyActive] = useState(true);
  const [printGroupBy, setPrintGroupBy] = useState<'date' | 'class'>('date');
  const [printShowDetails, setPrintShowDetails] = useState(false);
  const [printShowSignature, setPrintShowSignature] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Live 1s clock when any scheduled exam exists
  const scheduledExams = useMemo(
    () => exams.filter((e) => Boolean(e.scheduledStart || e.scheduledEnd)),
    [exams],
  );
  const unscheduledExams = useMemo(
    () => exams.filter((e) => !e.scheduledStart && !e.scheduledEnd),
    [exams],
  );

  useEffect(() => {
    if (scheduledExams.length === 0) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scheduledExams.length]);

  // Prune selectedIds if an exam was deleted
  useEffect(() => {
    const validIds = new Set(exams.map((e) => e.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [exams]);

  // Unique classes across all exams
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

  // Summary counters
  const liveSummary = useMemo(() => {
    let runningNow = 0;
    let todayCount = 0;
    for (const exam of scheduledExams) {
      if (
        exam.status === 'active' &&
        getExamScheduleState(exam, nowMs) === 'open'
      ) {
        runningNow += 1;
      }
      if (getExamCoveredDateKeys(exam).includes(todayKey)) {
        todayCount += 1;
      }
    }
    return {
      scheduledCount: scheduledExams.length,
      unscheduledCount: unscheduledExams.length,
      runningNow,
      todayCount,
    };
  }, [scheduledExams, unscheduledExams.length, nowMs, todayKey]);

  // Active schedule conflict detection (active exams overlapping in time + class)
  const conflictMap = useMemo(() => {
    const map = new Map<string, ConflictInfo[]>();
    const activeWithInterval = scheduledExams
      .filter((e) => e.status === 'active')
      .map((exam) => ({ exam, interval: getEffectiveIntervalMs(exam) }))
      .filter(
        (item): item is { exam: Exam; interval: { startMs: number; endMs: number } } =>
          item.interval !== null,
      );

    for (let i = 0; i < activeWithInterval.length; i += 1) {
      for (let j = i + 1; j < activeWithInterval.length; j += 1) {
        const a = activeWithInterval[i];
        const b = activeWithInterval[j];
        const overlapsTime =
          a.interval.startMs < b.interval.endMs &&
          b.interval.startMs < a.interval.endMs;
        if (!overlapsTime) continue;

        const sharedClasses = getSharedClasses(
          a.exam.className,
          b.exam.className,
        );
        if (sharedClasses.length === 0) continue;

        const listA = map.get(a.exam.id) || [];
        listA.push({
          otherExamId: b.exam.id,
          otherTitle: b.exam.title,
          sharedClasses,
        });
        map.set(a.exam.id, listA);

        const listB = map.get(b.exam.id) || [];
        listB.push({
          otherExamId: a.exam.id,
          otherTitle: a.exam.title,
          sharedClasses,
        });
        map.set(b.exam.id, listB);
      }
    }
    return map;
  }, [scheduledExams]);

  const conflictPairCount = useMemo(() => {
    let total = 0;
    conflictMap.forEach((items) => {
      total += items.length;
    });
    return Math.floor(total / 2);
  }, [conflictMap]);

  // Dynamic day chips: only dates that have at least one scheduled exam
  const populatedDates = useMemo(() => {
    const counts = new Map<string, { total: number; active: number }>();
    for (const exam of scheduledExams) {
      const covered = getExamCoveredDateKeys(exam);
      for (const dateKey of covered) {
        const curr = counts.get(dateKey) || { total: 0, active: 0 };
        curr.total += 1;
        if (exam.status === 'active') curr.active += 1;
        counts.set(dateKey, curr);
      }
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, meta]) => ({ dateKey, ...meta }));
  }, [scheduledExams]);

  const nearestPopulatedDate = useMemo(() => {
    if (populatedDates.length === 0) return null;
    return (
      populatedDates.find((d) => d.dateKey >= todayKey) || populatedDates[0]
    );
  }, [populatedDates, todayKey]);

  // Filter helper shared across scheduled & unscheduled views
  function matchesCommonFilters(exam: Exam): boolean {
    if (statusFilter !== 'all' && exam.status !== statusFilter) return false;
    if (classFilter !== 'all') {
      const classes = splitClasses(exam.className);
      if (!classes.includes(classFilter) && !isAllClassesLabel(exam.className)) {
        return false;
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${exam.title} ${exam.subject} ${exam.className}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  // Filtered scheduled exams for the active dateMode
  const filteredScheduledExams = useMemo(() => {
    const weekEndKey = addDaysToDateKey(todayKey, 6);
    return scheduledExams
      .filter((exam) => {
        if (!matchesCommonFilters(exam)) return false;
        const covered = getExamCoveredDateKeys(exam);
        if (dateMode === 'day') {
          return covered.includes(selectedDate);
        }
        if (dateMode === 'week') {
          return covered.some((k) => k >= todayKey && k <= weekEndKey);
        }
        return true;
      })
      .sort((a, b) => {
        const diff = getSortTimestamp(a) - getSortTimestamp(b);
        if (diff !== 0) return diff;
        return a.title.localeCompare(b.title, 'id');
      });
  }, [
    scheduledExams,
    dateMode,
    selectedDate,
    todayKey,
    statusFilter,
    classFilter,
    searchQuery,
  ]);

  // Group filtered scheduled exams:
  // - In 'day' mode: group by time slot (e.g. 07:30 – 09:00)
  // - In 'week' / 'all' mode: group by primary date
  const dailyTimeGroups = useMemo(() => {
    if (dateMode !== 'day') return [];
    const map = new Map<string, Exam[]>();
    for (const exam of filteredScheduledExams) {
      const slot = getTimeSlotLabel(exam);
      const list = map.get(slot) || [];
      list.push(exam);
      map.set(slot, list);
    }
    return Array.from(map.entries()).map(([slotLabel, items]) => ({
      slotLabel,
      items,
    }));
  }, [dateMode, filteredScheduledExams]);

  const multiDayGroups = useMemo(() => {
    if (dateMode === 'day') return [];
    const map = new Map<string, Exam[]>();
    for (const exam of filteredScheduledExams) {
      const key = getExamPrimaryDateKey(exam) || todayKey;
      const list = map.get(key) || [];
      list.push(exam);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, items]) => ({ dateKey, items }));
  }, [dateMode, filteredScheduledExams, todayKey]);

  const filteredUnscheduledExams = useMemo(() => {
    return unscheduledExams
      .filter((exam) => matchesCommonFilters(exam))
      .sort((a, b) => a.title.localeCompare(b.title, 'id'));
  }, [unscheduledExams, statusFilter, classFilter, searchQuery]);

  const publicScheduleUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/jadwal';
    return `${window.location.origin}/jadwal`;
  }, []);

  useEffect(() => {
    if (!showPrintModal) return;
    let cancelled = false;
    QRCode.toDataURL(publicScheduleUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [showPrintModal, publicScheduleUrl]);

  function openPrintScheduleModal() {
    setPrintDocTitle(
      settings.scheduleDocumentTitle || 'JADWAL PELAKSANAAN UJIAN',
    );
    const classPart =
      classFilter !== 'all' ? ` · Kelas ${classFilter}` : '';
    if (activeTab === 'scheduled') {
      if (dateMode === 'day') {
        const dLabel = parseDateKeyToLocal(selectedDate).toLocaleDateString(
          'id-ID',
          {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          },
        );
        setPrintSubtitle(`${dLabel}${classPart}`);
        setPrintScope('current');
      } else if (dateMode === 'week') {
        setPrintSubtitle(`Periode 7 Hari Ke Depan${classPart}`);
        setPrintScope('current');
      } else {
        setPrintSubtitle(`Seluruh Agenda Terjadwal${classPart}`);
        setPrintScope('all_scheduled');
      }
    } else {
      setPrintSubtitle(`Seluruh Agenda Terjadwal${classPart}`);
      setPrintScope('all_scheduled');
    }
    setShowPrintModal(true);
  }

  const printableExams = useMemo(() => {
    const base =
      printScope === 'all_scheduled' || activeTab === 'unscheduled'
        ? scheduledExams
        : filteredScheduledExams;

    return base
      .filter((exam) => (printOnlyActive ? exam.status === 'active' : true))
      .slice()
      .sort((a, b) => {
        const diff = getSortTimestamp(a) - getSortTimestamp(b);
        if (diff !== 0) return diff;
        return a.title.localeCompare(b.title, 'id');
      });
  }, [
    printScope,
    activeTab,
    scheduledExams,
    filteredScheduledExams,
    printOnlyActive,
  ]);

  const printableDateGroups = useMemo(() => {
    if (printGroupBy !== 'date') return [];
    const map = new Map<string, Exam[]>();
    for (const exam of printableExams) {
      const key =
        printScope === 'current' &&
        activeTab === 'scheduled' &&
        dateMode === 'day'
          ? selectedDate
          : getExamPrimaryDateKey(exam) || todayKey;
      const list = map.get(key) || [];
      list.push(exam);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, items]) => ({ dateKey, items }));
  }, [
    printGroupBy,
    printableExams,
    printScope,
    activeTab,
    dateMode,
    selectedDate,
    todayKey,
  ]);

  const printableClassGroups = useMemo(() => {
    if (printGroupBy !== 'class') return [];
    const map = new Map<string, Exam[]>();
    for (const exam of printableExams) {
      const tokens = isAllClassesLabel(exam.className)
        ? ['Semua Kelas']
        : splitClasses(exam.className);
      const targets = tokens.length > 0 ? tokens : ['Umum'];
      for (const cls of targets) {
        if (
          printScope === 'current' &&
          classFilter !== 'all' &&
          cls !== 'Semua Kelas' &&
          cls !== classFilter
        ) {
          continue;
        }
        const list = map.get(cls) || [];
        list.push(exam);
        map.set(cls, list);
      }
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }))
      .map(([className, items]) => ({ className, items }));
  }, [printGroupBy, printableExams, printScope, classFilter]);

  const printTodayText = useMemo(
    () =>
      new Date(nowMs).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    [nowMs],
  );

  const printTimestampText = useMemo(() => {
    const d = new Date(nowMs);
    const datePart = d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return `${datePart}, ${timePart}`;
  }, [nowMs]);

  // Selection helpers
  function toggleSelectExam(examId: string) {
    setSelectedIds((prev) =>
      prev.includes(examId)
        ? prev.filter((id) => id !== examId)
        : [...prev, examId],
    );
  }

  function toggleSelectAllVisible(visibleList: Exam[]) {
    const visibleIds = visibleList.map((e) => e.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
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

  function openQuickScheduleModal(exam: Exam) {
    setEditingExam(exam);
    if (exam.scheduledStart) {
      setQuickStart(toDateTimeLocalInput(exam.scheduledStart));
    } else {
      // Pre-fill selected date at 07:30 for speed
      const baseDate = dateMode === 'day' ? selectedDate : todayKey;
      setQuickStart(`${baseDate}T07:30`);
    }
    if (exam.scheduledEnd) {
      setQuickEnd(toDateTimeLocalInput(exam.scheduledEnd));
    } else if (exam.scheduledStart) {
      setQuickEnd('');
    } else {
      const baseDate = dateMode === 'day' ? selectedDate : todayKey;
      setQuickEnd(
        addMinutesToLocalInput(`${baseDate}T07:30`, exam.durationMinutes || 60),
      );
    }
    setQuickStatus(exam.status);
  }

  async function handleSaveQuickSchedule(e: FormEvent) {
    e.preventDefault();
    if (!editingExam) return;
    const scheduledStart = fromDateTimeLocalInput(quickStart);
    const scheduledEnd = fromDateTimeLocalInput(quickEnd);
    if (
      scheduledStart &&
      scheduledEnd &&
      Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
    ) {
      toast.error('Waktu selesai jadwal harus lebih akhir dari waktu mulai.');
      return;
    }

    setSavingQuick(true);
    try {
      await api.updateExam(editingExam.id, {
        scheduledStart,
        scheduledEnd,
        status: quickStatus,
      });
      await refreshAll();
      const targetTitle = editingExam.title;
      setEditingExam(null);
      if (scheduledStart) {
        const targetKey = toLocalDateKey(new Date(scheduledStart));
        setSelectedDate(targetKey);
        setDateMode('day');
        setActiveTab('scheduled');
      }
      toast.success(
        scheduledStart || scheduledEnd
          ? `Jadwal "${targetTitle}" berhasil disimpan.`
          : `Jadwal "${targetTitle}" dihapus (kembali fleksibel).`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menyimpan jadwal ujian.',
      );
    } finally {
      setSavingQuick(false);
    }
  }

  function openBulkModal() {
    const baseDate = dateMode === 'day' ? selectedDate : todayKey;
    if (!bulkStart) setBulkStart(`${baseDate}T07:30`);
    if (!bulkEnd) setBulkEnd(`${baseDate}T09:00`);
    setBulkMode('set');
    setBulkStatusAction('keep');
    setShowBulkModal(true);
  }

  async function handleSaveBulkSchedule(e: FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) {
      toast.warning('Pilih minimal satu paket ujian terlebih dahulu.');
      return;
    }

    let scheduledStart: string | null = null;
    let scheduledEnd: string | null = null;

    if (bulkMode === 'set') {
      scheduledStart = fromDateTimeLocalInput(bulkStart);
      scheduledEnd = fromDateTimeLocalInput(bulkEnd);
      if (!scheduledStart && !scheduledEnd) {
        toast.error('Isi minimal Jadwal Mulai atau Jadwal Selesai.');
        return;
      }
      if (
        scheduledStart &&
        scheduledEnd &&
        Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
      ) {
        toast.error('Waktu selesai jadwal harus lebih akhir dari waktu mulai.');
        return;
      }
    }

    setBulkSaving(true);
    setBulkProgress({ done: 0, total: selectedIds.length });
    let successCount = 0;
    let firstError = '';

    try {
      for (let i = 0; i < selectedIds.length; i += 1) {
        const id = selectedIds[i];
        try {
          await api.updateExam(id, {
            scheduledStart,
            scheduledEnd,
            ...(bulkStatusAction !== 'keep' ? { status: bulkStatusAction } : {}),
          });
          successCount += 1;
        } catch (err: unknown) {
          if (!firstError) {
            firstError =
              err instanceof Error ? err.message : 'Gagal memperbarui paket.';
          }
        }
        setBulkProgress({ done: i + 1, total: selectedIds.length });
      }

      await refreshAll();
      setShowBulkModal(false);
      setSelectedIds([]);

      if (bulkMode === 'set' && scheduledStart) {
        setSelectedDate(toLocalDateKey(new Date(scheduledStart)));
        setDateMode('day');
        setActiveTab('scheduled');
      }

      if (successCount === selectedIds.length) {
        toast.success(
          bulkMode === 'set'
            ? `Jadwal ${successCount} paket ujian berhasil diterapkan.`
            : `Jadwal ${successCount} paket ujian dihapus (fleksibel).`,
        );
      } else if (successCount > 0) {
        toast.warning(
          `${successCount} dari ${selectedIds.length} paket berhasil diperbarui. ${firstError}`,
        );
      } else {
        toast.error(firstError || 'Gagal memperbarui jadwal massal.');
      }
    } finally {
      setBulkSaving(false);
      setBulkProgress(null);
    }
  }

  function renderScheduleRow(exam: Exam) {
    const isChecked = selectedIds.includes(exam.id);
    const isUpdatingStatus = Boolean(updatingStatusIds[exam.id]);
    const hasSchedule = Boolean(exam.scheduledStart || exam.scheduledEnd);
    const scheduleState = hasSchedule
      ? getExamScheduleState(exam, nowMs)
      : null;
    const conflicts = conflictMap.get(exam.id) || [];
    const displayedCount =
      exam.questionCount > 0 ? exam.questionCount : exam.questions.length;

    return (
      <div
        key={exam.id}
        className={`p-4 sm:px-5 sm:py-4 transition-colors ${
          isChecked ? 'bg-slate-50/90' : 'bg-white hover:bg-slate-50/60'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          {/* Left: Checkbox + Time Block + Exam Info */}
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => toggleSelectExam(exam.id)}
              aria-label={`Pilih paket ${exam.title}`}
              className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              {isChecked ? (
                <CheckSquare className="h-4 w-4 text-app-accent" />
              ) : (
                <Square className="h-4 w-4" />
              )}
            </button>

            <div className="min-w-0 flex-1 space-y-1">
              {/* Time & Real-time Condition Line */}
              {hasSchedule && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-900">
                    <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {getTimeSlotLabel(exam)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  {scheduleState === 'open' && exam.status === 'active' ? (
                    <span className="font-semibold text-emerald-700">
                      Sedang Berlangsung
                    </span>
                  ) : scheduleState === 'open' && exam.status !== 'active' ? (
                    <span className="font-semibold text-amber-700">
                      Masuk Jam Jadwal (Status {exam.status === 'draft' ? 'Draf' : 'Ditutup'})
                    </span>
                  ) : scheduleState === 'upcoming' ? (
                    <span className="font-medium text-amber-700">
                      Akan Datang
                      {exam.scheduledStart
                        ? ` · Mulai dalam ${formatCountdownToStart(exam.scheduledStart, nowMs)}`
                        : ''}
                    </span>
                  ) : (
                    <span className="font-medium text-slate-500">
                      Jadwal Selesai
                    </span>
                  )}
                </div>
              )}

              {/* Title */}
              <p className="font-display text-sm sm:text-base font-bold text-slate-900 leading-snug">
                {exam.title}
              </p>

              {/* Clean Unboxed Metadata */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                <span className="font-medium text-slate-800">
                  {exam.subject}
                </span>
                <span aria-hidden="true">·</span>
                <span>Kelas {exam.className}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    exam.questions.length === 0
                      ? 'font-semibold text-amber-700'
                      : ''
                  }
                >
                  {exam.questions.length === 0
                    ? '0 soal (belum diisi!)'
                    : `${exam.questions.length} soal${
                        exam.questionCount > 0 &&
                        exam.questionCount !== exam.questions.length
                          ? ` (tampil ${displayedCount})`
                          : ''
                      }`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{exam.durationMinutes} menit</span>
              </div>

              {/* Conflict Warning Line (only if active overlap exists) */}
              {conflicts.length > 0 && (
                <div className="pt-0.5 flex items-start gap-1.5 text-xs font-medium text-red-700">
                  <AlertTriangle
                    className="h-3.5 w-3.5 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Bentrok jadwal aktif (
                    {conflicts
                      .map(
                        (c) =>
                          `Kelas ${c.sharedClasses.join(', ')} dengan "${c.otherTitle}"`,
                      )
                      .join('; ')}
                    )
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Inline Quick Actions */}
          <div className="flex flex-wrap items-center gap-2 pl-11 lg:pl-0 shrink-0">
            <div className="flex items-center gap-1.5">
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
                className={`min-h-[40px] sm:min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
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
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 whitespace-nowrap"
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
              onClick={() => openQuickScheduleModal(exam)}
              className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{hasSchedule ? 'Ubah Jadwal' : 'Atur Jadwal'}</span>
            </button>

            <Link
              to={`/admin?examId=${exam.id}`}
              className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-900 hover:text-slate-900 whitespace-nowrap"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pantau</span>
            </Link>

            <Link
              to={`/admin/soal?examId=${exam.id}`}
              className={`inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                exam.questions.length === 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
              title="Buka Bank Soal paket ini"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Soal</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const currentVisibleExams =
    activeTab === 'scheduled'
      ? filteredScheduledExams
      : filteredUnscheduledExams;

  const allVisibleSelected =
    currentVisibleExams.length > 0 &&
    currentVisibleExams.every((e) => selectedIds.includes(e.id));

  return (
    <>
      <div className="no-print space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Jadwal Ujian
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-slate-600 tabular-nums">
              <span className="font-medium text-slate-800">
                {liveSummary.scheduledCount} terjadwal
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  liveSummary.runningNow > 0
                    ? 'font-semibold text-emerald-700'
                    : ''
                }
              >
                {liveSummary.runningNow} sedang berlangsung
              </span>
              <span aria-hidden="true">·</span>
              <span>{liveSummary.todayCount} hari ini</span>
              <span aria-hidden="true">·</span>
              <span>{liveSummary.unscheduledCount} belum dijadwalkan</span>
              {conflictPairCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-red-700">
                    {conflictPairCount} bentrok aktif
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openPrintScheduleModal}
              disabled={scheduledExams.length === 0}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cetak Jadwal</span>
            </button>

            <button
              type="button"
              onClick={openBulkModal}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {selectedIds.length > 0
                  ? `Atur Jadwal Massal (${selectedIds.length})`
                  : 'Atur Jadwal Massal'}
              </span>
            </button>
          </div>
        </div>

      {/* Conflict Alert Banner (only shown if active conflicts exist) */}
      {conflictPairCount > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5"
        >
          <AlertTriangle
            className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold">
              Terdeteksi {conflictPairCount} bentrok jadwal ujian aktif pada
              kelas dan jam yang tumpang tindih.
            </p>
            <p className="text-xs text-amber-900">
              Periksa tanda peringatan merah pada daftar di bawah, lalu ubah jam
              atau ubah status salah satu paket ke Draf.
            </p>
          </div>
        </div>
      )}

      {/* Main Workspace Container */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {/* Top Tab Switcher + Common Filters */}
        <div className="border-b border-slate-200 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Segmented Mode Tabs */}
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-full sm:w-fit overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setActiveTab('scheduled')}
                className={`min-h-[38px] sm:min-h-[34px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  activeTab === 'scheduled'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Agenda Terjadwal ({scheduledExams.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('unscheduled')}
                className={`min-h-[38px] sm:min-h-[34px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  activeTab === 'unscheduled'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Belum Dijadwalkan ({unscheduledExams.length})
              </button>
            </div>

            {/* Search + Class + Status Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari judul / mapel..."
                  className="w-full min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label="Filter kelas"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="all">Semua Kelas</option>
                {classOptions.map((cls) => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | ExamStatus)
                }
                className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="all">Semua Status</option>
                <option value="active">Aktif</option>
                <option value="draft">Draf</option>
                <option value="closed">Ditutup</option>
              </select>
            </div>
          </div>

          {/* Date Bar (shown on Agenda Terjadwal tab) */}
          {activeTab === 'scheduled' && (
            <div className="space-y-3 border-t border-slate-100 pt-3.5">
              <div className="flex flex-wrap items-center gap-2">
                {/* Date Picker */}
                <div className="relative inline-flex items-center">
                  <Calendar
                    className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    type="date"
                    aria-label="Pilih tanggal jadwal ujian"
                    value={selectedDate}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      setSelectedDate(e.target.value);
                      setDateMode('day');
                    }}
                    className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                {/* Quick Range Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(todayKey);
                      setDateMode('day');
                    }}
                    className={`min-h-[40px] sm:min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      dateMode === 'day' && selectedDate === todayKey
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Hari Ini
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(tomorrowKey);
                      setDateMode('day');
                    }}
                    className={`min-h-[40px] sm:min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      dateMode === 'day' && selectedDate === tomorrowKey
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Besok
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateMode('week')}
                    className={`min-h-[40px] sm:min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      dateMode === 'week'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    7 Hari Ke Depan
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateMode('all')}
                    className={`min-h-[40px] sm:min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      dateMode === 'all'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Semua Terjadwal
                  </button>
                </div>
              </div>

              {/* Dynamic Strip of Populated Exam Dates */}
              {populatedDates.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0 mr-1">
                    Tanggal terisi:
                  </span>
                  {populatedDates.map((d) => {
                    const isSelected =
                      dateMode === 'day' && selectedDate === d.dateKey;
                    const isToday = d.dateKey === todayKey;
                    return (
                      <button
                        key={d.dateKey}
                        type="button"
                        onClick={() => {
                          setSelectedDate(d.dateKey);
                          setDateMode('day');
                        }}
                        className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          isSelected
                            ? 'border-app-accent bg-app-accent font-semibold'
                            : isToday
                              ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/70'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {formatShortDayLabel(d.dateKey)} ({d.total})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Selection / Bulk Action Bar */}
        {currentVisibleExams.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 sm:px-5 py-2.5 text-xs text-slate-600">
            <button
              type="button"
              onClick={() => toggleSelectAllVisible(currentVisibleExams)}
              className="inline-flex min-h-[32px] items-center gap-2 font-medium text-slate-700 hover:text-slate-900"
            >
              {allVisibleSelected ? (
                <CheckSquare className="h-4 w-4 text-app-accent" />
              ) : (
                <Square className="h-4 w-4 text-slate-400" />
              )}
              <span>
                {allVisibleSelected
                  ? 'Batalkan pilih semua di tampilan ini'
                  : `Pilih semua (${currentVisibleExams.length} paket)`}
              </span>
            </button>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2.5">
                <span className="font-semibold text-slate-900 tabular-nums">
                  {selectedIds.length} paket dipilih
                </span>
                <button
                  type="button"
                  onClick={openBulkModal}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Set Jadwal Sekaligus</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  Batal
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB CONTENT 1: AGENDA TERJADWAL */}
        {activeTab === 'scheduled' && (
          <>
            {scheduledExams.length === 0 ? (
              <div className="px-6 py-14 text-center space-y-3">
                <CalendarClock
                  className="mx-auto h-9 w-9 text-slate-300"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-display text-base font-bold text-slate-900">
                    Belum ada paket ujian yang dijadwalkan
                  </p>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Semua paket ujian saat ini masih bersifat fleksibel (tanpa
                    tanggal &amp; jam). Buka tab Belum Dijadwalkan untuk mulai
                    mengatur jadwal ujian.
                  </p>
                </div>
                {unscheduledExams.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('unscheduled')}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      Atur Jadwal ({unscheduledExams.length} Paket Tersedia)
                    </span>
                  </button>
                )}
              </div>
            ) : filteredScheduledExams.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3">
                <p className="font-display text-sm sm:text-base font-bold text-slate-900">
                  {dateMode === 'day'
                    ? `Tidak ada jadwal ujian pada ${formatFullDateHeading(selectedDate, todayKey, tomorrowKey)}`
                    : 'Tidak ada jadwal ujian yang cocok dengan filter'}
                </p>
                <p className="text-xs text-slate-600">
                  Pilih tanggal lain di atas, atau lihat seluruh paket yang
                  sudah memiliki jadwal.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {dateMode === 'day' &&
                    nearestPopulatedDate &&
                    nearestPopulatedDate.dateKey !== selectedDate && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(nearestPopulatedDate.dateKey);
                          setDateMode('day');
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-3.5 py-2 text-xs font-semibold"
                      >
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          Lihat {formatShortDayLabel(nearestPopulatedDate.dateKey)}{' '}
                          ({nearestPopulatedDate.total})
                        </span>
                      </button>
                    )}
                  {dateMode !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setDateMode('all')}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Lihat Semua Terjadwal
                    </button>
                  )}
                  {(searchQuery ||
                    classFilter !== 'all' ||
                    statusFilter !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setClassFilter('all');
                        setStatusFilter('all');
                      }}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              </div>
            ) : dateMode === 'day' ? (
              /* Single-Day Timeline grouped by Time Slot */
              <div>
                <div className="border-b border-slate-200 bg-slate-50/40 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    {formatFullDateHeading(selectedDate, todayKey, tomorrowKey)}
                  </h2>
                  <span className="text-xs font-medium text-slate-600 tabular-nums">
                    {filteredScheduledExams.length} paket ujian
                  </span>
                </div>

                <div className="divide-y divide-slate-200">
                  {dailyTimeGroups.map((group) => (
                    <div key={group.slotLabel}>
                      <div className="bg-slate-50/70 px-4 sm:px-5 py-2 border-b border-slate-100 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-700 tabular-nums">
                          Sesi {group.slotLabel}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {group.items.length} paket
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {group.items.map((exam) => renderScheduleRow(exam))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              /* Multi-Day Timeline (7 Hari / Semua Terjadwal) grouped by Date */
              <div className="divide-y divide-slate-200">
                {multiDayGroups.map((group) => (
                  <div key={group.dateKey}>
                    <div className="bg-slate-50 px-4 sm:px-5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(group.dateKey);
                          setDateMode('day');
                        }}
                        className="font-display text-sm font-bold text-slate-900 hover:text-app-accent text-left"
                      >
                        {formatFullDateHeading(
                          group.dateKey,
                          todayKey,
                          tomorrowKey,
                        )}
                      </button>
                      <span className="text-xs font-medium text-slate-600 tabular-nums shrink-0">
                        {group.items.length} paket
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((exam) => renderScheduleRow(exam))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* TAB CONTENT 2: BELUM DIJADWALKAN */}
        {activeTab === 'unscheduled' && (
          <>
            {unscheduledExams.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="font-display text-base font-bold text-slate-900">
                  Semua paket ujian sudah memiliki jadwal
                </p>
                <p className="text-sm text-slate-600">
                  Buka tab Agenda Terjadwal untuk memantau atau mengubah waktu
                  ujian.
                </p>
              </div>
            ) : filteredUnscheduledExams.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-900">
                  Tidak ada paket belum terjadwal yang cocok dengan filter
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setClassFilter('all');
                    setStatusFilter('all');
                  }}
                  className="text-xs font-semibold text-app-accent hover:underline"
                >
                  Reset Filter
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredUnscheduledExams.map((exam) => renderScheduleRow(exam))}
              </div>
            )}
          </>
        )}
      </div>

      {/* ================================================================= */}
      {/* MODAL: EDIT JADWAL CEPAT (SATU PAKET)                             */}
      {/* ================================================================= */}
      {editingExam && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveQuickSchedule}
            className="max-w-lg w-full rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Atur Jadwal Ujian
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 truncate">
                  {editingExam.title} · {editingExam.subject} · Kelas{' '}
                  {editingExam.className} ({editingExam.durationMinutes}m)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingExam(null)}
                aria-label="Tutup modal jadwal"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jadwal Mulai (Tanggal &amp; Jam)
                </label>
                <input
                  type="datetime-local"
                  value={quickStart}
                  onChange={(e) => setQuickStart(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-slate-700">
                    Jadwal Selesai (Tanggal &amp; Jam)
                  </label>
                  {quickStart && (
                    <button
                      type="button"
                      onClick={() =>
                        setQuickEnd(
                          addMinutesToLocalInput(
                            quickStart,
                            editingExam.durationMinutes || 60,
                          ),
                        )
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-app-accent hover:underline"
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>
                        Otomatis +{editingExam.durationMinutes} menit
                      </span>
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  value={quickEnd}
                  onChange={(e) => setQuickEnd(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status Paket
                </label>
                <select
                  value={quickStatus}
                  onChange={(e) => setQuickStatus(e.target.value as ExamStatus)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
                >
                  <option value="active">Aktif (Dibuka sesuai jadwal)</option>
                  <option value="draft">Draf (Tersembunyi dari siswa)</option>
                  <option value="closed">Ditutup</option>
                </select>
              </div>
            </div>

            {(quickStart || quickEnd) && (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <span className="truncate">
                  {formatScheduleRange(
                    fromDateTimeLocalInput(quickStart),
                    fromDateTimeLocalInput(quickEnd),
                  ) || 'Jadwal tidak valid'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuickStart('');
                    setQuickEnd('');
                  }}
                  className="ml-2 font-semibold text-red-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Hapus Jadwal
                </button>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={savingQuick}
                onClick={() => setEditingExam(null)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingQuick}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {savingQuick && (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>{savingQuick ? 'Menyimpan...' : 'Simpan Jadwal'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: ATUR JADWAL MASSAL                                         */}
      {/* ================================================================= */}
      {showBulkModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveBulkSchedule}
            className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Atur Jadwal Massal
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Terapkan tanggal &amp; jam yang sama ke beberapa paket ujian
                  sekaligus (misalnya Sesi 1 lintas kelas).
                </p>
              </div>
              <button
                type="button"
                disabled={bulkSaving}
                onClick={() => setShowBulkModal(false)}
                aria-label="Tutup modal jadwal massal"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Package Picker inside modal */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 tabular-nums">
                  Paket Ujian Dipilih ({selectedIds.length} / {exams.length})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(exams.map((e) => e.id))}
                    className="font-semibold text-app-accent hover:underline"
                  >
                    Pilih Semua
                  </button>
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="font-semibold text-slate-500 hover:text-slate-900"
                    >
                      Kosongkan
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {exams.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-500">
                    Belum ada paket ujian.
                  </p>
                ) : (
                  exams.map((exam) => {
                    const checked = selectedIds.includes(exam.id);
                    return (
                      <label
                        key={exam.id}
                        className={`flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                          checked ? 'bg-slate-50/90' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectExam(exam.id)}
                          className="rounded border-slate-300"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-900 truncate">
                            {exam.title}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {exam.subject} · Kelas {exam.className}
                            {exam.scheduledStart
                              ? ` · ${formatScheduleRange(exam.scheduledStart, exam.scheduledEnd)}`
                              : ' · Fleksibel'}
                          </p>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Action mode */}
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
              <button
                type="button"
                onClick={() => setBulkMode('set')}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  bulkMode === 'set'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tetapkan Jadwal
              </button>
              <button
                type="button"
                onClick={() => setBulkMode('clear')}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  bulkMode === 'clear'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hapus Jadwal (Fleksibel)
              </button>
            </div>

            {bulkMode === 'set' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jadwal Mulai
                  </label>
                  <input
                    type="datetime-local"
                    value={bulkStart}
                    onChange={(e) => setBulkStart(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jadwal Selesai
                  </label>
                  <input
                    type="datetime-local"
                    value={bulkEnd}
                    onChange={(e) => setBulkEnd(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Perubahan Status Paket (Opsional)
              </label>
              <select
                value={bulkStatusAction}
                onChange={(e) =>
                  setBulkStatusAction(e.target.value as 'keep' | ExamStatus)
                }
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-800"
              >
                <option value="keep">Jangan ubah status masing-masing paket</option>
                <option value="active">Ubah semua ke Aktif</option>
                <option value="draft">Ubah semua ke Draf</option>
                <option value="closed">Ubah semua ke Ditutup</option>
              </select>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={bulkSaving}
                onClick={() => setShowBulkModal(false)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={bulkSaving || selectedIds.length === 0}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {bulkSaving && (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {bulkSaving && bulkProgress
                    ? `Menyimpan ${bulkProgress.done}/${bulkProgress.total}...`
                    : bulkMode === 'set'
                      ? `Terapkan ke ${selectedIds.length} Paket`
                      : `Hapus Jadwal ${selectedIds.length} Paket`}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
      </div>

      {/* ================================================================= */}
      {/* MODAL & LEMBAR CETAK JADWAL RESMI (A4 + QR PUBLIK + TANDA TANGAN) */}
      {/* ================================================================= */}
      {showPrintModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0 print:overflow-visible">
          <div className="mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 space-y-6 print:max-w-none print:border-0 print:p-0 print:rounded-none">
            {/* Toolbar Pratinjau Cetak (disembunyikan saat mencetak) */}
            <div className="no-print space-y-4 border-b border-slate-200 pb-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Pratinjau Cetak Jadwal Ujian ({printableExams.length} Paket)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Atur judul, cakupan, dan kelengkapan kolom sebelum mencetak
                    atau menyimpan sebagai PDF.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={printableExams.length === 0}
                    onClick={() => window.print()}
                    className="inline-flex min-h-[42px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cetak / Simpan PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPrintModal(false)}
                    aria-label="Tutup pratinjau cetak"
                    className="inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Judul Dokumen
                  </label>
                  <input
                    type="text"
                    value={printDocTitle}
                    onChange={(e) => setPrintDocTitle(e.target.value)}
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Subjudul / Periode &amp; Sasaran
                  </label>
                  <input
                    type="text"
                    value={printSubtitle}
                    onChange={(e) => setPrintSubtitle(e.target.value)}
                    placeholder="Contoh: Semester Genap 2026"
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-slate-700 pt-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-800">Cakupan:</span>
                  <select
                    value={printScope}
                    onChange={(e) =>
                      setPrintScope(
                        e.target.value as 'current' | 'all_scheduled',
                      )
                    }
                    className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                  >
                    <option value="current">Sesuai Filter Halaman</option>
                    <option value="all_scheduled">Semua Terjadwal</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-800">
                    Kelompok:
                  </span>
                  <select
                    value={printGroupBy}
                    onChange={(e) =>
                      setPrintGroupBy(e.target.value as 'date' | 'class')
                    }
                    className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                  >
                    <option value="date">Per Tanggal</option>
                    <option value="class">Per Kelas</option>
                  </select>
                </div>

                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={printOnlyActive}
                    onChange={(e) => setPrintOnlyActive(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Hanya Status Aktif</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={printShowDetails}
                    onChange={(e) => setPrintShowDetails(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Kolom Soal &amp; Status (Proktor)</span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={printShowSignature}
                    onChange={(e) => setPrintShowSignature(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Tanda Tangan &amp; QR Jadwal</span>
                </label>
              </div>

              {printShowSignature && !settings.signerName && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
                  <span>
                    Nama penandatangan belum diisi. Anda dapat melengkapinya di
                    menu Pengaturan.
                  </span>
                  <Link
                    to="/admin/pengaturan"
                    onClick={() => setShowPrintModal(false)}
                    className="inline-flex items-center gap-1 font-semibold text-amber-950 underline"
                  >
                    <span>Buka Pengaturan</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>

            {/* Kertas Cetak Resmi */}
            <div className="text-slate-900 space-y-5">
              {/* Kop Dokumen */}
              <div className="flex items-center gap-4 border-b-2 border-slate-900 pb-4">
                {settings.logoDataUrl && (
                  <img
                    src={settings.logoDataUrl}
                    alt={settings.schoolName || settings.appName}
                    className="h-14 w-14 object-contain shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    {settings.schoolName || settings.appName}
                  </p>
                  <h3 className="font-display text-lg sm:text-xl font-bold text-slate-950 leading-tight">
                    {printDocTitle || 'JADWAL PELAKSANAAN UJIAN'}
                  </h3>
                  {printSubtitle && (
                    <p className="mt-0.5 text-xs text-slate-700">
                      {printSubtitle}
                    </p>
                  )}
                </div>
              </div>

              {/* Isi Tabel Jadwal */}
              {printableExams.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center text-sm text-slate-500">
                  Tidak ada paket ujian terjadwal yang sesuai dengan pengaturan
                  cetak saat ini.
                </div>
              ) : printGroupBy === 'date' ? (
                <div className="space-y-5">
                  {printableDateGroups.map((group) => (
                    <div key={group.dateKey} className="space-y-2">
                      <p className="font-display text-xs sm:text-sm font-bold text-slate-900 border-b border-slate-300 pb-1">
                        {formatIndonesianFullDate(
                          parseDateKeyToLocal(group.dateKey).getTime(),
                        )}
                      </p>
                      <table className="w-full border-collapse text-xs tabular-nums">
                        <thead>
                          <tr className="bg-slate-100 text-left text-slate-800">
                            <th className="border border-slate-400 px-2.5 py-2 w-10 text-center font-semibold">
                              No
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-32 font-semibold">
                              Waktu
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 font-semibold">
                              Mata Pelajaran / Paket Ujian
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-28 font-semibold">
                              Kelas
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-20 text-right font-semibold">
                              Durasi
                            </th>
                            {printShowDetails && (
                              <>
                                <th className="border border-slate-400 px-2.5 py-2 w-16 text-right font-semibold">
                                  Soal
                                </th>
                                <th className="border border-slate-400 px-2.5 py-2 w-20 font-semibold">
                                  Status
                                </th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {group.items.map((exam, idx) => {
                            const displayQ =
                              exam.questionCount > 0
                                ? exam.questionCount
                                : exam.questions.length;
                            return (
                              <tr
                                key={exam.id}
                                className="break-inside-avoid bg-white"
                              >
                                <td className="border border-slate-400 px-2.5 py-2 text-center font-mono">
                                  {idx + 1}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2 font-mono font-semibold whitespace-nowrap">
                                  {getTimeSlotLabel(exam)}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2">
                                  <span className="font-semibold text-slate-950">
                                    {exam.subject}
                                  </span>
                                  {exam.title &&
                                    exam.title.toLowerCase() !==
                                      exam.subject.toLowerCase() && (
                                      <span className="block text-[11px] text-slate-600">
                                        {exam.title}
                                      </span>
                                    )}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2">
                                  {exam.className}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2 text-right whitespace-nowrap">
                                  {exam.durationMinutes} mnt
                                </td>
                                {printShowDetails && (
                                  <>
                                    <td className="border border-slate-400 px-2.5 py-2 text-right">
                                      {displayQ}
                                    </td>
                                    <td className="border border-slate-400 px-2.5 py-2">
                                      {exam.status === 'active'
                                        ? 'Aktif'
                                        : exam.status === 'draft'
                                          ? 'Draf'
                                          : 'Ditutup'}
                                    </td>
                                  </>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-5">
                  {printableClassGroups.map((group) => (
                    <div key={group.className} className="space-y-2">
                      <p className="font-display text-xs sm:text-sm font-bold text-slate-900 border-b border-slate-300 pb-1">
                        {group.className === 'Semua Kelas'
                          ? 'Semua Kelas'
                          : `Kelas ${group.className}`}
                      </p>
                      <table className="w-full border-collapse text-xs tabular-nums">
                        <thead>
                          <tr className="bg-slate-100 text-left text-slate-800">
                            <th className="border border-slate-400 px-2.5 py-2 w-10 text-center font-semibold">
                              No
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-36 font-semibold">
                              Hari / Tanggal
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-28 font-semibold">
                              Waktu
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 font-semibold">
                              Mata Pelajaran / Paket Ujian
                            </th>
                            <th className="border border-slate-400 px-2.5 py-2 w-20 text-right font-semibold">
                              Durasi
                            </th>
                            {printShowDetails && (
                              <>
                                <th className="border border-slate-400 px-2.5 py-2 w-16 text-right font-semibold">
                                  Soal
                                </th>
                                <th className="border border-slate-400 px-2.5 py-2 w-20 font-semibold">
                                  Status
                                </th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {group.items.map((exam, idx) => {
                            const primaryKey = getExamPrimaryDateKey(exam);
                            const displayQ =
                              exam.questionCount > 0
                                ? exam.questionCount
                                : exam.questions.length;
                            return (
                              <tr
                                key={`${group.className}-${exam.id}`}
                                className="break-inside-avoid bg-white"
                              >
                                <td className="border border-slate-400 px-2.5 py-2 text-center font-mono">
                                  {idx + 1}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2 whitespace-nowrap">
                                  {primaryKey
                                    ? formatShortDayLabel(primaryKey)
                                    : '-'}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2 font-mono font-semibold whitespace-nowrap">
                                  {getTimeSlotLabel(exam)}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2">
                                  <span className="font-semibold text-slate-950">
                                    {exam.subject}
                                  </span>
                                  {exam.title &&
                                    exam.title.toLowerCase() !==
                                      exam.subject.toLowerCase() && (
                                      <span className="block text-[11px] text-slate-600">
                                        {exam.title}
                                      </span>
                                    )}
                                </td>
                                <td className="border border-slate-400 px-2.5 py-2 text-right whitespace-nowrap">
                                  {exam.durationMinutes} mnt
                                </td>
                                {printShowDetails && (
                                  <>
                                    <td className="border border-slate-400 px-2.5 py-2 text-right">
                                      {displayQ}
                                    </td>
                                    <td className="border border-slate-400 px-2.5 py-2">
                                      {exam.status === 'active'
                                        ? 'Aktif'
                                        : exam.status === 'draft'
                                          ? 'Draf'
                                          : 'Ditutup'}
                                    </td>
                                  </>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}

              {/* Bagian Tanda Tangan QR (pengganti TTD basah, mengarah ke /jadwal) */}
              {printShowSignature && (
                <div className="pt-5 flex flex-col sm:flex-row print:flex-row sm:items-end print:items-end justify-between gap-4 break-inside-avoid">
                  <p className="text-[11px] text-slate-500 leading-relaxed tabular-nums">
                    <span className="font-semibold text-slate-700">
                      {settings.appName || 'Portal Ujian'}
                    </span>
                    {settings.schoolName && (
                      <>
                        {' · '}
                        <span>{settings.schoolName}</span>
                      </>
                    )}
                    {' · '}
                    <span>Dicetak {printTimestampText}</span>
                    <span className="block text-slate-500">
                      Jadwal online:{' '}
                      <span className="font-mono text-slate-700">
                        {publicScheduleUrl}
                      </span>
                    </span>
                  </p>

                  <div className="sm:ml-auto print:ml-auto w-full max-w-[260px] text-xs text-slate-900">
                    <p>
                      {settings.signerCity
                        ? `${settings.signerCity}, ${printTodayText}`
                        : printTodayText}
                    </p>
                    <p className="font-semibold">
                      {settings.signerTitle || 'Kepala Sekolah'}
                    </p>

                    <div className="my-2.5">
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="QR Code Pengesahan & Jadwal Ujian Online"
                          className="h-20 w-20 rounded border border-slate-300 bg-white p-0.5"
                        />
                      ) : (
                        <div className="h-20 w-20 rounded border border-slate-300 bg-white flex items-center justify-center text-[10px] text-slate-400">
                          QR
                        </div>
                      )}
                    </div>

                    <p className="font-bold text-slate-950 underline decoration-slate-400 underline-offset-4">
                      {settings.signerName || '( ........................................ )'}
                    </p>
                    {settings.signerNip && (
                      <p className="mt-1 font-mono text-[11px] text-slate-700">
                        {settings.signerNip}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

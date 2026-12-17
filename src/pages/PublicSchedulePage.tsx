import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  CalendarClock,
  Clock,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  formatCountdownToStart,
  formatIndonesianClock,
  formatIndonesianFullDate,
  getExamScheduleState,
  isExamScheduledForDate,
  toLocalDateKeyFromMs,
} from '../lib/schedule';
import { useAppSettings } from '../lib/settingsContext';
import type { PublicScheduleItem } from '../types/exam';

type PublicRangeMode = 'today' | 'week' | 'all' | 'flexible';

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

function getTimeSlotLabel(exam: PublicScheduleItem): string {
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
  return 'Fleksibel (Tanpa Batas Jam)';
}

function getPrimaryDateKey(exam: PublicScheduleItem): string | null {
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

function getSortMs(exam: PublicScheduleItem): number {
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

export default function PublicSchedulePage() {
  const { settings } = useAppSettings();

  const [exams, setExams] = useState<PublicScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayKey = useMemo(() => toLocalDateKeyFromMs(nowMs), [nowMs]);
  const tomorrowKey = useMemo(() => addDaysToDateKey(todayKey, 1), [todayKey]);

  const [rangeMode, setRangeMode] = useState<PublicRangeMode>('all');
  const [selectedClass, setSelectedClass] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const initializedRangeRef = useRef(false);

  const fetchSchedule = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const res = await api.getPublicSchedule();
      setExams(res.exams);
      setLastUpdatedMs(Date.now());
      if (!initializedRangeRef.current) {
        initializedRangeRef.current = true;
        const currentTodayKey = toLocalDateKeyFromMs(Date.now());
        const hasToday = res.exams.some((ex) =>
          isExamScheduledForDate(ex, currentTodayKey),
        );
        const hasScheduled = res.exams.some(
          (ex) => Boolean(ex.scheduledStart || ex.scheduledEnd),
        );
        if (hasToday) {
          setRangeMode('today');
        } else if (hasScheduled) {
          setRangeMode('all');
        } else {
          setRangeMode('flexible');
        }
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat jadwal ujian.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchSchedule(false);
  }, [fetchSchedule]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const scheduledExams = useMemo(
    () => exams.filter((e) => Boolean(e.scheduledStart || e.scheduledEnd)),
    [exams],
  );
  const flexibleExams = useMemo(
    () => exams.filter((e) => !e.scheduledStart && !e.scheduledEnd),
    [exams],
  );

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

  const summary = useMemo(() => {
    let todayCount = 0;
    let openNowCount = 0;
    for (const exam of exams) {
      if (isExamScheduledForDate(exam, todayKey)) {
        todayCount += 1;
      }
      if (getExamScheduleState(exam, nowMs) === 'open') {
        openNowCount += 1;
      }
    }
    return {
      totalActive: exams.length,
      todayCount,
      openNowCount,
      scheduledCount: scheduledExams.length,
      flexibleCount: flexibleExams.length,
    };
  }, [exams, scheduledExams.length, flexibleExams.length, todayKey, nowMs]);

  const filteredExams = useMemo(() => {
    const weekEndKey = addDaysToDateKey(todayKey, 6);
    const q = searchQuery.trim().toLowerCase();

    return exams
      .filter((exam) => {
        if (selectedClass !== 'all') {
          const classes = splitClasses(exam.className);
          if (
            !classes.includes(selectedClass) &&
            !isAllClassesLabel(exam.className)
          ) {
            return false;
          }
        }
        if (q) {
          const hay =
            `${exam.title} ${exam.subject} ${exam.className}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        const hasSchedule = Boolean(exam.scheduledStart || exam.scheduledEnd);
        if (rangeMode === 'today') {
          return hasSchedule && isExamScheduledForDate(exam, todayKey);
        }
        if (rangeMode === 'week') {
          if (!hasSchedule) return false;
          const startKey = getPrimaryDateKey(exam);
          if (!startKey) return false;
          return (
            isExamScheduledForDate(exam, todayKey) ||
            (startKey >= todayKey && startKey <= weekEndKey)
          );
        }
        if (rangeMode === 'flexible') {
          return !hasSchedule;
        }
        return hasSchedule;
      })
      .sort((a, b) => {
        const diff = getSortMs(a) - getSortMs(b);
        if (diff !== 0) return diff;
        return a.title.localeCompare(b.title, 'id');
      });
  }, [exams, selectedClass, searchQuery, rangeMode, todayKey]);

  const groupedByDate = useMemo(() => {
    if (rangeMode === 'flexible') return [];
    const map = new Map<string, PublicScheduleItem[]>();
    for (const exam of filteredExams) {
      const key =
        rangeMode === 'today'
          ? todayKey
          : getPrimaryDateKey(exam) || todayKey;
      const list = map.get(key) || [];
      list.push(exam);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, items]) => ({ dateKey, items }));
  }, [filteredExams, rangeMode, todayKey]);

  const todayDateLabel = useMemo(
    () => formatIndonesianFullDate(nowMs),
    [nowMs],
  );
  const liveClockLabel = useMemo(() => formatIndonesianClock(nowMs), [nowMs]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Clean 3-zone Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            {settings.logoDataUrl && (
              <img
                src={settings.logoDataUrl}
                alt={settings.schoolName || settings.appName}
                className="h-9 w-9 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
              />
            )}
            <div className="min-w-0">
              <p className="font-display text-sm sm:text-base font-bold text-slate-900 truncate whitespace-nowrap">
                {settings.schoolName || settings.appName || 'Portal Ujian'}
              </p>
            </div>
          </div>

          <Link
            to="/"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-3.5 sm:px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <span>Masuk Ruang Ujian</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Document Header & Live Date */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-500 tabular-nums">
                <Calendar
                  className="h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <span>{todayDateLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-slate-700">
                  {liveClockLabel}
                </span>
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 text-balance">
                {settings.scheduleDocumentTitle || 'Jadwal Pelaksanaan Ujian'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-slate-600 tabular-nums">
                <span>{summary.totalActive} ujian aktif</span>
                <span aria-hidden="true">·</span>
                <span>{summary.todayCount} dijadwalkan hari ini</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    summary.openNowCount > 0
                      ? 'font-semibold text-emerald-700'
                      : ''
                  }
                >
                  {summary.openNowCount} dapat dikerjakan sekarang
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void fetchSchedule(true)}
              className="inline-flex min-h-[42px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 self-start disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{refreshing ? 'Memuat...' : 'Muat Ulang'}</span>
            </button>
          </div>

          {/* Interactive Filter Controls */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-full md:w-fit overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setRangeMode('today')}
                className={`min-h-[36px] sm:min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  rangeMode === 'today'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hari Ini ({summary.todayCount})
              </button>
              <button
                type="button"
                onClick={() => setRangeMode('week')}
                className={`min-h-[36px] sm:min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  rangeMode === 'week'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                7 Hari Ke Depan
              </button>
              <button
                type="button"
                onClick={() => setRangeMode('all')}
                className={`min-h-[36px] sm:min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  rangeMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua Terjadwal ({summary.scheduledCount})
              </button>
              {summary.flexibleCount > 0 && (
                <button
                  type="button"
                  onClick={() => setRangeMode('flexible')}
                  className={`min-h-[36px] sm:min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    rangeMode === 'flexible'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Fleksibel ({summary.flexibleCount})
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial sm:w-52">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari mapel / ujian..."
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
                value={selectedClass}
                onChange={(e) => setSelectedClass(e.target.value)}
                className="min-h-[40px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="all">Semua Kelas</option>
                {classOptions.map((cls) => (
                  <option key={cls} value={cls}>
                    Kelas {cls}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Schedule List */}
        {loading ? (
          <div
            className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 animate-pulse"
            aria-busy="true"
            aria-label="Memuat jadwal ujian"
          >
            <div className="h-5 w-48 rounded bg-slate-200" />
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-16 rounded-lg border border-slate-100 bg-slate-50"
              />
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void fetchSchedule(false)}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
            >
              Coba Lagi
            </button>
          </div>
        ) : filteredExams.length === 0 ? (
          <section className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center space-y-3">
            <CalendarClock
              className="mx-auto h-9 w-9 text-slate-300"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-display text-base font-bold text-slate-900">
                {exams.length === 0
                  ? 'Belum ada jadwal ujian aktif saat ini'
                  : rangeMode === 'today'
                    ? 'Tidak ada jadwal ujian untuk hari ini'
                    : 'Tidak ada jadwal ujian yang cocok dengan filter'}
              </p>
              <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
                {exams.length === 0
                  ? 'Panitia ujian belum mengaktifkan paket ujian. Silakan muat ulang halaman beberapa saat lagi.'
                  : 'Coba lihat semua jadwal terjadwal atau atur ulang filter kelas dan pencarian.'}
              </p>
            </div>
            {exams.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {rangeMode !== 'all' && scheduledExams.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRangeMode('all')}
                    className="inline-flex min-h-[40px] items-center rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold"
                  >
                    Lihat Semua Terjadwal ({scheduledExams.length})
                  </button>
                )}
                {(selectedClass !== 'all' || searchQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClass('all');
                      setSearchQuery('');
                    }}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            )}
          </section>
        ) : rangeMode === 'flexible' ? (
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
            {filteredExams.map((exam) => (
              <div
                key={exam.id}
                className="p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-semibold text-emerald-700">
                      Tersedia Fleksibel (Tanpa Batas Jam)
                    </span>
                  </div>
                  <p className="font-display text-sm sm:text-base font-bold text-slate-900">
                    {exam.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                    <span className="font-medium text-slate-800">
                      {exam.subject}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Kelas {exam.className}</span>
                    <span aria-hidden="true">·</span>
                    <span>{exam.durationMinutes} menit</span>
                    <span aria-hidden="true">·</span>
                    <span>{exam.questionCount} soal</span>
                  </div>
                </div>
                <Link
                  to="/"
                  className="inline-flex min-h-[40px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-slate-900 whitespace-nowrap shrink-0"
                >
                  <span>Masuk Ujian</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ))}
          </section>
        ) : (
          <div className="space-y-4">
            {groupedByDate.map((group) => (
              <section
                key={group.dateKey}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden"
              >
                <div className="border-b border-slate-200 bg-slate-50/70 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    {formatFullDateHeading(
                      group.dateKey,
                      todayKey,
                      tomorrowKey,
                    )}
                  </h2>
                  <span className="text-xs font-medium text-slate-600 tabular-nums">
                    {group.items.length} paket ujian
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {group.items.map((exam) => {
                    const state = getExamScheduleState(exam, nowMs);
                    return (
                      <div
                        key={exam.id}
                        className="p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
                            <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-900">
                              <Clock
                                className="h-3.5 w-3.5 text-slate-400"
                                aria-hidden="true"
                              />
                              {getTimeSlotLabel(exam)}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            {state === 'open' ? (
                              <span className="font-semibold text-emerald-700">
                                Sedang Berlangsung
                              </span>
                            ) : state === 'upcoming' ? (
                              <span className="font-medium text-amber-700">
                                Akan Datang
                                {exam.scheduledStart
                                  ? ` · Mulai dalam ${formatCountdownToStart(exam.scheduledStart, nowMs)}`
                                  : ''}
                              </span>
                            ) : (
                              <span className="font-medium text-slate-500">
                                Sesi Berakhir
                              </span>
                            )}
                          </div>

                          <p className="font-display text-sm sm:text-base font-bold text-slate-900 leading-snug">
                            {exam.title}
                          </p>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                            <span className="font-medium text-slate-800">
                              {exam.subject}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Kelas {exam.className}</span>
                            <span aria-hidden="true">·</span>
                            <span>{exam.durationMinutes} menit</span>
                            <span aria-hidden="true">·</span>
                            <span>{exam.questionCount} soal</span>
                          </div>
                        </div>

                        {state === 'open' && (
                          <Link
                            to="/"
                            className="inline-flex min-h-[40px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
                          >
                            <span>Masuk Ujian</span>
                            <ArrowRight
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          </Link>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{settings.schoolName || settings.appName}</span>
            {settings.signerName && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {settings.signerTitle || 'Penanggung Jawab'}:{' '}
                  {settings.signerName}
                </span>
              </>
            )}
          </div>
          {lastUpdatedMs && (
            <span className="tabular-nums">
              Diperbarui pukul {formatIndonesianClock(lastUpdatedMs)}
            </span>
          )}
        </div>
      </footer>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  Search,
  XCircle,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import PaginationBar from '../components/PaginationBar';
import { api } from '../lib/api';
import { compareClassNames, formatAttemptDuration } from '../lib/examUtils';
import { exportAttemptsToExcel } from '../lib/excelExport';
import { useToast } from '../lib/toastContext';

export default function AdminRecapPage() {
  const { attempts, exams, refreshAll } = useOutletContext<AdminOutletContext>();
  const toast = useToast();
  const [selectedExamId, setSelectedExamId] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [passFilter, setPassFilter] = useState<'all' | 'passed' | 'remedial'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [regrading, setRegrading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const completedAttempts = useMemo(() => {
    return attempts.filter((a) => a.status !== 'in_progress');
  }, [attempts]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of completedAttempts) {
      if (a.className) set.add(a.className);
    }
    return Array.from(set).sort(compareClassNames);
  }, [completedAttempts]);

  const filtered = useMemo(() => {
    return completedAttempts.filter((a) => {
      if (selectedExamId !== 'all' && a.examId !== selectedExamId) return false;
      if (classFilter !== 'all' && a.className !== classFilter) return false;
      if (passFilter === 'passed' && !a.passed) return false;
      if (passFilter === 'remedial' && a.passed) return false;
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
  }, [completedAttempts, selectedExamId, classFilter, passFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startOffset = (safePage - 1) * pageSize;
  const paginatedRecap = useMemo(
    () => filtered.slice(startOffset, startOffset + pageSize),
    [filtered, startOffset, pageSize],
  );

  const summary = useMemo(() => {
    if (filtered.length === 0) {
      return { total: 0, avg: 0, highest: 0, passRate: 0 };
    }
    const scores = filtered.map((a) => a.score ?? 0);
    const avg = scores.reduce((acc, s) => acc + s, 0) / scores.length;
    const highest = Math.max(...scores);
    const passedCount = filtered.filter((a) => a.passed).length;
    const passRate = Math.round((passedCount / filtered.length) * 100);
    return { total: filtered.length, avg, highest, passRate };
  }, [filtered]);

  async function handleRegrade() {
    setRegrading(true);
    try {
      const res = await api.regradeAttempts(selectedExamId);
      await refreshAll();
      toast.success(
        `Penghitungan ulang selesai: ${res.updatedCount} hasil ujian diperbarui sesuai kunci & bobot terbaru.`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menghitung ulang nilai.',
      );
    } finally {
      setRegrading(false);
    }
  }

  function handleExportExcel() {
    if (filtered.length === 0) return;
    exportAttemptsToExcel(filtered);
    toast.success(`Rekap ${filtered.length} peserta diunduh ke Excel.`);
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Rekap Nilai Otomatis &amp; Ekspor Excel
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Hasil koreksi otomatis berbasis bobot soal, ringkasan per kelas, dan unduh
            laporan dalam format Microsoft Excel (.xlsx).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={regrading || completedAttempts.length === 0}
            onClick={() => void handleRegrade()}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{regrading ? 'Menghitung...' : 'Hitung Ulang Nilai'}</span>
          </button>

          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportExcel}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>Unduh Rekap Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Siswa Selesai</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {summary.total}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Rata-Rata Nilai</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {summary.avg.toFixed(1)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Nilai Tertinggi</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-app-accent tabular-nums">
            {summary.highest.toFixed(1)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Ketuntasan KKM</p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {summary.passRate}%
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 overflow-x-auto max-w-full">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'passed', label: 'Lulus KKM' },
              { id: 'remedial', label: 'Remedial' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setPassFilter(tab.id as 'all' | 'passed' | 'remedial');
                  setPage(1);
                }}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  passFilter === tab.id
                    ? 'bg-white text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:flex items-center gap-2.5">
            <select
              aria-label="Filter ujian"
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                setPage(1);
              }}
              className="min-h-[42px] sm:min-h-[40px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
            >
              <option value="all">Semua Paket Ujian</option>
              {exams.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.subject} — {exam.className}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter kelas"
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setPage(1);
              }}
              className="min-h-[42px] sm:min-h-[40px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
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
            placeholder="Cari nama, nomor peserta, kelas..."
            className="min-h-[42px] sm:min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Recap Table (Desktop) & Cards (Mobile) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="p-10 sm:p-12 text-center">
            <p className="font-display text-base font-semibold text-slate-900">
              Belum ada rekap nilai yang sesuai
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Nilai otomatis muncul segera setelah siswa mengumpulkan ujian.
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
                    <th className="py-3 px-4 text-right">Benar</th>
                    <th className="py-3 px-4 text-right">Bobot</th>
                    <th className="py-3 px-4 text-right">Durasi</th>
                    <th className="py-3 px-4 text-right">Nilai Akhir</th>
                    <th className="py-3 px-4">Kelulusan</th>
                    <th className="py-3 px-4 text-right">Rincian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {paginatedRecap.map((a, idx) => (
                    <tr key={a.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                        {startOffset + idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{a.studentName}</div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {a.participantNumber}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {a.className}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 max-w-[220px] truncate">
                        {a.examTitle}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {a.correctCount ?? 0} / {a.totalQuestions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {a.earnedWeight ?? 0} / {a.totalWeight ?? a.totalQuestions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatAttemptDuration(a.startedAt, a.submittedAt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {a.score !== null ? a.score.toFixed(1) : '0.0'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {a.passed ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Lulus KKM</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Remedial</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <Link
                          to={`/admin/rekap/${a.id}`}
                          state={{ from: '/admin/rekap', fromLabel: 'Rekap Nilai' }}
                          className="inline-flex min-h-[36px] items-center px-2 text-xs font-semibold text-app-accent hover:underline"
                        >
                          Lihat Jawaban
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {paginatedRecap.map((a, idx) => (
                <div key={a.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-slate-900 truncate">
                        <span className="font-mono text-xs text-slate-400 mr-1.5 tabular-nums">
                          {startOffset + idx + 1}.
                        </span>
                        {a.studentName}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                        {a.participantNumber} · Kelas {a.className}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 truncate">
                        {a.examTitle}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="block text-[11px] text-slate-500">Nilai</span>
                      <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                        {a.score !== null ? a.score.toFixed(1) : '0.0'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {a.passed ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Lulus KKM</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remedial</span>
                      </span>
                    )}

                    <span className="font-mono text-slate-600 tabular-nums">
                      Benar {a.correctCount ?? 0}/{a.totalQuestions} · Bobot{' '}
                      {a.earnedWeight ?? 0}/{a.totalWeight ?? a.totalQuestions} ·{' '}
                      {formatAttemptDuration(a.startedAt, a.submittedAt)}
                    </span>
                  </div>

                  <Link
                    to={`/admin/rekap/${a.id}`}
                    state={{ from: '/admin/rekap', fromLabel: 'Rekap Nilai' }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-app-accent hover:bg-slate-50"
                  >
                    Lihat Rincian Jawaban
                  </Link>
                </div>
              ))}
            </div>

            <PaginationBar
              totalItems={filtered.length}
              page={safePage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              itemLabel="hasil ujian"
            />
          </>
        )}
      </div>
    </div>
  );
}

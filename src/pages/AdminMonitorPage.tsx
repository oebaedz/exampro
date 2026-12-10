import { useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import ConfirmDialog from '../components/ConfirmDialog';
import { api } from '../lib/api';
import type { StudentAttempt } from '../types/exam';

export default function AdminMonitorPage() {
  const { attempts, exams, refreshAll } = useOutletContext<AdminOutletContext>();

  const [selectedExamId, setSelectedExamId] = useState('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'in_progress' | 'blocked' | 'completed'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const [resetTarget, setResetTarget] = useState<StudentAttempt | null>(null);
  const [resetting, setResetting] = useState(false);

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

  const metrics = useMemo(() => {
    const scope =
      selectedExamId === 'all'
        ? attempts
        : attempts.filter((a) => a.examId === selectedExamId);

    const onlineCount = scope.filter(
      (a) => a.isConnected && a.status === 'in_progress' && !a.isBlocked,
    ).length;
    const inProgressCount = scope.filter((a) => a.status === 'in_progress').length;
    const submittedCount = scope.filter((a) => a.status !== 'in_progress').length;
    const blockedCount = scope.filter(
      (a) => a.status === 'in_progress' && a.isBlocked,
    ).length;

    return { onlineCount, inProgressCount, submittedCount, blockedCount };
  }, [attempts, selectedExamId]);

  async function handleManualRefresh() {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleUnblock(attemptId: string) {
    try {
      await api.unblockAttempt(attemptId);
    } catch {
      // Ignore transient error
    }
  }

  async function confirmResetAttempt() {
    if (!resetTarget) return;
    setResetting(true);
    try {
      await api.deleteAttempt(resetTarget.id);
      setResetTarget(null);
    } catch {
      setResetTarget(null);
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Pemantauan Ujian Siswa Real-Time
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Progres pengerjaan, status koneksi, blokir pindah tab/aplikasi, dan skor
            otomatis diperbarui seketika melalui WebSocket.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleManualRefresh()}
          disabled={refreshing}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Terhubung Online</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.onlineCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Sedang Mengerjakan</p>
          <p className="mt-2 font-mono text-2xl font-bold text-app-accent tabular-nums">
            {metrics.inProgressCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Sudah Selesai</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {metrics.submittedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Sesi Terblokir</p>
          <p className="mt-2 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {metrics.blockedCount}
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'in_progress', label: 'Mengerjakan' },
              { id: 'blocked', label: `Terblokir (${metrics.blockedCount})` },
              { id: 'completed', label: 'Selesai' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() =>
                  setStatusFilter(
                    tab.id as 'all' | 'in_progress' | 'blocked' | 'completed',
                  )
                }
                className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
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
            value={selectedExamId}
            onChange={(e) => setSelectedExamId(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
          >
            <option value="all">Semua Paket Ujian</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.subject} — {exam.className}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, nomor peserta, kelas..."
            className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Live Student Monitor Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {filteredAttempts.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-display text-base font-semibold text-slate-900">
              Belum ada peserta pada filter ini
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Siswa yang login melalui halaman utama akan langsung muncul di sini secara
              real-time.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Peserta</th>
                  <th className="py-3 px-4">Kelas</th>
                  <th className="py-3 px-4">Paket Ujian</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Progres Soal</th>
                  <th className="py-3 px-4 text-right">Pindah Tab</th>
                  <th className="py-3 px-4 text-right">Nilai</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredAttempts.map((a) => {
                  const answeredCount = Object.keys(a.answers || {}).length;
                  const pct =
                    a.totalQuestions > 0
                      ? Math.round((answeredCount / a.totalQuestions) * 100)
                      : 0;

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
                        <div className="font-medium text-slate-900">{a.studentName}</div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {a.participantNumber}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {a.className}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 max-w-[200px] truncate">
                        {a.examTitle}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {a.status === 'in_progress' ? (
                          a.isBlocked ? (
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Diblokir (Pindah Tab)</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-xs font-medium">
                              {a.isConnected ? (
                                <>
                                  <Wifi
                                    className="h-3.5 w-3.5 text-app-accent"
                                    aria-hidden="true"
                                  />
                                  <span className="text-app-accent">
                                    Mengerjakan (Live)
                                  </span>
                                </>
                              ) : (
                                <>
                                  <WifiOff
                                    className="h-3.5 w-3.5 text-slate-400"
                                    aria-hidden="true"
                                  />
                                  <span className="text-slate-600">
                                    Mengerjakan (Jeda)
                                  </span>
                                </>
                              )}
                            </div>
                          )
                        ) : a.status === 'timed_out' ? (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Waktu Habis</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Selesai</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 min-w-[130px]">
                        <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums mb-1">
                          <span>
                            {answeredCount}/{a.totalQuestions}
                          </span>
                          <span className="font-mono">{pct}%</span>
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
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            {a.tabSwitchCount}x
                          </span>
                        ) : (
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            0
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap">
                        {a.score !== null ? (
                          <span
                            className={a.passed ? 'text-emerald-700' : 'text-red-700'}
                          >
                            {a.score.toFixed(1)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {a.status === 'in_progress' && a.isBlocked && (
                            <button
                              type="button"
                              onClick={() => void handleUnblock(a.id)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                            >
                              <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Buka Blokir</span>
                            </button>
                          )}
                          {a.status !== 'in_progress' && (
                            <Link
                              to={`/admin/rekap/${a.id}`}
                              state={{ from: '/admin', fromLabel: 'Pantau Real-Time' }}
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
        )}
      </div>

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
    </div>
  );
}

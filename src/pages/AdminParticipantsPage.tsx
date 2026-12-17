import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Download,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import ConfirmDialog from '../components/ConfirmDialog';
import PaginationBar from '../components/PaginationBar';
import { api } from '../lib/api';
import { compareClassNames } from '../lib/examUtils';
import {
  downloadParticipantsTemplateExcel,
  parseParticipantsFromExcel,
} from '../lib/excelExport';
import { useAppSettings } from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';
import type { StudentParticipant } from '../types/exam';

export default function AdminParticipantsPage() {
  const { participants, refreshAll } = useOutletContext<AdminOutletContext>();
  const { settings } = useAppSettings();
  const toast = useToast();

  const [classFilter, setClassFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Form Add / Edit
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [participantNumber, setParticipantNumber] = useState('');
  const [password, setPassword] = useState('123456');
  const [fullName, setFullName] = useState('');
  const [className, setClassName] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete confirmation & Print cards modal
  const [deleteTarget, setDeleteTarget] = useState<StudentParticipant | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [showPrintCards, setShowPrintCards] = useState(false);

  const classList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of participants) {
      counts.set(p.className, (counts.get(p.className) || 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) =>
      compareClassNames(a, b),
    );
  }, [participants]);

  const filtered = useMemo(() => {
    return participants.filter((p) => {
      if (classFilter !== 'all' && p.className !== classFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          p.fullName.toLowerCase().includes(q) ||
          p.participantNumber.toLowerCase().includes(q) ||
          p.className.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [participants, classFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startOffset = (safePage - 1) * pageSize;
  const paginatedParticipants = useMemo(
    () => filtered.slice(startOffset, startOffset + pageSize),
    [filtered, startOffset, pageSize],
  );

  function openNewForm() {
    setEditingId(null);
    setParticipantNumber('');
    setPassword('123456');
    setFullName('');
    setClassName(classFilter !== 'all' ? classFilter : '');
    setShowForm(true);
  }

  function openEditForm(p: StudentParticipant) {
    setEditingId(p.id);
    setParticipantNumber(p.participantNumber);
    setPassword(p.password);
    setFullName(p.fullName);
    setClassName(p.className);
    setShowForm(true);
  }

  async function handleSaveParticipant(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        await api.updateParticipant(editingId, {
          participantNumber: participantNumber.trim(),
          password: password.trim(),
          fullName: fullName.trim(),
          className: className.trim(),
        });
        toast.success('Data peserta berhasil diperbarui.');
      } else {
        await api.createParticipant({
          participantNumber: participantNumber.trim(),
          password: password.trim(),
          fullName: fullName.trim(),
          className: className.trim(),
        });
        toast.success('Peserta baru berhasil ditambahkan.');
      }
      await refreshAll();
      setShowForm(false);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menyimpan peserta.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const deletedName = deleteTarget.fullName;
    try {
      await api.deleteParticipant(deleteTarget.id);
      await refreshAll();
      toast.success(`Peserta "${deletedName}" dihapus.`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal menghapus peserta.',
      );
    } finally {
      setDeleting(false);
    }
  }

  async function handleExcelUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseParticipantsFromExcel(file);
      const res = await api.importParticipants(parsed);
      await refreshAll();
      toast.success(
        `Impor Excel berhasil: ${res.added} peserta ditambahkan, ${res.updated} diperbarui.`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Gagal mengimpor file Excel.',
      );
    }
    e.target.value = '';
  }

  return (
    <>
      <div className="no-print space-y-6 sm:space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Kelola Peserta &amp; Kelas
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Atur nomor peserta, password login siswa, pengelompokan kelas, serta cetak
              kartu peserta ujian.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => setShowPrintCards(true)}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cetak Kartu</span>
            </button>

            <button
              type="button"
              onClick={downloadParticipantsTemplateExcel}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Template Excel</span>
            </button>

            <label className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Impor Excel</span>
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={(e) => void handleExcelUpload(e)}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={openNewForm}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tambah Peserta</span>
            </button>
          </div>
        </div>

        {/* Form Add / Edit Peserta */}
        {showForm && (
          <form
            onSubmit={handleSaveParticipant}
            className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-slate-900">
              {editingId ? 'Edit Data Peserta' : 'Tambah Peserta Baru'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nomor Peserta
                </label>
                <input
                  type="text"
                  required
                  value={participantNumber}
                  onChange={(e) => setParticipantNumber(e.target.value)}
                  placeholder="Contoh: 2026-8A-003"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password
                </label>
                <input
                  type="text"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 4 karakter"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nama lengkap siswa"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kelas
                </label>
                <input
                  type="text"
                  required
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="Contoh: 8A"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] sm:min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Peserta'}
              </button>
            </div>
          </form>
        )}

        {/* Class Filter Select & Search */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter kelas peserta"
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setPage(1);
              }}
              className="min-h-[42px] sm:min-h-[40px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 focus:border-slate-900 focus:outline-none"
            >
              <option value="all">
                Semua Kelas ({participants.length} siswa)
              </option>
              {classList.map(([cls, count]) => (
                <option key={cls} value={cls}>
                  Kelas {cls} ({count} siswa)
                </option>
              ))}
            </select>

            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {classList.length} rombel
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowPasswords((prev) => !prev)}
              className="inline-flex min-h-[42px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {showPasswords ? (
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{showPasswords ? 'Sembunyikan Sandi' : 'Lihat Sandi'}</span>
            </button>

            <div className="relative w-full sm:w-64">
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
                placeholder="Cari nomor, nama, kelas..."
                className="min-h-[42px] sm:min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Table (Desktop) & Cards (Mobile) */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {filtered.length === 0 ? (
            <div className="p-10 sm:p-12 text-center">
              <p className="font-display text-base font-semibold text-slate-900">
                Belum ada data peserta
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Tambahkan peserta satu per satu atau impor daftar siswa sekaligus dari
                Excel.
              </p>
            </div>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">No</th>
                      <th className="py-3 px-4">Nomor Peserta</th>
                      <th className="py-3 px-4">Password</th>
                      <th className="py-3 px-4">Nama Lengkap</th>
                      <th className="py-3 px-4">Kelas</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {paginatedParticipants.map((p, idx) => (
                      <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                          {startOffset + idx + 1}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {p.participantNumber}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums">
                          {showPasswords ? p.password : '••••••'}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {p.fullName}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {p.className}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditForm(p)}
                              title="Edit peserta"
                              aria-label={`Edit ${p.fullName}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-app-accent"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              title="Hapus peserta"
                              aria-label={`Hapus ${p.fullName}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-200">
                {paginatedParticipants.map((p, idx) => (
                  <div key={p.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 truncate">
                          <span className="font-mono text-xs text-slate-400 mr-1.5 tabular-nums">
                            {startOffset + idx + 1}.
                          </span>
                          {p.fullName}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-slate-600 tabular-nums">
                          {p.participantNumber} · Kelas {p.className}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="block text-[11px] text-slate-500">Sandi</span>
                        <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                          {showPasswords ? p.password : '••••••'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditForm(p)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(p)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Hapus</span>
                      </button>
                    </div>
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
                itemLabel="peserta"
              />
            </>
          )}
        </div>
      </div>

      {/* Confirm Delete Participant */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Data Peserta?"
        description={
          deleteTarget
            ? `Peserta "${deleteTarget.fullName}" (${deleteTarget.participantNumber}, Kelas ${deleteTarget.className}) akan dihapus dari daftar peserta.`
            : ''
        }
        confirmLabel="Ya, Hapus Peserta"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />

      {/* Print Participant Cards Modal & Print Sheet */}
      {showPrintCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 space-y-6 print:border-0 print:p-0 print:rounded-none">
            <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Cetak Kartu Peserta Ujian ({filtered.length} Siswa)
                </h2>
                <p className="text-xs text-slate-600">
                  Menampilkan peserta sesuai filter saat ini (
                  {classFilter === 'all' ? 'Semua Kelas' : `Kelas ${classFilter}`}).
                </p>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold flex-1 sm:flex-initial"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cetak Sekarang</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintCards(false)}
                  aria-label="Tutup pratinjau cetak"
                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 print:grid-cols-2 print:gap-3">
              {filtered.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-300 p-4 text-slate-900 break-inside-avoid"
                >
                  <div className="flex items-center gap-2.5 border-b border-slate-200 pb-2.5">
                    {settings.logoDataUrl && (
                      <img
                        src={settings.logoDataUrl}
                        alt={settings.schoolName}
                        className="h-8 w-8 object-contain"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        KARTU PESERTA UJIAN
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {settings.schoolName} · {settings.appName}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-3 space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Nama Siswa</dt>
                      <dd className="font-semibold text-slate-900 text-right">
                        {p.fullName}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Kelas</dt>
                      <dd className="font-semibold text-slate-900">{p.className}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Nomor Peserta</dt>
                      <dd className="font-mono font-bold text-slate-900">
                        {p.participantNumber}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Password</dt>
                      <dd className="font-mono font-bold text-slate-900">
                        {p.password}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

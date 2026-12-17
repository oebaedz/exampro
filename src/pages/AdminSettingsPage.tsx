import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  EyeOff,
  FileSignature,
  KeyRound,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  getRelativeLuminance,
  useAppSettings,
} from '../lib/settingsContext';
import { useToast } from '../lib/toastContext';
import type { AdminOutletContext } from '../components/AdminLayout';

const ACCENT_PRESETS = [
  { label: 'Biru Akademik', hex: '#1d4ed8' },
  { label: 'Zamrud', hex: '#047857' },
  { label: 'Indigo', hex: '#4338ca' },
  { label: 'Batu Gelap', hex: '#0f172a' },
  { label: 'Merah Marun', hex: '#be123c' },
  { label: 'Amber Gelap', hex: '#b45309' },
];

function SettingsSkeleton() {
  return (
    <div className="space-y-8 max-w-4xl animate-pulse" aria-busy="true" aria-label="Memuat pengaturan">
      <div className="space-y-2">
        <div className="h-7 w-72 rounded-lg bg-slate-200" />
        <div className="h-4 w-96 max-w-full rounded bg-slate-100" />
      </div>

      {[1, 2, 3].map((card) => (
        <div
          key={card}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <div className="h-5 w-48 rounded bg-slate-200" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="h-10 rounded-lg bg-slate-100" />
            <div className="h-10 rounded-lg bg-slate-100" />
          </div>
          <div className="h-10 w-full rounded-lg bg-slate-100" />
        </div>
      ))}
    </div>
  );
}

export default function AdminSettingsPage() {
  const { settings, settingsLoaded, setSettingsState } = useAppSettings();
  const outlet = useOutletContext<AdminOutletContext | undefined>();
  const toast = useToast();

  const [appName, setAppName] = useState(settings.appName);
  const [schoolName, setSchoolName] = useState(settings.schoolName);
  const [logoDataUrl, setLogoDataUrl] = useState(settings.logoDataUrl);
  const [accentColor, setAccentColor] = useState(settings.accentColor);
  const [blockTabSwitch, setBlockTabSwitch] = useState(settings.blockTabSwitch);
  const [tabSwitchLimit, setTabSwitchLimit] = useState(
    settings.tabSwitchLimit || 1,
  );
  const [showScoreToStudent, setShowScoreToStudent] = useState(
    settings.showScoreToStudent,
  );
  const [showReviewToStudent, setShowReviewToStudent] = useState(
    settings.showReviewToStudent,
  );
  const [loginSubtitle, setLoginSubtitle] = useState(settings.loginSubtitle);
  const [scheduleDocumentTitle, setScheduleDocumentTitle] = useState(
    settings.scheduleDocumentTitle,
  );
  const [signerCity, setSignerCity] = useState(settings.signerCity);
  const [signerTitle, setSignerTitle] = useState(settings.signerTitle);
  const [signerName, setSignerName] = useState(settings.signerName);
  const [signerNip, setSignerNip] = useState(settings.signerNip);

  const [newAdminPasscode, setNewAdminPasscode] = useState('');
  const [confirmAdminPasscode, setConfirmAdminPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!settingsLoaded) return;
    setAppName(settings.appName);
    setSchoolName(settings.schoolName);
    setLogoDataUrl(settings.logoDataUrl);
    setAccentColor(settings.accentColor);
    setBlockTabSwitch(settings.blockTabSwitch);
    setTabSwitchLimit(settings.tabSwitchLimit || 1);
    setShowScoreToStudent(settings.showScoreToStudent);
    setShowReviewToStudent(settings.showReviewToStudent);
    setLoginSubtitle(settings.loginSubtitle);
    setScheduleDocumentTitle(
      settings.scheduleDocumentTitle || 'JADWAL PELAKSANAAN UJIAN',
    );
    setSignerCity(settings.signerCity || '');
    setSignerTitle(settings.signerTitle || 'Kepala Sekolah');
    setSignerName(settings.signerName || '');
    setSignerNip(settings.signerNip || '');
  }, [settings, settingsLoaded]);

  if (!settingsLoaded) {
    return <SettingsSkeleton />;
  }

  const isLightAccent = getRelativeLuminance(accentColor) > 0.42;

  function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      const msg = 'File logo harus berupa gambar (PNG/JPG/SVG).';
      setFeedback({ type: 'err', text: msg });
      toast.error(msg);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      if (file.type === 'image/svg+xml' || result.length < 60_000) {
        setLogoDataUrl(result);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setLogoDataUrl(canvas.toDataURL('image/png'));
        } else {
          setLogoDataUrl(result);
        }
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const trimmedCode = newAdminPasscode.trim();
    const trimmedConfirm = confirmAdminPasscode.trim();
    if (trimmedCode) {
      if (trimmedCode.length < 4) {
        const msg = 'Kode akses admin baru minimal terdiri dari 4 karakter.';
        setFeedback({ type: 'err', text: msg });
        toast.error(msg);
        return;
      }
      if (trimmedCode !== trimmedConfirm) {
        const msg = 'Konfirmasi kode akses admin tidak cocok.';
        setFeedback({ type: 'err', text: msg });
        toast.error(msg);
        return;
      }
    }

    setSaving(true);
    try {
      const res = await api.updateSettings({
        appName: appName.trim() || settings.appName || 'Portal Ujian',
        schoolName: schoolName.trim() || settings.schoolName || 'Sekolah',
        logoDataUrl,
        accentColor,
        blockTabSwitch,
        tabSwitchLimit: Math.max(1, Math.min(10, Number(tabSwitchLimit) || 1)),
        showScoreToStudent,
        showReviewToStudent,
        loginSubtitle: loginSubtitle.trim(),
        scheduleDocumentTitle:
          scheduleDocumentTitle.trim() || 'JADWAL PELAKSANAAN UJIAN',
        signerCity: signerCity.trim(),
        signerTitle: signerTitle.trim(),
        signerName: signerName.trim(),
        signerNip: signerNip.trim(),
        ...(trimmedCode ? { newAdminPasscode: trimmedCode } : {}),
      });
      setSettingsState(res.settings);
      if (res.adminPasscodeUpdated && trimmedCode) {
        outlet?.updateSessionAdminCode(trimmedCode);
        setNewAdminPasscode('');
        setConfirmAdminPasscode('');
      }
      const successText = res.adminPasscodeUpdated
        ? 'Pengaturan aplikasi, keamanan tab, dan kode akses admin berhasil diperbarui.'
        : 'Pengaturan identitas sekolah, tema aksen, dan keamanan tab berhasil disimpan.';
      setFeedback({ type: 'ok', text: successText });
      toast.success(successText, 'Pengaturan Tersimpan');
    } catch (err: unknown) {
      const errText =
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.';
      setFeedback({ type: 'err', text: errText });
      toast.error(errText);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Pengaturan Aplikasi &amp; Keamanan Ujian
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Sesuaikan nama aplikasi, identitas sekolah, logo tab &amp; halaman,
          warna aksen utama, kode akses admin, dan kebijakan blokir pindah tab siswa.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
          ) : (
            <AlertCircle
              className="h-4 w-4 shrink-0 text-red-700"
              aria-hidden="true"
            />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Identitas Aplikasi & Sekolah */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <h2 className="font-display text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            Identitas Aplikasi &amp; Sekolah
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Aplikasi
              </label>
              <input
                type="text"
                required
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder="Masukkan nama aplikasi"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Sekolah
              </label>
              <input
                type="text"
                required
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                placeholder="Masukkan nama sekolah"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Pesan Panduan di Halaman Login Siswa
            </label>
            <input
              type="text"
              value={loginSubtitle}
              onChange={(e) => setLoginSubtitle(e.target.value)}
              placeholder="Masukkan pesan panduan untuk siswa..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          {/* Logo Uploader */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Logo Sekolah / Aplikasi (otomatis menjadi ikon tab browser)
            </label>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 overflow-hidden shrink-0">
                {logoDataUrl ? (
                  <img
                    src={logoDataUrl}
                    alt="Preview logo"
                    className="h-full w-full object-contain p-1"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400">Tanpa Logo</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unggah Logo (PNG/JPG/SVG)</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="sr-only"
                  />
                </label>

                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl('')}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Hapus Logo</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Warna Aksen */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            Warna Aksen Aplikasi
          </h2>

          <div className="flex flex-wrap items-center gap-3">
            {ACCENT_PRESETS.map((preset) => {
              const selected =
                accentColor.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() => setAccentColor(preset.hex)}
                  className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    selected
                      ? 'border-slate-900 bg-slate-100 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full shrink-0"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}

            <label className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
              <span>Kustom:</span>
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0"
              />
              <span className="font-mono">{accentColor}</span>
            </label>
          </div>

          {isLightAccent && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
              Warna aksen tergolong terang — teks pada tombol utama akan otomatis
              disesuaikan ke warna gelap agar tetap mudah dibaca.
            </p>
          )}
        </section>

        {/* Keamanan Pindah Tab / Aplikasi */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-slate-800" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  Blokir Siswa Saat Pindah Tab atau Aplikasi
                </h2>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                Jika aktif, layar ujian siswa akan langsung terkunci apabila siswa
                berpindah tab browser atau membuka aplikasi lain. Siswa hanya dapat
                melanjutkan setelah Admin menekan tombol{' '}
                <strong>Buka Blokir</strong> atau <strong>Reset Sesi</strong> pada menu
                Pantau Real-Time.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={blockTabSwitch}
              aria-label="Aktifkan blokir pindah tab"
              onClick={() => setBlockTabSwitch((prev) => !prev)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors self-start ${
                blockTabSwitch ? 'bg-app-accent' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  blockTabSwitch ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {blockTabSwitch && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <label
                htmlFor="tabSwitchLimit"
                className="font-semibold text-slate-800"
              >
                Batas Toleransi Pindah Tab/Aplikasi:
              </label>
              <select
                id="tabSwitchLimit"
                value={tabSwitchLimit}
                onChange={(e) => setTabSwitchLimit(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
              >
                <option value={1}>Langsung blokir (ke-1)</option>
                <option value={2}>Peringatan 1x, blokir pada pelanggaran ke-2</option>
                <option value={3}>Peringatan 2x, blokir pada pelanggaran ke-3</option>
              </select>
            </div>
          )}

          <p className="text-xs font-medium text-slate-600">
            Status saat ini:{' '}
            <span
              className={
                blockTabSwitch ? 'text-emerald-700 font-semibold' : 'text-slate-700'
              }
            >
              {blockTabSwitch
                ? `Aktif — Diblokir pada perpindahan ke-${tabSwitchLimit}`
                : 'Nonaktif — Pindah tab hanya dicatat sebagai angka peringatan'}
            </span>
          </p>
        </section>

        {/* Tampilan Hasil Ujian Siswa */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ClipboardCheck
              className="h-4 w-4 shrink-0 text-slate-800"
              aria-hidden="true"
            />
            <h2 className="font-display text-base font-bold text-slate-900">
              Tampilan Hasil Ujian untuk Siswa
            </h2>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                Tampilkan Nilai Akhir &amp; Status KKM
              </p>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                Jika dimatikan, siswa hanya melihat konfirmasi bahwa ujian telah
                dikumpulkan tanpa mengetahui skornya (nilai tetap tercatat di menu
                Rekap Nilai Admin).
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={showScoreToStudent}
              aria-label="Tampilkan nilai akhir ke siswa"
              onClick={() => setShowScoreToStudent((prev) => !prev)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors self-start ${
                showScoreToStudent ? 'bg-app-accent' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  showScoreToStudent ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-t border-slate-100 pt-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                Tampilkan Pembahasan &amp; Kunci Jawaban
              </p>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                Jika dimatikan (disarankan saat ujian berlangsung serentak/berbeda
                sesi), rincian soal, jawaban siswa, dan kunci jawaban tidak
                dikirimkan ke halaman hasil siswa.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={showReviewToStudent}
              aria-label="Tampilkan pembahasan dan kunci jawaban ke siswa"
              onClick={() => setShowReviewToStudent((prev) => !prev)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors self-start ${
                showReviewToStudent ? 'bg-app-accent' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  showReviewToStudent ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </section>

        {/* Cetak Jadwal & Penandatangan */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FileSignature className="h-4 w-4 text-slate-800" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Cetak Jadwal &amp; Penandatangan Dokumen
              </h2>
            </div>
            <a
              href="/jadwal"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-app-accent hover:underline"
            >
              <span>Buka Halaman Jadwal Publik</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Data di bawah ini otomatis ditampilkan pada bagian tanda tangan saat
            mencetak jadwal ujian, beserta QR Code yang mengarah langsung ke
            halaman jadwal publik (<span className="font-mono">/jadwal</span>).
          </p>

          <div>
            <label
              htmlFor="scheduleDocumentTitle"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Judul Default Dokumen Jadwal
            </label>
            <input
              id="scheduleDocumentTitle"
              type="text"
              value={scheduleDocumentTitle}
              onChange={(e) => setScheduleDocumentTitle(e.target.value)}
              placeholder="Contoh: JADWAL PENILAIAN AKHIR SEMESTER"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="signerCity"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Kota / Tempat Penetapan
              </label>
              <input
                id="signerCity"
                type="text"
                value={signerCity}
                onChange={(e) => setSignerCity(e.target.value)}
                placeholder="Contoh: Bandung"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="signerTitle"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Jabatan Penandatangan
              </label>
              <input
                id="signerTitle"
                type="text"
                value={signerTitle}
                onChange={(e) => setSignerTitle(e.target.value)}
                placeholder="Contoh: Kepala Sekolah / Ketua Panitia"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="signerName"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nama Lengkap &amp; Gelar Penandatangan
              </label>
              <input
                id="signerName"
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Contoh: Drs. Ahmad Fauzi, M.Pd."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="signerNip"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                NIP / NIY / Keterangan (Opsional)
              </label>
              <input
                id="signerNip"
                type="text"
                value={signerNip}
                onChange={(e) => setSignerNip(e.target.value)}
                placeholder="Contoh: NIP. 19720512 199903 1 004"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Kode Akses Admin */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-slate-800" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Ubah Kode Akses Admin
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowPasscode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              {showPasscode ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sembunyikan</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tampilkan</span>
                </>
              )}
            </button>
          </div>

          <p className="text-xs text-slate-600">
            Kosongkan kolom di bawah apabila tidak ingin mengubah kode akses admin
            saat ini. Kode akses disimpan langsung di database aplikasi (minimal 4
            karakter).
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="newAdminPasscode"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Kode Akses Baru
              </label>
              <input
                id="newAdminPasscode"
                type={showPasscode ? 'text' : 'password'}
                autoComplete="new-password"
                value={newAdminPasscode}
                onChange={(e) => setNewAdminPasscode(e.target.value)}
                placeholder="Biarkan kosong jika tetap"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="confirmAdminPasscode"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Ulangi Kode Akses Baru
              </label>
              <input
                id="confirmAdminPasscode"
                type={showPasscode ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmAdminPasscode}
                onChange={(e) => setConfirmAdminPasscode(e.target.value)}
                placeholder="Ketik ulang kode baru"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto min-h-[44px] rounded-xl bg-app-accent px-6 py-2.5 text-sm font-semibold transition-all disabled:opacity-50"
          >
            {saving ? 'Menyimpan Pengaturan...' : 'Simpan Semua Pengaturan'}
          </button>
        </div>
      </form>
    </div>
  );
}

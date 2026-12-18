import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, X, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { formatAttemptDuration } from '../lib/examUtils';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import type {
  AttemptResultDetail,
  AttemptSnapshot,
  SnapshotTrigger,
} from '../types/exam';

function getPhotoTriggerLabel(trigger: SnapshotTrigger): {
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

export default function AdminAttemptDetailPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const location = useLocation();
  const originState = location.state as
    | { from?: string; fromLabel?: string }
    | undefined;
  const backTo = originState?.from || '/admin/rekap';
  const backLabel = originState?.fromLabel || 'Rekap Nilai';

  const [detail, setDetail] = useState<AttemptResultDetail | null>(null);
  const [snapshots, setSnapshots] = useState<AttemptSnapshot[]>([]);
  const [previewPhoto, setPreviewPhoto] = useState<AttemptSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    Promise.all([
      api.getAttemptDetail(attemptId, true),
      api.getAttemptSnapshots(attemptId).catch(() => ({ snapshots: [] })),
    ])
      .then(([res, snapRes]) => {
        if (active) {
          setDetail(res);
          setSnapshots(snapRes.snapshots);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Gagal memuat rincian jawaban.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attemptId]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat rincian jawaban">
        <div className="h-5 w-40 rounded bg-slate-200" />
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="h-3.5 w-48 rounded bg-slate-100" />
              <div className="h-6 w-56 rounded bg-slate-200" />
              <div className="h-4 w-72 max-w-full rounded bg-slate-100" />
            </div>
            <div className="flex items-center gap-6">
              <div className="h-10 w-20 rounded bg-slate-200" />
              <div className="h-10 w-24 rounded bg-slate-100" />
            </div>
          </div>
        </div>
        {[1, 2].map((card) => (
          <div
            key={card}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
          >
            <div className="h-4 w-24 rounded bg-slate-200" />
            <div className="h-4 w-full rounded bg-slate-100" />
            <div className="h-4 w-5/6 rounded bg-slate-100" />
          </div>
        ))}
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="font-display text-lg font-bold text-slate-900">
          Rincian Jawaban Tidak Ditemukan
        </p>
        <p className="mt-2 text-sm text-slate-600">{error}</p>
        <Link
          to={backTo}
          className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Kembali ke {backLabel}</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Link
          to={backTo}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Kembali ke {backLabel}</span>
        </Link>
      </div>

      {/* Summary Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="text-xs text-slate-500">
              <span>{detail.exam.subject}</span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span>Kelas {detail.attempt.className}</span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">
                {detail.attempt.participantNumber}
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-xl font-bold text-slate-900">
              {detail.attempt.studentName}
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">{detail.exam.title}</p>
          </div>

          <div className="flex items-center gap-6 border-t md:border-t-0 pt-4 md:pt-0 border-slate-100">
            <div>
              <p className="text-xs text-slate-500">Nilai Akhir</p>
              <p className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                {detail.attempt.score !== null
                  ? detail.attempt.score.toFixed(1)
                  : '—'}
              </p>
            </div>
            <div className="border-l border-slate-200 pl-6">
              <p className="text-xs text-slate-500">
                Status KKM ({detail.exam.passingScore})
              </p>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                {detail.attempt.passed ? (
                  <>
                    <CheckCircle2
                      className="h-4 w-4 text-emerald-600"
                      aria-hidden="true"
                    />
                    <span className="text-emerald-700">Lulus KKM</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 text-red-600" aria-hidden="true" />
                    <span className="text-red-700">Remedial</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-4 border-t border-slate-100 pt-4 text-xs">
          <div>
            <span className="block text-slate-500">Jawaban Benar</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {detail.attempt.correctCount ?? 0} / {detail.attempt.totalQuestions}
            </span>
          </div>
          <div>
            <span className="block text-slate-500">Bobot Skor</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {detail.attempt.earnedWeight ?? 0} / {detail.attempt.totalWeight ?? 0}
            </span>
          </div>
          <div>
            <span className="block text-slate-500">Pindah Tab</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {detail.attempt.tabSwitchCount}x
            </span>
          </div>
          <div>
            <span className="block text-slate-500">Durasi Pengerjaan</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {formatAttemptDuration(
                detail.attempt.startedAt,
                detail.attempt.submittedAt,
              )}
            </span>
          </div>
          <div>
            <span className="block text-slate-500">Waktu Selesai</span>
            <span className="font-mono text-slate-800 tabular-nums">
              {detail.attempt.submittedAt
                ? new Date(detail.attempt.submittedAt).toLocaleString('id-ID')
                : 'Belum Selesai'}
            </span>
          </div>
        </div>
      </section>

      {/* Surveillance Snapshots (if recorded) */}
      {snapshots.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Dokumentasi Pengawasan Kamera ({snapshots.length})
              </h2>
            </div>
            {detail.attempt.cameraWarning && (
              <span className="text-xs font-semibold text-red-700">
                Catatan Terakhir: {detail.attempt.cameraWarning}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
            {snapshots.map((snap) => {
              const meta = getPhotoTriggerLabel(snap.trigger);
              const isAlert = meta.alert || snap.isDark;
              return (
                <div
                  key={snap.id}
                  className={`overflow-hidden rounded-xl border bg-white ${
                    isAlert ? 'border-red-300 bg-red-50/40' : 'border-slate-200'
                  }`}
                >
                  {snap.hasImage && snap.url ? (
                    <button
                      type="button"
                      onClick={() => setPreviewPhoto(snap)}
                      className="block w-full aspect-4/3 bg-slate-900 overflow-hidden"
                    >
                      <img
                        src={snap.url}
                        alt={`Foto ${meta.label}`}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="flex aspect-4/3 items-center justify-center bg-slate-100 text-slate-400">
                      <span className="text-[11px] font-medium">
                        Kamera Mati
                      </span>
                    </div>
                  )}
                  <div className="p-2 text-[11px] space-y-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-semibold truncate ${
                          isAlert ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {meta.label}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums shrink-0">
                        #{snap.questionIndex + 1}
                      </span>
                    </div>
                    <p className="font-mono text-slate-500 tabular-nums">
                      {new Date(snap.capturedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Breakdown Soal & Jawaban */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-slate-900">
          Rincian Butir Soal &amp; Jawaban Peserta
        </h2>

        {detail.breakdown.map((item) => {
          const safeHtml = item.promptHtml
            ? sanitizeQuestionHtml(item.promptHtml)
            : '';
          return (
            <div
              key={item.questionId}
              className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4">
                <div className="min-w-0 flex-1 text-sm text-slate-900">
                  <span className="font-mono text-xs text-slate-500 mr-2 tabular-nums">
                    {item.number}.
                  </span>
                  {safeHtml ? (
                    <div
                      className="rich-content overflow-x-auto mt-1"
                      dangerouslySetInnerHTML={{ __html: safeHtml }}
                    />
                  ) : (
                    <span className="font-medium">{item.prompt}</span>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 border-t sm:border-t-0 border-slate-100 pt-2 sm:pt-0">
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    Bobot {item.weight}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${
                      item.isCorrect ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {item.isCorrect ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Benar</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Salah</span>
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 border-t border-slate-100 pt-3">
                {item.options.map((opt) => {
                  const isSel = opt.key === item.selectedOption;
                  const isKey = opt.key === item.correctOption;
                  const safeOptHtml = opt.html
                    ? sanitizeQuestionHtml(opt.html)
                    : '';
                  return (
                    <div
                      key={opt.key}
                      className={`rounded-lg p-2 ${
                        isKey
                          ? 'bg-emerald-50/70 font-semibold text-emerald-800'
                          : isSel
                            ? 'bg-red-50/70 font-semibold text-red-800'
                            : ''
                      }`}
                    >
                      <div className="flex items-start gap-1.5">
                        <span className="font-mono shrink-0">{opt.key}.</span>
                        <div className="min-w-0 flex-1">
                          {safeOptHtml ? (
                            <div
                              className="rich-content overflow-x-auto"
                              dangerouslySetInnerHTML={{ __html: safeOptHtml }}
                            />
                          ) : (
                            <span>{opt.text}</span>
                          )}
                          {(isSel || isKey) && (
                            <span className="ml-1.5 font-mono text-[11px]">
                              {isSel ? '(Dipilih)' : ''}
                              {isKey ? ' [Kunci]' : ''}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>

      {previewPhoto && previewPhoto.url && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3 text-white"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold">
                  {getPhotoTriggerLabel(previewPhoto.trigger).label} · Soal #
                  {previewPhoto.questionIndex + 1}
                </p>
                <p className="font-mono text-slate-400">
                  {new Date(previewPhoto.capturedAt).toLocaleString('id-ID')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                aria-label="Tutup pratinjau foto"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewPhoto.url}
              alt="Pratinjau dokumentasi kamera"
              className="w-full rounded-xl bg-black object-contain max-h-[70vh]"
            />
          </div>
        </div>
      )}
    </div>
  );
}

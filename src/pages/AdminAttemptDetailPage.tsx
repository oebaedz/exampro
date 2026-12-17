import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import type { AttemptResultDetail } from '../types/exam';

export default function AdminAttemptDetailPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const location = useLocation();
  const originState = location.state as
    | { from?: string; fromLabel?: string }
    | undefined;
  const backTo = originState?.from || '/admin/rekap';
  const backLabel = originState?.fromLabel || 'Rekap Nilai';

  const [detail, setDetail] = useState<AttemptResultDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    api
      .getAttemptDetail(attemptId, true)
      .then((res) => {
        if (active) setDetail(res);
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

        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-100 pt-4 text-xs">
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
            <span className="block text-slate-500">Waktu Selesai</span>
            <span className="font-mono text-slate-800 tabular-nums">
              {detail.attempt.submittedAt
                ? new Date(detail.attempt.submittedAt).toLocaleString('id-ID')
                : 'Belum Selesai'}
            </span>
          </div>
        </div>
      </section>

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
    </div>
  );
}

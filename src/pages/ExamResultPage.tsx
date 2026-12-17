import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, XCircle, ArrowLeft } from 'lucide-react';
import { api } from '../lib/api';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
import type { AttemptResultDetail } from '../types/exam';

export default function ExamResultPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<AttemptResultDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    api
      .getAttemptDetail(attemptId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Gagal memuat hasil ujian.',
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

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        {loading ? (
          <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat hasil ujian">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="space-y-2">
                <div className="h-3.5 w-48 rounded bg-slate-100" />
                <div className="h-6 w-56 rounded bg-slate-200" />
                <div className="h-4 w-72 max-w-full rounded bg-slate-100" />
              </div>
              <div className="flex items-center justify-between border-y border-slate-100 py-4">
                <div className="space-y-2">
                  <div className="h-3 w-16 rounded bg-slate-100" />
                  <div className="h-10 w-24 rounded bg-slate-200" />
                </div>
                <div className="space-y-2 text-right">
                  <div className="h-3 w-24 rounded bg-slate-100 ml-auto" />
                  <div className="h-5 w-20 rounded bg-slate-200 ml-auto" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="h-10 rounded bg-slate-100" />
                <div className="h-10 rounded bg-slate-100" />
                <div className="h-10 rounded bg-slate-100" />
              </div>
            </div>

            {[1, 2].map((card) => (
              <div
                key={card}
                className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <div className="h-4 w-24 rounded bg-slate-200" />
                <div className="h-4 w-full rounded bg-slate-100" />
                <div className="h-4 w-3/4 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : error || !detail ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <p className="font-display text-lg font-bold text-slate-900">
              Data Hasil Tidak Ditemukan
            </p>
            <p className="mt-2 text-sm text-slate-600">{error}</p>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="mt-5 min-h-[44px] rounded-xl bg-app-accent px-5 py-2.5 text-sm font-semibold"
            >
              Kembali ke Daftar Ujian
            </button>
          </div>
        ) : (
          (() => {
            const showScore = detail.visibility
              ? detail.visibility.showScore
              : detail.attempt.score !== null;
            const showReview = detail.visibility
              ? detail.visibility.showReview
              : detail.breakdown.length > 0;
            const answeredCount = Object.keys(detail.attempt.answers || {}).length;

            return (
              <>
                {/* Score Summary or Submission Confirmation */}
                <section className="rounded-2xl border border-slate-200 bg-white p-6">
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

                  {showScore ? (
                    <>
                      <div className="mt-5 flex items-center justify-between gap-4 border-y border-slate-100 py-4">
                        <div>
                          <p className="text-xs text-slate-500">Nilai Akhir</p>
                          <p className="font-mono text-4xl font-bold text-slate-900 tabular-nums">
                            {detail.attempt.score !== null
                              ? detail.attempt.score.toFixed(1)
                              : '0.0'}
                          </p>
                        </div>

                        <div className="text-right">
                          <p className="text-xs text-slate-500">
                            Status KKM ({detail.exam.passingScore})
                          </p>
                          <div className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold">
                            {detail.attempt.passed ? (
                              <>
                                <CheckCircle2
                                  className="h-4 w-4 text-emerald-600"
                                  aria-hidden="true"
                                />
                                <span className="text-emerald-700">Tuntas</span>
                              </>
                            ) : (
                              <>
                                <XCircle
                                  className="h-4 w-4 text-red-600"
                                  aria-hidden="true"
                                />
                                <span className="text-red-700">Belum Tuntas</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
                        <div>
                          <span className="block text-slate-500">Benar</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {detail.attempt.correctCount ?? 0}/
                            {detail.attempt.totalQuestions}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Bobot Skor</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {detail.attempt.earnedWeight ?? 0}/
                            {detail.attempt.totalWeight ?? 0}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Selesai</span>
                          <span className="font-mono text-slate-800 tabular-nums">
                            {detail.attempt.submittedAt
                              ? new Date(detail.attempt.submittedAt).toLocaleTimeString(
                                  'id-ID',
                                  {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  },
                                )
                              : '-'}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-5 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-emerald-950">
                        <CheckCircle2
                          className="h-5 w-5 shrink-0 text-emerald-700 mt-0.5"
                          aria-hidden="true"
                        />
                        <div className="space-y-1 text-xs sm:text-sm">
                          <p className="font-semibold text-emerald-900">
                            Jawaban Ujian Berhasil Dikumpulkan
                          </p>
                          <p className="text-emerald-800 leading-relaxed">
                            Seluruh jawaban Anda telah tercatat ke sistem. Nilai akhir
                            tidak ditampilkan kepada peserta sesuai kebijakan sekolah.
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs">
                        <div>
                          <span className="block text-slate-500">Soal Terjawab</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {answeredCount}/{detail.attempt.totalQuestions}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Waktu Selesai</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {detail.attempt.submittedAt
                              ? new Date(detail.attempt.submittedAt).toLocaleTimeString(
                                  'id-ID',
                                  {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  },
                                )
                              : '-'}
                          </span>
                        </div>
                      </div>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => navigate('/', { replace: true })}
                    className="mt-6 w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Kembali ke Daftar Ujian</span>
                  </button>
                </section>

                {/* Rincian Jawaban (hanya jika diizinkan) */}
                {showReview && detail.breakdown.length > 0 ? (
                  <section className="space-y-3">
                    <h2 className="font-display text-base font-bold text-slate-900 px-1">
                      Ringkasan Jawaban
                    </h2>

                    {detail.breakdown.map((item) => {
                      const safeHtml = item.promptHtml
                        ? sanitizeQuestionHtml(item.promptHtml)
                        : '';
                      return (
                        <div
                          key={item.questionId}
                          className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3">
                            <div className="min-w-0 flex-1 text-sm text-slate-900">
                              <span className="font-mono text-xs text-slate-500 mr-1.5 tabular-nums">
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

                            <span
                              className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 self-start sm:self-auto ${
                                item.isCorrect ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {item.isCorrect ? (
                                <>
                                  <CheckCircle2
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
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

                          <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                            <span>
                              Jawaban Anda:{' '}
                              <strong className="font-mono text-slate-900">
                                {item.selectedOption ?? 'Kosong'}
                              </strong>
                            </span>
                            <span>
                              Kunci:{' '}
                              <strong className="font-mono text-emerald-700">
                                {item.correctOption}
                              </strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </section>
                ) : (
                  <section className="rounded-xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-600 text-center">
                    Pembahasan soal dan kunci jawaban tidak ditampilkan pada halaman hasil
                    peserta sesuai pengaturan ujian.
                  </section>
                )}
              </>
            );
          })()
        )}
      </div>
    </main>
  );
}

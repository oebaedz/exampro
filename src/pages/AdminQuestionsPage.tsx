import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileText,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AdminOutletContext } from '../components/AdminLayout';
import ConfirmDialog from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { sanitizeQuestionHtml } from '../lib/sanitizeHtml';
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
import type { Exam, ExamStatus, OptionKey, Question } from '../types/exam';

const SAMPLE_PACKAGE_TSV = `Judul Ujian\tMata Pelajaran\tKelas\tDurasi\tJml Soal\tNilai Maks\tKKM\tStatus
PTS Bahasa Indonesia Kelas 8\tBahasa Indonesia\t8A, 8B\t60\t40\t100\t75\tactive
PTS Matematika Kelas 8\tMatematika\t8A, 8B\t90\t35\t100\t75\tdraft`;

const SAMPLE_QUESTION_TSV = `NO SOAL\tPERTANYAAN\tA\tB\tC\tD\tKUNCI
1\tTujuan utama teks laporan hasil observasi adalah ....\tmengajak pembaca membeli produk\tmenceritakan kisah imajinatif\tmemerintahkan pembaca bertindak\tmenyampaikan hasil pengamatan secara objektif\tD
2\tSinonim kata fenomena adalah ....\tteori\tgejala\tbencana\tpercobaan\tB`;

function extractRichMediaBlocks(rawHtml: string): string {
  if (!rawHtml || typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const blocks: string[] = [];

  for (const el of Array.from(doc.body.querySelectorAll('table, img'))) {
    const tag = el.tagName.toUpperCase();
    // Skip nested tables/images inside an outer table that we already capture
    if (el.parentElement?.closest('table')) continue;
    if (tag === 'TABLE' || tag === 'IMG') {
      blocks.push(el.outerHTML);
    }
  }
  return blocks.join('\n');
}

function escapePlainTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<p>${escaped.replace(/\n/g, '<br/>')}</p>`;
}

export default function AdminQuestionsPage() {
  const { exams, refreshAll } = useOutletContext<AdminOutletContext>();
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'word' | 'tsv' | 'manual'>('word');

  // Create new exam form state
  const [showNewExamForm, setShowNewExamForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newClass, setNewClass] = useState('8A, 8B');
  const [newDuration, setNewDuration] = useState(45);
  const [newQuestionCount, setNewQuestionCount] = useState(0);
  const [newMaxScore, setNewMaxScore] = useState(100);
  const [newPassing, setNewPassing] = useState(75);
  const [newShuffle, setNewShuffle] = useState(false);
  const [creatingExam, setCreatingExam] = useState(false);

  // Batch import exam packages via TSV modal
  const [showPackageTsvModal, setShowPackageTsvModal] = useState(false);
  const [packageTsvText, setPackageTsvText] = useState('');
  const [parsedPackages, setParsedPackages] = useState<ParsedExamPackageRow[]>([]);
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
  const [savingSettings, setSavingSettings] = useState(false);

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

  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Manual add question state (Pilihan Ganda A-D)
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

  useEffect(() => {
    if (!selectedExamId && exams.length > 0) {
      setSelectedExamId(exams[0].id);
    } else if (
      selectedExamId &&
      exams.length > 0 &&
      !exams.some((e) => e.id === selectedExamId)
    ) {
      setSelectedExamId(exams[0].id);
    }
  }, [exams, selectedExamId]);

  const selectedExam: Exam | null =
    exams.find((e) => e.id === selectedExamId) || null;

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
  }, [selectedExam]);

  async function handleCreateExam(e: FormEvent) {
    e.preventDefault();
    setCreatingExam(true);
    setFeedback(null);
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
        status: 'active',
      });
      await refreshAll();
      setSelectedExamId(res.exam.id);
      setShowNewExamForm(false);
      setNewTitle('');
      setNewSubject('');
      setFeedback({
        type: 'ok',
        text: `Paket ujian "${res.exam.title}" berhasil dibuat.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membuat paket ujian.',
      });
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
    setFeedback(null);
    try {
      const res = await api.importExamPackagesTsv(parsedPackages);
      await refreshAll();
      if (res.exams.length > 0) {
        setSelectedExamId(res.exams[0].id);
      }
      setShowPackageTsvModal(false);
      setPackageTsvText('');
      setParsedPackages([]);
      setPackageTsvErrors([]);
      setFeedback({
        type: 'ok',
        text: `${res.createdCount} paket ujian berhasil diimpor dari TSV.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Gagal mengimpor paket ujian TSV.',
      });
    } finally {
      setImportingPackages(false);
    }
  }

  async function handleSaveExamSettings(e: FormEvent) {
    e.preventDefault();
    if (!selectedExam) return;
    setSavingSettings(true);
    setFeedback(null);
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
      });
      await refreshAll();
      setFeedback({
        type: 'ok',
        text: 'Perubahan paket ujian, jumlah soal, bobot skala nilai, dan durasi berhasil disimpan.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.',
      });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleExamStatusChange(exam: Exam, nextStatus: ExamStatus) {
    try {
      await api.updateExam(exam.id, { status: nextStatus });
      await refreshAll();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah status ujian.',
      });
    }
  }

  async function confirmDeleteExam() {
    if (!examDeleteTarget) return;
    setDeletingItem(true);
    try {
      await api.deleteExam(examDeleteTarget.id);
      await refreshAll();
      setFeedback({
        type: 'ok',
        text: `Paket "${examDeleteTarget.title}" telah dihapus.`,
      });
      setExamDeleteTarget(null);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus paket ujian.',
      });
    } finally {
      setDeletingItem(false);
    }
  }

  async function handleWordFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const parsed = await parseWordQuestionsFromFile(file);
      setParseResult(parsed);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca dokumen Word.',
      });
    }
    e.target.value = '';
  }

  async function handleConfirmWordImport() {
    if (!selectedExam || !parseResult || parseResult.questions.length === 0) return;
    setImporting(true);
    setFeedback(null);
    try {
      await api.importQuestions(selectedExam.id, parseResult.questions, importMode);
      await refreshAll();
      setFeedback({
        type: 'ok',
        text: `${parseResult.questions.length} soal (termasuk gambar & tabel) berhasil disimpan.`,
      });
      setParseResult(null);
      setActiveTab('manual');
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan soal impor.',
      });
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
    setFeedback(null);
    try {
      await api.importQuestions(
        selectedExam.id,
        questionTsvPreview.questions,
        questionTsvMode,
      );
      await refreshAll();
      setFeedback({
        type: 'ok',
        text: `${questionTsvPreview.questions.length} soal dari TSV berhasil diimpor.`,
      });
      setQuestionTsvText('');
      setQuestionTsvPreview(null);
      setActiveTab('manual');
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan soal TSV.',
      });
    } finally {
      setImportingQuestionTsv(false);
    }
  }

  async function handleAddManualQuestion(e: FormEvent) {
    e.preventDefault();
    if (!selectedExam) return;
    setSavingQuestion(true);
    setFeedback(null);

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
      setFeedback({ type: 'ok', text: 'Soal pilihan ganda baru ditambahkan.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menambahkan soal.',
      });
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
    setFeedback(null);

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
      setEditingQuestion(null);
      setFeedback({
        type: 'ok',
        text: `Soal #${editingQuestion.number} berhasil diperbarui.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui soal.',
      });
    } finally {
      setSavingEditedQuestion(false);
    }
  }

  async function handleQuestionWeightChange(questionId: string, weight: number) {
    if (!selectedExam) return;
    const nextQuestions = selectedExam.questions.map((q) =>
      q.id === questionId ? { ...q, weight: weight > 0 ? weight : 1 } : q,
    );
    try {
      await api.updateExam(selectedExam.id, { questions: nextQuestions });
      await refreshAll();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah bobot soal.',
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
      setFeedback({ type: 'ok', text: 'Soal berhasil dihapus dari bank soal.' });
      setQuestionDeleteTarget(null);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus soal.',
      });
    } finally {
      setDeletingItem(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Paket Soal, Impor Word / TSV &amp; Bobot
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Kelola paket ujian, tempel TSV dari Excel/Spreadsheet, atau unggah tabel
            Word 7 kolom dengan dukungan gambar dan tabel bersarang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void downloadWordTemplate()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Template Word (.docx)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowPackageTsvModal(true);
              setFeedback(null);
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Paste TSV Paket</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewExamForm((prev) => !prev)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Buat Paket Ujian</span>
          </button>
        </div>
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

      {showNewExamForm && (
        <form
          onSubmit={handleCreateExam}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-slate-900">
            Paket Ujian Baru
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Judul Ujian
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Contoh: Penilaian Akhir Semester — Bahasa Indonesia"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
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
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Target Kelas (pisahkan koma atau &quot;Semua Kelas&quot;)
              </label>
              <input
                type="text"
                required
                value={newClass}
                onChange={(e) => setNewClass(e.target.value)}
                placeholder="8A, 8B"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Durasi (Menit)
                </label>
                <input
                  type="number"
                  min={5}
                  value={newDuration}
                  onChange={(e) => setNewDuration(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jml Soal Tampil (0=Semua)
                </label>
                <input
                  type="number"
                  min={0}
                  value={newQuestionCount}
                  onChange={(e) => setNewQuestionCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Skala Nilai Maks
                </label>
                <input
                  type="number"
                  min={1}
                  value={newMaxScore}
                  onChange={(e) => setNewMaxScore(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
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
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            </div>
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

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowNewExamForm(false)}
              className="min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creatingExam}
              className="min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {creatingExam ? 'Menyimpan...' : 'Simpan Paket Ujian'}
            </button>
          </div>
        </form>
      )}

      {/* Modal Batch Import Exam Packages from TSV */}
      {showPackageTsvModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-w-3xl w-full rounded-2xl border border-slate-200 bg-white p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Impor Paket Ujian via Paste TSV
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Salin baris tabel dari Excel / Google Sheets (kolom dipisahkan Tab):{' '}
                  <span className="font-mono">
                    Judul | Mapel | Kelas | Durasi | Jml Soal | Nilai Maks | KKM |
                    Status
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPackageTsvModal(false)}
                aria-label="Tutup modal TSV paket"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
              placeholder={`Judul Ujian\tMata Pelajaran\tKelas\tDurasi\tJml Soal\tNilai Maks\tKKM\tStatus\nPTS IPA Kelas 8\tIPA Terpadu\t8A, 8B\t60\t40\t100\t75\tactive`}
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
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedPackages.map((pkg, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {pkg.title}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{pkg.subject}</td>
                        <td className="px-3 py-2 text-slate-700">{pkg.className}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.durationMinutes}m
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.questionCount || 'Semua'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pkg.passingScore}
                        </td>
                        <td className="px-3 py-2 font-mono">{pkg.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPackageTsvModal(false)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importingPackages || parsedPackages.length === 0}
                onClick={() => void handleConfirmPackageTsvImport()}
                className="min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {importingPackages
                  ? 'Mengimpor...'
                  : `Simpan ${parsedPackages.length} Paket Ujian`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Daftar Paket Ujian ({exams.length})
          </h2>

          {exams.map((exam) => {
            const active = exam.id === selectedExamId;
            return (
              <div
                key={exam.id}
                onClick={() => {
                  setSelectedExamId(exam.id);
                  setParseResult(null);
                  setQuestionTsvPreview(null);
                }}
                className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                  active
                    ? 'border-app-accent bg-slate-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{exam.subject}</span>
                  <span>Kelas {exam.className}</span>
                </div>
                <p className="mt-1 font-display text-sm font-bold text-slate-900">
                  {exam.title}
                </p>
                <div className="mt-2 text-xs text-slate-600 tabular-nums">
                  Bank {exam.questions.length} soal · Tampil{' '}
                  {exam.questionCount > 0 ? exam.questionCount : exam.questions.length}{' '}
                  soal · {exam.durationMinutes}m
                </div>

                <div
                  className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <select
                    aria-label={`Status ${exam.title}`}
                    value={exam.status}
                    onChange={(e) =>
                      void handleExamStatusChange(exam, e.target.value as ExamStatus)
                    }
                    className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                  >
                    <option value="active">Aktif (Dibuka)</option>
                    <option value="draft">Draf</option>
                    <option value="closed">Ditutup</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setExamDeleteTarget(exam)}
                    title="Hapus paket ujian"
                    aria-label={`Hapus paket ${exam.title}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-8 space-y-6">
          {!selectedExam ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
              Pilih atau buat paket ujian terlebih dahulu.
            </div>
          ) : (
            <>
              {/* Full Package CRUD Settings Panel */}
              <form
                onSubmit={handleSaveExamSettings}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Edit Paket &amp; Aturan Penilaian
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Total bank soal: {selectedExam.questions.length} butir · Nilai
                      otomatis = (Bobot Benar ÷ Total Bobot Soal Tampil) ×{' '}
                      {editMaxScore}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{savingSettings ? 'Menyimpan...' : 'Simpan Paket'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Judul Paket Ujian
                    </label>
                    <input
                      type="text"
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Mata Pelajaran
                    </label>
                    <input
                      type="text"
                      required
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Target Kelas
                    </label>
                    <input
                      type="text"
                      value={editClass}
                      onChange={(e) => setEditClass(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Jml Soal Tampil
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={selectedExam.questions.length || 999}
                      value={editQuestionCount}
                      onChange={(e) => setEditQuestionCount(Number(e.target.value))}
                      title="0 = tampilkan semua soal di bank"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Skala Nilai Maks
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={editMaxScore}
                      onChange={(e) => setEditMaxScore(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Durasi (Menit)
                    </label>
                    <input
                      type="number"
                      min={5}
                      value={editDuration}
                      onChange={(e) => setEditDuration(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Nilai KKM
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={editPassing}
                      onChange={(e) => setEditPassing(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={editShuffle}
                    onChange={(e) => setEditShuffle(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Acak soal (jika Jml Soal Tampil &lt; Bank Soal, soal dipilih acak)
                  </span>
                </label>
              </form>

              {/* Importers & Question List */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
                  <button
                    type="button"
                    onClick={() => setActiveTab('word')}
                    className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      activeTab === 'word'
                        ? 'bg-white text-slate-900'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Upload Word (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('tsv')}
                    className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      activeTab === 'tsv'
                        ? 'bg-white text-slate-900'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Paste TSV Soal
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('manual')}
                    className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      activeTab === 'manual'
                        ? 'bg-white text-slate-900'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Bank Soal &amp; Edit ({selectedExam.questions.length})
                  </button>
                </div>

                {activeTab === 'word' && (
                  <div className="space-y-6">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                          <FileText
                            className="h-4 w-4 text-app-accent"
                            aria-hidden="true"
                          />
                          <span>
                            Format Tabel 7 Kolom (Mendukung Gambar &amp; Tabel Bersarang)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void downloadWordTemplate()}
                          className="text-xs font-semibold text-app-accent hover:underline whitespace-nowrap"
                        >
                          Unduh Template .docx
                        </button>
                      </div>

                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full border-collapse text-xs bg-white">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 font-semibold">
                              <th className="border border-slate-300 px-2.5 py-1.5">
                                NO SOAL
                              </th>
                              <th className="border border-slate-300 px-2.5 py-1.5">
                                PERTANYAAN (Teks / Gambar / Tabel)
                              </th>
                              <th className="border border-slate-300 px-2.5 py-1.5">A</th>
                              <th className="border border-slate-300 px-2.5 py-1.5">B</th>
                              <th className="border border-slate-300 px-2.5 py-1.5">C</th>
                              <th className="border border-slate-300 px-2.5 py-1.5">D</th>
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
                    </div>

                    <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white p-8 text-center cursor-pointer hover:border-app-accent hover:bg-slate-50 transition-colors">
                      <Upload className="h-7 w-7 text-app-accent mb-2" aria-hidden="true" />
                      <span className="text-sm font-semibold text-slate-900">
                        Pilih Dokumen Word (.docx)
                      </span>
                      <span className="mt-1 text-xs text-slate-500">
                        Gambar dikompresi otomatis &amp; tabel bersarang di sel PERTANYAAN
                        diproses utuh
                      </span>
                      <input
                        type="file"
                        accept=".docx"
                        onChange={(e) => void handleWordFileUpload(e)}
                        className="sr-only"
                      />
                    </label>

                    {parseResult && (
                      <div className="space-y-4 border-t border-slate-200 pt-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div>
                            <h3 className="font-display text-base font-bold text-slate-900">
                              Pratinjau Hasil Baca ({parseResult.questions.length} Soal)
                            </h3>
                            <p className="text-xs text-slate-500">
                              Format terdeteksi:{' '}
                              {parseResult.formatDetected === 'table-7col'
                                ? 'Tabel Word 7 Kolom (Gambar & Tabel didukung)'
                                : 'Teks Bernomor'}
                            </p>
                          </div>

                          <div className="flex items-center gap-3">
                            <select
                              aria-label="Mode impor soal"
                              value={importMode}
                              onChange={(e) =>
                                setImportMode(e.target.value as 'append' | 'replace')
                              }
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                            >
                              <option value="append">Tambahkan ke bank soal</option>
                              <option value="replace">Ganti seluruh soal lama</option>
                            </select>

                            <button
                              type="button"
                              disabled={
                                importing || parseResult.questions.length === 0
                              }
                              onClick={() => void handleConfirmWordImport()}
                              className="min-h-[38px] rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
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

                        <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                          {parseResult.questions.map((q) => (
                            <div
                              key={q.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-sm"
                            >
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
                              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 border-t border-slate-200 pt-2.5">
                                {q.options.map((opt) => (
                                  <div
                                    key={opt.key}
                                    className={
                                      opt.key === q.correctOption
                                        ? 'font-semibold text-emerald-800'
                                        : ''
                                    }
                                  >
                                    <span className="font-mono mr-1">{opt.key}.</span>
                                    {opt.text}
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

                {activeTab === 'tsv' && (
                  <div className="space-y-5">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-slate-700 leading-relaxed">
                        <p className="font-semibold text-slate-900">
                          Tempel Data Soal dari Excel / Google Sheets (TSV)
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                          NO SOAL [Tab] PERTANYAAN [Tab] A [Tab] B [Tab] C [Tab] D [Tab]
                          KUNCI [Tab] BOBOT (opsional)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePreviewQuestionTsv(SAMPLE_QUESTION_TSV)}
                        className="text-xs font-semibold text-app-accent hover:underline whitespace-nowrap shrink-0"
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
                            Pratinjau TSV ({questionTsvPreview.questions.length} Soal)
                          </h3>
                          <div className="flex items-center gap-3">
                            <select
                              aria-label="Mode impor soal TSV"
                              value={questionTsvMode}
                              onChange={(e) =>
                                setQuestionTsvMode(
                                  e.target.value as 'append' | 'replace',
                                )
                              }
                              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                            >
                              <option value="append">Tambahkan ke bank soal</option>
                              <option value="replace">Ganti seluruh soal lama</option>
                            </select>
                            <button
                              type="button"
                              disabled={
                                importingQuestionTsv ||
                                questionTsvPreview.questions.length === 0
                              }
                              onClick={() => void handleConfirmQuestionTsvImport()}
                              className="min-h-[38px] rounded-lg bg-app-accent px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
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

                        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                          {questionTsvPreview.questions.map((q) => (
                            <div
                              key={q.id}
                              className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs"
                            >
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
                              <div className="mt-2 grid grid-cols-2 gap-1 text-slate-600">
                                {q.options.map((o) => (
                                  <div key={o.key}>
                                    <span className="font-mono mr-1">{o.key}.</span>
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

                {activeTab === 'manual' && (
                  <div className="space-y-6">
                    <div className="space-y-3">
                      {selectedExam.questions.length === 0 ? (
                        <p className="py-6 text-center text-sm text-slate-500">
                          Belum ada soal. Unggah dari Word, tempel TSV, atau tambah manual
                          di bawah.
                        </p>
                      ) : (
                        selectedExam.questions.map((q, idx) => {
                          const safeHtml = q.promptHtml
                            ? sanitizeQuestionHtml(q.promptHtml)
                            : '';
                          return (
                            <div
                              key={q.id}
                              className="rounded-lg border border-slate-200 bg-white p-4"
                            >
                              <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0 flex-1 text-sm text-slate-900">
                                  <span className="font-mono text-xs text-slate-500 mr-2 tabular-nums">
                                    {idx + 1}.
                                  </span>
                                  {safeHtml ? (
                                    <div
                                      className="rich-content overflow-x-auto mt-1"
                                      dangerouslySetInnerHTML={{ __html: safeHtml }}
                                    />
                                  ) : (
                                    <span className="font-medium">{q.prompt}</span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <label className="flex items-center gap-1 text-xs text-slate-600 mr-1">
                                    <span>Bobot</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={100}
                                      value={q.weight}
                                      onChange={(e) =>
                                        void handleQuestionWeightChange(
                                          q.id,
                                          Number(e.target.value),
                                        )
                                      }
                                      className="w-14 min-h-[34px] rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs text-right"
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => openEditQuestion(q)}
                                    aria-label={`Edit soal ${idx + 1}`}
                                    title="Edit soal"
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setQuestionDeleteTarget(q)}
                                    aria-label={`Hapus soal ${idx + 1}`}
                                    title="Hapus soal"
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>

                              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 border-t border-slate-100 pt-2.5">
                                {q.options.map((o) => (
                                  <div
                                    key={o.key}
                                    className={
                                      o.key === q.correctOption
                                        ? 'font-semibold text-emerald-700'
                                        : ''
                                    }
                                  >
                                    <span className="font-mono mr-1">{o.key}.</span>
                                    {o.text}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Manual Add Form */}
                    <form
                      onSubmit={handleAddManualQuestion}
                      className="border-t border-slate-200 pt-6 space-y-4"
                    >
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Tambah Soal Pilihan Ganda (A–D)
                      </h3>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Pertanyaan
                        </label>
                        <textarea
                          rows={2}
                          required
                          value={qPrompt}
                          onChange={(e) => setQPrompt(e.target.value)}
                          placeholder="Ketik pertanyaan soal..."
                          className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          value={optA}
                          onChange={(e) => setOptA(e.target.value)}
                          placeholder="Pilihan A"
                          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={optB}
                          onChange={(e) => setOptB(e.target.value)}
                          placeholder="Pilihan B"
                          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={optC}
                          onChange={(e) => setOptC(e.target.value)}
                          placeholder="Pilihan C"
                          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                        <input
                          type="text"
                          required
                          value={optD}
                          onChange={(e) => setOptD(e.target.value)}
                          placeholder="Pilihan D"
                          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                        <select
                          aria-label="Kunci jawaban"
                          value={qCorrect}
                          onChange={(e) => setQCorrect(e.target.value as OptionKey)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
                        >
                          <option value="A">Kunci Jawaban: A</option>
                          <option value="B">Kunci Jawaban: B</option>
                          <option value="C">Kunci Jawaban: C</option>
                          <option value="D">Kunci Jawaban: D</option>
                        </select>
                        <div className="flex items-center gap-2">
                          <label className="text-xs font-medium text-slate-700 whitespace-nowrap">
                            Bobot Soal:
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={qWeight}
                            onChange={(e) => setQWeight(Number(e.target.value))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingQuestion}
                          className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {savingQuestion ? 'Menyimpan...' : 'Tambah Soal'}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal Edit Existing Question */}
      {editingQuestion && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveEditedQuestion}
            className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="font-display text-lg font-bold text-slate-900">
                Edit Soal #{editingQuestion.number}
              </h2>
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                aria-label="Tutup modal edit soal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
                    Pertahankan gambar / tabel lampiran saat menyimpan perubahan teks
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
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEditedQuestion}
                className="min-h-[40px] rounded-lg bg-app-accent px-5 py-2 text-xs font-semibold disabled:opacity-50"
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
    </div>
  );
}

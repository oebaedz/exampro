import express from 'express';
import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppSettings,
  Exam,
  OptionKey,
  PublicScheduleItem,
  Question,
  StudentAttempt,
  StudentParticipant,
} from '../../src/types/exam.js';
import {
  SmartExamRepository,
  type ExamRepository,
} from './repository.js';
import { RealtimeNotifier, type LocalWsBroadcaster } from './realtime.js';

function timingSafeVerify(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function normalizeScheduleIso(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const d = new Date(val.trim());
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatServerScheduleLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function createServiceSupabaseClient(): SupabaseClient | null {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    supabaseUrl &&
    supabaseKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseKey.includes('your-supabase')
  ) {
    return createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return null;
}

export function examMatchesClass(
  examClassName: string,
  studentClassName: string,
): boolean {
  const normExam = examClassName.trim().toLowerCase();
  const normStudent = studentClassName.trim().toLowerCase();
  if (!normExam || normExam === 'semua' || normExam === 'semua kelas') {
    return true;
  }
  const targets = normExam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return targets.some(
    (t) => t === normStudent || (normStudent.startsWith(t) && t.length <= 2),
  );
}

export function stripCorrectAnswers(
  exam: Exam,
  questionOrder?: string[],
): Exam {
  let qs = exam.questions;
  if (questionOrder && questionOrder.length > 0) {
    const map = new Map(exam.questions.map((q) => [q.id, q]));
    qs = questionOrder
      .map((id) => map.get(id))
      .filter((q): q is Question => Boolean(q));
  }
  return {
    ...exam,
    questions: qs.map(({ correctOption: _omitted, ...rest }) => rest),
  };
}

export function gradeAttempt(
  attempt: StudentAttempt,
  exam: Exam,
  timedOut = false,
): StudentAttempt {
  const servedIds =
    attempt.questionOrder.length > 0
      ? attempt.questionOrder
      : exam.questions.map((q) => q.id);
  const questionMap = new Map(exam.questions.map((q) => [q.id, q]));

  let earnedWeight = 0;
  let totalWeight = 0;
  let correctCount = 0;
  let totalQuestions = 0;

  for (const qId of servedIds) {
    const q = questionMap.get(qId);
    if (!q) continue;
    totalQuestions += 1;
    const weight = q.weight > 0 ? q.weight : 1;
    totalWeight += weight;
    const selected = attempt.answers[q.id];
    if (selected && q.correctOption && selected === q.correctOption) {
      earnedWeight += weight;
      correctCount += 1;
    }
  }

  const maxScore = exam.maxScore > 0 ? exam.maxScore : 100;
  const score =
    totalWeight > 0
      ? Math.round((earnedWeight / totalWeight) * maxScore * 10) / 10
      : 0;
  const nowIso = new Date().toISOString();

  attempt.status = timedOut ? 'timed_out' : 'submitted';
  attempt.submittedAt = attempt.submittedAt ?? nowIso;
  attempt.lastActiveAt = nowIso;
  attempt.earnedWeight = Math.round(earnedWeight * 100) / 100;
  attempt.totalWeight = Math.round(totalWeight * 100) / 100;
  attempt.score = score;
  attempt.correctCount = correctCount;
  attempt.totalQuestions = totalQuestions;
  attempt.passed = score >= exam.passingScore;
  attempt.isBlocked = false;
  attempt.isConnected = false;

  return attempt;
}

export async function isAdminRequest(
  req: express.Request,
  repo: ExamRepository,
): Promise<boolean> {
  const code = req.header('x-admin-code')?.trim();
  if (!code) return false;
  const expected = await repo.getAdminPasscode();
  return timingSafeVerify(code, expected);
}

export interface ApiContext {
  app: express.Express;
  repo: ExamRepository;
  notifier: RealtimeNotifier;
  supabase: SupabaseClient | null;
}

export function createApiApp(options?: {
  localWs?: LocalWsBroadcaster;
}): ApiContext {
  const supabase = createServiceSupabaseClient();
  const repo: ExamRepository = new SmartExamRepository(supabase);
  const notifier = new RealtimeNotifier(supabase, options?.localWs);

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      const [schemaReady, stats] = await Promise.all([
        repo.isSchemaReady(),
        repo.getStats(),
      ]);
      res.json({
        ok: true,
        mode: repo.mode,
        supabaseConnected: Boolean(supabase) && schemaReady,
        supabaseCredentialsConfigured: Boolean(supabase),
        supabaseSchemaReady: schemaReady,
        ...stats,
      });
    } catch (err) {
      console.error('Health check error:', err);
      res.status(500).json({ ok: false, error: 'Gagal memeriksa status database.' });
    }
  });

  app.get('/api/settings', async (_req, res) => {
    try {
      const settings = await repo.getSettings();
      res.json({ settings });
    } catch (err) {
      console.error('Get settings error:', err);
      res.status(500).json({ error: 'Gagal memuat pengaturan aplikasi.' });
    }
  });

  app.get('/api/public/schedule', async (_req, res) => {
    try {
      const allExams = await repo.listExams();
      const publicExams: PublicScheduleItem[] = allExams
        .filter((exam) => exam.status === 'active')
        .map((exam) => ({
          id: exam.id,
          title: exam.title,
          subject: exam.subject,
          className: exam.className,
          durationMinutes: exam.durationMinutes,
          questionCount:
            exam.questionCount > 0 ? exam.questionCount : exam.questions.length,
          scheduledStart: exam.scheduledStart ?? null,
          scheduledEnd: exam.scheduledEnd ?? null,
        }))
        .sort((a, b) => {
          const aStart = a.scheduledStart
            ? Date.parse(a.scheduledStart)
            : Number.POSITIVE_INFINITY;
          const bStart = b.scheduledStart
            ? Date.parse(b.scheduledStart)
            : Number.POSITIVE_INFINITY;
          if (aStart !== bStart) return aStart - bStart;
          return a.title.localeCompare(b.title, 'id');
        });
      res.json({ exams: publicExams });
    } catch (err) {
      console.error('Public schedule error:', err);
      res.status(500).json({ error: 'Gagal memuat jadwal ujian publik.' });
    }
  });

  app.put('/api/settings', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const current = await repo.getSettings();
      const body = req.body as Partial<AppSettings> & {
        newAdminPasscode?: string;
      };
      const nextLimit =
        body.tabSwitchLimit !== undefined
          ? Math.max(1, Math.min(10, Number(body.tabSwitchLimit) || 1))
          : current.tabSwitchLimit || 1;
      const nextSettings: AppSettings = {
        appName: body.appName?.trim() || current.appName,
        schoolName: body.schoolName?.trim() || current.schoolName,
        logoDataUrl:
          body.logoDataUrl !== undefined ? body.logoDataUrl : current.logoDataUrl,
        accentColor: body.accentColor?.trim() || current.accentColor,
        blockTabSwitch:
          body.blockTabSwitch !== undefined
            ? Boolean(body.blockTabSwitch)
            : current.blockTabSwitch,
        tabSwitchLimit: nextLimit,
        showScoreToStudent:
          body.showScoreToStudent !== undefined
            ? Boolean(body.showScoreToStudent)
            : current.showScoreToStudent,
        showReviewToStudent:
          body.showReviewToStudent !== undefined
            ? Boolean(body.showReviewToStudent)
            : current.showReviewToStudent,
        loginSubtitle: body.loginSubtitle?.trim() ?? current.loginSubtitle,
        scheduleDocumentTitle:
          body.scheduleDocumentTitle !== undefined
            ? body.scheduleDocumentTitle.trim() || 'JADWAL PELAKSANAAN UJIAN'
            : current.scheduleDocumentTitle,
        signerCity:
          body.signerCity !== undefined
            ? body.signerCity.trim()
            : current.signerCity,
        signerTitle:
          body.signerTitle !== undefined
            ? body.signerTitle.trim()
            : current.signerTitle,
        signerName:
          body.signerName !== undefined
            ? body.signerName.trim()
            : current.signerName,
        signerNip:
          body.signerNip !== undefined
            ? body.signerNip.trim()
            : current.signerNip,
      };

      const rawPasscode =
        typeof body.newAdminPasscode === 'string'
          ? body.newAdminPasscode.trim()
          : '';
      if (rawPasscode && rawPasscode.length < 4) {
        res.status(400).json({
          error: 'Kode akses admin minimal terdiri dari 4 karakter.',
        });
        return;
      }

      const saved = await repo.updateSettings(nextSettings);
      let adminPasscodeUpdated = false;
      if (rawPasscode) {
        await repo.updateAdminPasscode(rawPasscode);
        adminPasscodeUpdated = true;
      }
      await notifier.notifySettingsUpdated(saved);
      res.json({ settings: saved, adminPasscodeUpdated });
    } catch (err) {
      console.error('Update settings error:', err);
      const msg =
        err instanceof Error && err.message.includes('admin_passcode')
          ? err.message
          : 'Gagal menyimpan pengaturan.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/verify', async (req, res) => {
    try {
      const { passcode } = req.body as { passcode?: string };
      const input = typeof passcode === 'string' ? passcode.trim() : '';
      const expected = await repo.getAdminPasscode();
      if (input && timingSafeVerify(input, expected)) {
        res.json({ verified: true });
        return;
      }
      res
        .status(401)
        .json({ verified: false, error: 'Kode akses admin tidak sesuai.' });
    } catch (err) {
      console.error('Verify admin error:', err);
      res
        .status(500)
        .json({ verified: false, error: 'Gagal memverifikasi kode akses admin.' });
    }
  });

  // Student Login with Nomor Peserta & Password ONLY
  app.post('/api/student/login', async (req, res) => {
    try {
      const { participantNumber, password } = req.body as {
        participantNumber?: string;
        password?: string;
      };
      if (!participantNumber?.trim() || !password?.trim()) {
        res
          .status(400)
          .json({ error: 'Nomor peserta dan password wajib diisi.' });
        return;
      }

      const participant = await repo.findParticipantByNumber(participantNumber);
      if (!participant || participant.password !== password.trim()) {
        res.status(401).json({
          error:
            'Nomor peserta atau password tidak cocok. Periksa kembali kartu ujian Anda.',
        });
        return;
      }

      const [allExams, allAttempts] = await Promise.all([
        repo.listExams(),
        repo.listAttempts(),
      ]);

      const availableExams = allExams
        .filter(
          (e) =>
            e.status === 'active' &&
            examMatchesClass(e.className, participant.className),
        )
        .map((e) => {
          const effectiveCount =
            e.questionCount > 0 && e.questionCount < e.questions.length
              ? e.questionCount
              : e.questions.length;
          const existingAttempt = allAttempts.find(
            (a) =>
              a.examId === e.id &&
              a.participantNumber.toLowerCase() ===
                participant.participantNumber.toLowerCase(),
          );
          return {
            ...e,
            questions: [],
            effectiveQuestionCount: effectiveCount,
            existingAttemptStatus: existingAttempt?.status ?? null,
            existingAttemptId: existingAttempt?.id ?? null,
            existingAttemptBlocked: Boolean(existingAttempt?.isBlocked),
          };
        });

      res.json({
        participant: {
          id: participant.id,
          participantNumber: participant.participantNumber,
          fullName: participant.fullName,
          className: participant.className,
        },
        exams: availableExams,
      });
    } catch (err) {
      console.error('Student login error:', err);
      res.status(500).json({ error: 'Gagal memverifikasi login peserta.' });
    }
  });

  // Participant & Class Management (Admin)
  app.get('/api/participants', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const participants = await repo.listParticipants();
      res.json({ participants });
    } catch (err) {
      console.error('List participants error:', err);
      res.status(500).json({ error: 'Gagal memuat daftar peserta.' });
    }
  });

  app.post('/api/participants', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const { participantNumber, password, fullName, className } =
        req.body as Partial<StudentParticipant>;

      if (
        !participantNumber?.trim() ||
        !password?.trim() ||
        !fullName?.trim() ||
        !className?.trim()
      ) {
        res.status(400).json({
          error: 'Nomor peserta, password, nama lengkap, dan kelas wajib diisi.',
        });
        return;
      }

      const existing = await repo.findParticipantByNumber(participantNumber);
      if (existing) {
        res.status(409).json({ error: 'Nomor peserta sudah terdaftar.' });
        return;
      }

      const created: StudentParticipant = {
        id: `stu-${crypto.randomUUID().slice(0, 8)}`,
        participantNumber: participantNumber.trim(),
        password: password.trim(),
        fullName: fullName.trim(),
        className: className.trim(),
        createdAt: new Date().toISOString(),
      };

      const saved = await repo.createParticipant(created);
      const participants = await repo.listParticipants();
      await notifier.notifyParticipantsChanged(participants);
      res.status(201).json({ participant: saved });
    } catch (err) {
      console.error('Create participant error:', err);
      res.status(500).json({ error: 'Gagal menyimpan peserta baru.' });
    }
  });

  app.post('/api/participants/import', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const { participants } = req.body as {
        participants: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>;
      };
      if (!Array.isArray(participants) || participants.length === 0) {
        res.status(400).json({ error: 'Daftar peserta kosong.' });
        return;
      }

      const result = await repo.importParticipants(participants);
      await notifier.notifyParticipantsChanged(result.participants);
      res.json(result);
    } catch (err) {
      console.error('Import participants error:', err);
      res.status(500).json({ error: 'Gagal mengimpor daftar peserta.' });
    }
  });

  app.put('/api/participants/:id', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const existing = await repo.findParticipantById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Peserta tidak ditemukan.' });
        return;
      }
      const body = req.body as Partial<StudentParticipant>;
      const updated: StudentParticipant = {
        ...existing,
        participantNumber:
          body.participantNumber?.trim() ?? existing.participantNumber,
        password: body.password?.trim() ?? existing.password,
        fullName: body.fullName?.trim() ?? existing.fullName,
        className: body.className?.trim() ?? existing.className,
      };
      const saved = await repo.updateParticipant(updated);
      const participants = await repo.listParticipants();
      await notifier.notifyParticipantsChanged(participants);
      res.json({ participant: saved });
    } catch (err) {
      console.error('Update participant error:', err);
      res.status(500).json({ error: 'Gagal memperbarui data peserta.' });
    }
  });

  app.delete('/api/participants/:id', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      await repo.deleteParticipant(req.params.id);
      const participants = await repo.listParticipants();
      await notifier.notifyParticipantsChanged(participants);
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete participant error:', err);
      res.status(500).json({ error: 'Gagal menghapus peserta.' });
    }
  });

  // Exams API
  app.get('/api/exams', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const exams = await repo.listExams();
      res.json({ exams });
    } catch (err) {
      console.error('List exams error:', err);
      res.status(500).json({ error: 'Gagal memuat paket ujian.' });
    }
  });

  app.get('/api/exams/:id', async (req, res) => {
    try {
      const exam = await repo.getExamById(req.params.id);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }
      if (await isAdminRequest(req, repo)) {
        res.json({ exam });
        return;
      }
      res.json({ exam: stripCorrectAnswers(exam) });
    } catch (err) {
      console.error('Get exam error:', err);
      res.status(500).json({ error: 'Gagal memuat paket ujian.' });
    }
  });

  app.post('/api/exams', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const body = req.body as Partial<Exam>;
      if (!body.title || !body.subject || !body.className) {
        res
          .status(400)
          .json({ error: 'Judul, mata pelajaran, dan kelas wajib diisi.' });
        return;
      }

      const scheduledStart = normalizeScheduleIso(body.scheduledStart);
      const scheduledEnd = normalizeScheduleIso(body.scheduledEnd);
      if (
        scheduledStart &&
        scheduledEnd &&
        Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
      ) {
        res.status(400).json({
          error: 'Waktu selesai jadwal harus lebih akhir dari waktu mulai.',
        });
        return;
      }

      const newExam: Exam = {
        id: `exam-${crypto.randomUUID().slice(0, 8)}`,
        title: body.title.trim(),
        subject: body.subject.trim(),
        className: body.className.trim(),
        durationMinutes: Number(body.durationMinutes) || 60,
        questionCount: Math.max(0, Number(body.questionCount) || 0),
        maxScore: Math.max(1, Number(body.maxScore) || 100),
        passingScore: Number(body.passingScore) || 75,
        status: body.status || 'active',
        shuffleQuestions: Boolean(body.shuffleQuestions),
        scheduledStart,
        scheduledEnd,
        createdAt: new Date().toISOString(),
        questions: Array.isArray(body.questions) ? body.questions : [],
      };

      const saved = await repo.createExam(newExam);
      const exams = await repo.listExams();
      await notifier.notifyExamsChanged(exams);
      res.status(201).json({ exam: saved });
    } catch (err) {
      console.error('Create exam error:', err);
      const msg =
        err instanceof Error && err.message.includes('scheduled_')
          ? err.message
          : 'Gagal membuat paket ujian.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/exams/import-tsv', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const { packages } = req.body as { packages: Array<Partial<Exam>> };
      if (!Array.isArray(packages) || packages.length === 0) {
        res.status(400).json({ error: 'Daftar paket ujian kosong.' });
        return;
      }

      const createdList: Exam[] = [];
      for (const body of packages) {
        if (
          !body.title?.trim() ||
          !body.subject?.trim() ||
          !body.className?.trim()
        ) {
          continue;
        }
        const scheduledStart = normalizeScheduleIso(body.scheduledStart);
        const scheduledEnd = normalizeScheduleIso(body.scheduledEnd);
        createdList.push({
          id: `exam-${crypto.randomUUID().slice(0, 8)}`,
          title: body.title.trim(),
          subject: body.subject.trim(),
          className: body.className.trim(),
          durationMinutes: Number(body.durationMinutes) || 45,
          questionCount: Math.max(0, Number(body.questionCount) || 0),
          maxScore: Math.max(1, Number(body.maxScore) || 100),
          passingScore:
            Number(body.passingScore) >= 0 ? Number(body.passingScore) : 75,
          status: body.status || 'active',
          shuffleQuestions: Boolean(body.shuffleQuestions),
          scheduledStart,
          scheduledEnd,
          createdAt: new Date().toISOString(),
          questions: [],
        });
      }

      if (createdList.length > 0) {
        await repo.createExamsBatch(createdList);
      }
      const exams = await repo.listExams();
      await notifier.notifyExamsChanged(exams);
      res
        .status(201)
        .json({ createdCount: createdList.length, exams: createdList });
    } catch (err) {
      console.error('Import exams TSV error:', err);
      const msg =
        err instanceof Error && err.message.includes('scheduled_')
          ? err.message
          : 'Gagal mengimpor paket ujian.';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/exams/:id', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const existing = await repo.getExamById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }
      const body = req.body as Partial<Exam>;

      const nextScheduledStart =
        body.scheduledStart !== undefined
          ? normalizeScheduleIso(body.scheduledStart)
          : (existing.scheduledStart ?? null);
      const nextScheduledEnd =
        body.scheduledEnd !== undefined
          ? normalizeScheduleIso(body.scheduledEnd)
          : (existing.scheduledEnd ?? null);

      if (
        nextScheduledStart &&
        nextScheduledEnd &&
        Date.parse(nextScheduledEnd) <= Date.parse(nextScheduledStart)
      ) {
        res.status(400).json({
          error: 'Waktu selesai jadwal harus lebih akhir dari waktu mulai.',
        });
        return;
      }

      const updated: Exam = {
        ...existing,
        title: body.title?.trim() ?? existing.title,
        subject: body.subject?.trim() ?? existing.subject,
        className: body.className?.trim() ?? existing.className,
        durationMinutes:
          body.durationMinutes !== undefined
            ? Number(body.durationMinutes)
            : existing.durationMinutes,
        questionCount:
          body.questionCount !== undefined
            ? Math.max(0, Number(body.questionCount))
            : existing.questionCount,
        maxScore:
          body.maxScore !== undefined
            ? Math.max(1, Number(body.maxScore))
            : existing.maxScore,
        passingScore:
          body.passingScore !== undefined
            ? Number(body.passingScore)
            : existing.passingScore,
        status: body.status ?? existing.status,
        shuffleQuestions:
          body.shuffleQuestions !== undefined
            ? Boolean(body.shuffleQuestions)
            : existing.shuffleQuestions,
        scheduledStart: nextScheduledStart,
        scheduledEnd: nextScheduledEnd,
        questions: Array.isArray(body.questions)
          ? body.questions.map((q, i) => ({
              ...q,
              id: q.id || `q-${crypto.randomUUID().slice(0, 8)}`,
              number: i + 1,
              weight: Number(q.weight) > 0 ? Number(q.weight) : 1,
            }))
          : existing.questions,
      };

      const saved = await repo.updateExam(updated);
      const exams = await repo.listExams();
      await notifier.notifyExamsChanged(exams);
      res.json({ exam: saved });
    } catch (err) {
      console.error('Update exam error:', err);
      const msg =
        err instanceof Error && err.message.includes('scheduled_')
          ? err.message
          : 'Gagal memperbarui paket ujian.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/exams/:id', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      await repo.deleteExam(req.params.id);
      const exams = await repo.listExams();
      await notifier.notifyExamsChanged(exams);
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete exam error:', err);
      res.status(500).json({ error: 'Gagal menghapus paket ujian.' });
    }
  });

  app.post('/api/exams/:id/questions/import', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const exam = await repo.getExamById(req.params.id);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }
      const { questions, mode } = req.body as {
        questions: Question[];
        mode?: 'append' | 'replace';
      };
      if (!Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Daftar soal kosong.' });
        return;
      }

      const normalized = questions.map((q, idx) => ({
        id: q.id || `q-${crypto.randomUUID().slice(0, 8)}`,
        number: idx + 1,
        prompt: q.prompt.trim(),
        promptHtml: q.promptHtml,
        options: q.options.slice(0, 4),
        correctOption: (['A', 'B', 'C', 'D'].includes(q.correctOption || '')
          ? q.correctOption
          : 'A') as OptionKey,
        weight: Number(q.weight) > 0 ? Number(q.weight) : 1,
      }));

      if (mode === 'replace') {
        exam.questions = normalized;
      } else {
        const startNum = exam.questions.length;
        exam.questions = [
          ...exam.questions,
          ...normalized.map((q, i) => ({ ...q, number: startNum + i + 1 })),
        ];
      }

      const saved = await repo.updateExam(exam);
      const exams = await repo.listExams();
      await notifier.notifyExamsChanged(exams);
      res.json({ exam: saved });
    } catch (err) {
      console.error('Import questions error:', err);
      res.status(500).json({ error: 'Gagal mengimpor soal ke paket ujian.' });
    }
  });

  // Start Attempt via verified Participant Number + Password
  app.post('/api/attempts/start', async (req, res) => {
    try {
      const { examId, participantNumber, password } = req.body as {
        examId?: string;
        participantNumber?: string;
        password?: string;
      };

      if (!examId || !participantNumber?.trim() || !password?.trim()) {
        res.status(400).json({
          error: 'Nomor peserta, password, dan paket ujian wajib dipilih.',
        });
        return;
      }

      const participant = await repo.findParticipantByNumber(participantNumber);
      if (!participant || participant.password !== password.trim()) {
        res
          .status(401)
          .json({ error: 'Nomor peserta atau password tidak sesuai.' });
        return;
      }

      const exam = await repo.getExamById(examId);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }
      if (exam.status !== 'active') {
        res
          .status(403)
          .json({ error: 'Ujian saat ini belum dibuka atau sudah ditutup.' });
        return;
      }
      if (exam.questions.length === 0) {
        res.status(400).json({ error: 'Paket ujian ini belum memiliki soal.' });
        return;
      }

      const existing = await repo.findAttemptByExamAndParticipant(
        exam.id,
        participant.participantNumber,
      );

      const nowMs = Date.now();
      const startMs = exam.scheduledStart ? Date.parse(exam.scheduledStart) : NaN;
      const endMs = exam.scheduledEnd ? Date.parse(exam.scheduledEnd) : NaN;

      if (existing) {
        if (existing.status !== 'in_progress') {
          res.json({
            attempt: existing,
            exam: stripCorrectAnswers(exam, existing.questionOrder),
            alreadySubmitted: true,
          });
          return;
        }
        if (!Number.isNaN(endMs) && nowMs > endMs) {
          gradeAttempt(existing, exam, true);
          const savedExpired = await repo.saveAttempt(existing);
          await notifier.notifyAttemptUpdated(savedExpired, 'attempt:submitted');
          res.json({
            attempt: savedExpired,
            exam: stripCorrectAnswers(exam, savedExpired.questionOrder),
            alreadySubmitted: true,
          });
          return;
        }
        existing.lastActiveAt = new Date().toISOString();
        existing.isConnected = true;
        const saved = await repo.saveAttempt(existing);
        await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
        res.json({
          attempt: saved,
          exam: stripCorrectAnswers(exam, saved.questionOrder),
          resumed: true,
        });
        return;
      }

      if (!Number.isNaN(startMs) && nowMs < startMs) {
        res.status(403).json({
          error: `Ujian belum dimulai. Jadwal mulai: ${formatServerScheduleLabel(exam.scheduledStart!)}.`,
        });
        return;
      }
      if (!Number.isNaN(endMs) && nowMs > endMs) {
        res.status(403).json({
          error: `Jadwal ujian ini sudah berakhir (${formatServerScheduleLabel(exam.scheduledEnd!)}).`,
        });
        return;
      }

      const pool = [...exam.questions];
      const needCount =
        exam.questionCount > 0 && exam.questionCount < pool.length
          ? exam.questionCount
          : pool.length;

      if (exam.shuffleQuestions || needCount < pool.length) {
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
      }
      const selectedQuestions = pool.slice(0, needCount);
      const questionOrder = selectedQuestions.map((q) => q.id);

      const nowIso = new Date().toISOString();
      const attempt: StudentAttempt = {
        id: `att-${crypto.randomUUID().slice(0, 8)}`,
        examId: exam.id,
        examTitle: exam.title,
        participantId: participant.id,
        participantNumber: participant.participantNumber,
        studentName: participant.fullName,
        className: participant.className,
        questionOrder,
        answers: {},
        doubtfulIds: [],
        currentQuestionIndex: 0,
        status: 'in_progress',
        tabSwitchCount: 0,
        isBlocked: false,
        blockedAt: null,
        startedAt: nowIso,
        lastActiveAt: nowIso,
        submittedAt: null,
        earnedWeight: null,
        totalWeight: null,
        score: null,
        correctCount: null,
        totalQuestions: questionOrder.length,
        passed: null,
        isConnected: true,
      };

      const saved = await repo.saveAttempt(attempt);
      await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
      res.status(201).json({
        attempt: saved,
        exam: stripCorrectAnswers(exam, questionOrder),
      });
    } catch (err) {
      console.error('Start attempt error:', err);
      res.status(500).json({ error: 'Gagal memulai sesi ujian.' });
    }
  });

  app.put('/api/attempts/:attemptId/progress', async (req, res) => {
    try {
      const attempt = await repo.getAttemptById(req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
        return;
      }
      if (attempt.status !== 'in_progress') {
        res.status(409).json({ error: 'Ujian sudah dikumpulkan.', attempt });
        return;
      }
      if (attempt.isBlocked) {
        res
          .status(423)
          .json({ error: 'Sesi ujian terblokir sementara.', attempt });
        return;
      }

      const { answers, doubtfulIds, currentQuestionIndex } = req.body as {
        answers?: Record<string, OptionKey>;
        doubtfulIds?: string[];
        currentQuestionIndex?: number;
      };
      if (answers && typeof answers === 'object') {
        attempt.answers = { ...answers };
      }
      if (Array.isArray(doubtfulIds)) {
        attempt.doubtfulIds = [...doubtfulIds];
      }
      if (typeof currentQuestionIndex === 'number') {
        attempt.currentQuestionIndex = currentQuestionIndex;
      }

      const exam = await repo.getExamById(attempt.examId);
      const endMs = exam?.scheduledEnd ? Date.parse(exam.scheduledEnd) : NaN;
      if (exam && !Number.isNaN(endMs) && Date.now() > endMs + 2 * 60 * 1000) {
        gradeAttempt(attempt, exam, true);
        const savedExpired = await repo.saveAttempt(attempt);
        await notifier.notifyAttemptUpdated(savedExpired, 'attempt:submitted');
        res.status(409).json({
          error:
            'Batas jadwal ujian telah berakhir. Jawaban Anda telah dikumpulkan otomatis.',
          attempt: savedExpired,
        });
        return;
      }

      attempt.isConnected = true;
      attempt.lastActiveAt = new Date().toISOString();

      const saved = await repo.saveAttempt(attempt);
      await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
      res.json({ attempt: saved });
    } catch (err) {
      console.error('Save progress error:', err);
      res.status(500).json({ error: 'Gagal menyimpan progres jawaban.' });
    }
  });

  app.post('/api/attempts/:attemptId/tab-switch', async (req, res) => {
    try {
      const [attempt, settings] = await Promise.all([
        repo.getAttemptById(req.params.attemptId),
        repo.getSettings(),
      ]);
      if (!attempt) {
        res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
        return;
      }
      if (attempt.status === 'in_progress') {
        attempt.tabSwitchCount += 1;
        attempt.lastActiveAt = new Date().toISOString();
        const threshold = Math.max(1, settings.tabSwitchLimit || 1);
        if (settings.blockTabSwitch && attempt.tabSwitchCount >= threshold) {
          attempt.isBlocked = true;
          attempt.blockedAt = attempt.lastActiveAt;
        }
        const saved = await repo.saveAttempt(attempt);
        await notifier.notifyAttemptUpdated(saved, 'attempt:updated');
        if (saved.isBlocked) {
          await notifier.notifyAttemptBlocked(saved);
        }
        res.json({ attempt: saved });
        return;
      }
      res.json({ attempt });
    } catch (err) {
      console.error('Tab switch report error:', err);
      res.status(500).json({ error: 'Gagal mencatat status pindah tab.' });
    }
  });

  app.post('/api/attempts/:attemptId/unblock', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const attempt = await repo.getAttemptById(req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Sesi siswa tidak ditemukan.' });
        return;
      }
      attempt.isBlocked = false;
      attempt.blockedAt = null;
      attempt.lastActiveAt = new Date().toISOString();
      const saved = await repo.saveAttempt(attempt);
      await Promise.all([
        notifier.notifyAttemptUpdated(saved, 'attempt:updated'),
        notifier.notifyAttemptUnblocked(saved),
      ]);
      res.json({ attempt: saved });
    } catch (err) {
      console.error('Unblock attempt error:', err);
      res.status(500).json({ error: 'Gagal membuka blokir sesi siswa.' });
    }
  });

  app.post('/api/attempts/:attemptId/force-submit', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const attempt = await repo.getAttemptById(req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Sesi siswa tidak ditemukan.' });
        return;
      }
      const exam = await repo.getExamById(attempt.examId);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }
      if (attempt.status === 'in_progress') {
        gradeAttempt(attempt, exam, false);
        const saved = await repo.saveAttempt(attempt);
        await notifier.notifyAttemptForceSubmitted(saved);
        res.json({ attempt: saved });
        return;
      }
      res.json({ attempt });
    } catch (err) {
      console.error('Force submit attempt error:', err);
      res.status(500).json({ error: 'Gagal mengumpulkan paksa ujian siswa.' });
    }
  });

  app.post('/api/attempts/:attemptId/submit', async (req, res) => {
    try {
      const attempt = await repo.getAttemptById(req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
        return;
      }
      const exam = await repo.getExamById(attempt.examId);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }

      if (attempt.status === 'in_progress') {
        const { answers, doubtfulIds, timedOut } = req.body as {
          answers?: Record<string, OptionKey>;
          doubtfulIds?: string[];
          timedOut?: boolean;
        };
        if (answers && typeof answers === 'object') {
          attempt.answers = { ...answers };
        }
        if (Array.isArray(doubtfulIds)) {
          attempt.doubtfulIds = [...doubtfulIds];
        }
        gradeAttempt(attempt, exam, Boolean(timedOut));
        const saved = await repo.saveAttempt(attempt);
        await notifier.notifyAttemptUpdated(saved, 'attempt:submitted');
        res.json({ attempt: saved });
        return;
      }

      res.json({ attempt });
    } catch (err) {
      console.error('Submit attempt error:', err);
      res.status(500).json({ error: 'Gagal mengumpulkan ujian.' });
    }
  });

  app.get('/api/attempts', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const { examId, status } = req.query as {
        examId?: string;
        status?: string;
      };
      const attempts = await repo.listAttempts({ examId, status });
      res.json({ attempts });
    } catch (err) {
      console.error('List attempts error:', err);
      res.status(500).json({ error: 'Gagal memuat rekap sesi ujian.' });
    }
  });

  app.get('/api/attempts/:attemptId', async (req, res) => {
    try {
      const attempt = await repo.getAttemptById(req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Data hasil ujian tidak ditemukan.' });
        return;
      }
      const exam = await repo.getExamById(attempt.examId);
      if (!exam) {
        res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
        return;
      }

      const orderedIds =
        attempt.questionOrder.length > 0
          ? attempt.questionOrder
          : exam.questions.map((q) => q.id);

      const isAdmin = await isAdminRequest(req, repo);
      const examSummary = {
        id: exam.id,
        title: exam.title,
        subject: exam.subject,
        className: exam.className,
        passingScore: exam.passingScore,
        maxScore: exam.maxScore,
        durationMinutes: exam.durationMinutes,
      };

      if (!isAdmin && attempt.status === 'in_progress') {
        res.json({
          attempt,
          exam: examSummary,
          visibility: { showScore: false, showReview: false },
          breakdown: [],
        });
        return;
      }

      let showScore = true;
      let showReview = true;
      if (!isAdmin) {
        const settings = await repo.getSettings();
        showScore = settings.showScoreToStudent;
        showReview = settings.showReviewToStudent;
      }

      const sanitizedAttempt: StudentAttempt = showScore
        ? attempt
        : {
            ...attempt,
            score: null,
            earnedWeight: null,
            totalWeight: null,
            correctCount: null,
            passed: null,
          };

      const qMap = new Map(exam.questions.map((q) => [q.id, q]));
      const breakdown = showReview
        ? orderedIds
            .map((id, index) => {
              const q = qMap.get(id);
              if (!q) return null;
              const selectedOption = attempt.answers[q.id] ?? null;
              const correctOption = q.correctOption ?? 'A';
              return {
                questionId: q.id,
                number: index + 1,
                prompt: q.prompt,
                promptHtml: q.promptHtml,
                options: q.options,
                selectedOption,
                correctOption,
                isCorrect: selectedOption === correctOption,
                weight: q.weight,
              };
            })
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
        : [];

      res.json({
        attempt: sanitizedAttempt,
        exam: examSummary,
        visibility: { showScore, showReview },
        breakdown,
      });
    } catch (err) {
      console.error('Get attempt detail error:', err);
      res.status(500).json({ error: 'Gagal memuat rincian jawaban siswa.' });
    }
  });

  app.delete('/api/attempts/:attemptId', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const targetId = req.params.attemptId;
      await repo.deleteAttempt(targetId);
      await notifier.notifyAttemptDeleted(targetId);
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete attempt error:', err);
      res.status(500).json({ error: 'Gagal mereset sesi ujian.' });
    }
  });

  app.post('/api/attempts/regrade', async (req, res) => {
    if (!(await isAdminRequest(req, repo))) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    try {
      const { examId } = req.body as { examId?: string };
      const [allAttempts, allExams] = await Promise.all([
        repo.listAttempts(),
        repo.listExams(),
      ]);
      const examMap = new Map(allExams.map((e) => [e.id, e]));
      const updatedList: StudentAttempt[] = [];

      for (const attempt of allAttempts) {
        if (attempt.status === 'in_progress') continue;
        if (examId && examId !== 'all' && attempt.examId !== examId) continue;
        const exam = examMap.get(attempt.examId);
        if (!exam) continue;
        gradeAttempt(attempt, exam, attempt.status === 'timed_out');
        updatedList.push(attempt);
      }

      if (updatedList.length > 0) {
        await repo.saveAttemptsBatch(updatedList);
        for (const attempt of updatedList) {
          await notifier.notifyAttemptUpdated(attempt, 'attempt:updated');
        }
      }

      const freshAttempts = await repo.listAttempts();
      res.json({ updatedCount: updatedList.length, attempts: freshAttempts });
    } catch (err) {
      console.error('Regrade attempts error:', err);
      res.status(500).json({ error: 'Gagal menghitung ulang nilai.' });
    }
  });

  return { app, repo, notifier, supabase };
}

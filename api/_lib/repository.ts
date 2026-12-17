import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AppSettings,
  Exam,
  ExamStatus,
  OptionKey,
  Question,
  QuestionOption,
  StudentAttempt,
  StudentParticipant,
} from '../../src/types/exam.js';
import {
  createSeedData,
  DEFAULT_ADMIN_PASSCODE,
  DEFAULT_SETTINGS,
  type StoreState,
} from './seed.js';

export interface ExamRepository {
  readonly mode: 'supabase' | 'local';
  isSchemaReady(): Promise<boolean>;
  getStats(): Promise<{
    participantCount: number;
    examCount: number;
    attemptCount: number;
  }>;

  getSettings(): Promise<AppSettings>;
  updateSettings(next: AppSettings): Promise<AppSettings>;
  getAdminPasscode(): Promise<string>;
  updateAdminPasscode(passcode: string): Promise<void>;

  listParticipants(): Promise<StudentParticipant[]>;
  findParticipantById(id: string): Promise<StudentParticipant | null>;
  findParticipantByNumber(
    participantNumber: string,
  ): Promise<StudentParticipant | null>;
  createParticipant(
    participant: StudentParticipant,
  ): Promise<StudentParticipant>;
  importParticipants(
    items: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>,
  ): Promise<{
    added: number;
    updated: number;
    participants: StudentParticipant[];
  }>;
  updateParticipant(
    participant: StudentParticipant,
  ): Promise<StudentParticipant>;
  deleteParticipant(id: string): Promise<void>;

  listExams(): Promise<Exam[]>;
  getExamById(examId: string): Promise<Exam | null>;
  createExam(exam: Exam): Promise<Exam>;
  createExamsBatch(exams: Exam[]): Promise<Exam[]>;
  updateExam(exam: Exam): Promise<Exam>;
  deleteExam(examId: string): Promise<void>;

  listAttempts(filters?: {
    examId?: string;
    status?: string;
  }): Promise<StudentAttempt[]>;
  getAttemptById(attemptId: string): Promise<StudentAttempt | null>;
  findAttemptByExamAndParticipant(
    examId: string,
    participantNumber: string,
  ): Promise<StudentAttempt | null>;
  saveAttempt(attempt: StudentAttempt): Promise<StudentAttempt>;
  saveAttemptsBatch(attempts: StudentAttempt[]): Promise<void>;
  deleteAttempt(attemptId: string): Promise<void>;
}

function escapeIlikePattern(val: string): string {
  return val.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function getDefaultDataDir(): string {
  if (process.env.VERCEL) {
    return '/tmp/scolaujian-data';
  }
  return path.resolve(process.cwd(), 'data');
}

/* ============================================================================
 * 1. Local JSON File Repository (Offline / LAN / Preview without Supabase)
 * ========================================================================== */

export class LocalFileRepository implements ExamRepository {
  readonly mode = 'local' as const;
  private dbFile: string;
  private dataDir: string;
  private state: StoreState;

  constructor(dataDir = getDefaultDataDir()) {
    this.dataDir = dataDir;
    this.dbFile = path.join(dataDir, 'exam-store-v2.json');
    this.state = this.loadStore();
  }

  private loadStore(): StoreState {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      if (fs.existsSync(this.dbFile)) {
        const raw = fs.readFileSync(this.dbFile, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StoreState>;
        if (
          Array.isArray(parsed.participants) &&
          Array.isArray(parsed.exams) &&
          Array.isArray(parsed.attempts)
        ) {
          return {
            settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
            adminPasscode:
              typeof parsed.adminPasscode === 'string' &&
              parsed.adminPasscode.trim()
                ? parsed.adminPasscode.trim()
                : DEFAULT_ADMIN_PASSCODE,
            participants: parsed.participants,
            exams: parsed.exams.map((ex) => ({
              ...ex,
              scheduledStart: ex.scheduledStart ?? null,
              scheduledEnd: ex.scheduledEnd ?? null,
            })),
            attempts: parsed.attempts.map((a) => ({
              ...a,
              isBlocked: Boolean(a.isBlocked),
              blockedAt: a.blockedAt ?? null,
              isConnected: false,
            })),
          };
        }
      }
    } catch (err) {
      console.error('Failed to read local exam store, initializing seed:', err);
    }
    const seed = createSeedData();
    this.saveStore(seed);
    return seed;
  }

  private saveStore(state: StoreState) {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      const tmpFile = `${this.dbFile}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
      fs.renameSync(tmpFile, this.dbFile);
    } catch (err) {
      console.error('Failed to save local exam store:', err);
    }
  }

  async isSchemaReady() {
    return true;
  }

  async getStats() {
    return {
      participantCount: this.state.participants.length,
      examCount: this.state.exams.length,
      attemptCount: this.state.attempts.length,
    };
  }

  async getSettings() {
    return this.state.settings;
  }

  async updateSettings(next: AppSettings) {
    this.state.settings = { ...next };
    this.saveStore(this.state);
    return this.state.settings;
  }

  async getAdminPasscode() {
    return this.state.adminPasscode?.trim() || DEFAULT_ADMIN_PASSCODE;
  }

  async updateAdminPasscode(passcode: string) {
    this.state.adminPasscode = passcode.trim();
    this.saveStore(this.state);
  }

  async listParticipants() {
    return this.state.participants;
  }

  async findParticipantById(id: string) {
    return this.state.participants.find((p) => p.id === id) ?? null;
  }

  async findParticipantByNumber(participantNumber: string) {
    const target = participantNumber.trim().toLowerCase();
    return (
      this.state.participants.find(
        (p) => p.participantNumber.toLowerCase() === target,
      ) ?? null
    );
  }

  async createParticipant(participant: StudentParticipant) {
    this.state.participants.unshift(participant);
    this.saveStore(this.state);
    return participant;
  }

  async importParticipants(
    items: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>,
  ) {
    let added = 0;
    let updated = 0;

    for (const item of items) {
      const num = item.participantNumber?.trim();
      const pwd = item.password?.trim();
      const name = item.fullName?.trim();
      const cls = item.className?.trim();
      if (!num || !pwd || !name || !cls) continue;

      const existing = this.state.participants.find(
        (p) => p.participantNumber.toLowerCase() === num.toLowerCase(),
      );
      if (existing) {
        existing.password = pwd;
        existing.fullName = name;
        existing.className = cls;
        updated += 1;
      } else {
        this.state.participants.push({
          id: `stu-${crypto.randomUUID().slice(0, 8)}`,
          participantNumber: num,
          password: pwd,
          fullName: name,
          className: cls,
          createdAt: new Date().toISOString(),
        });
        added += 1;
      }
    }

    this.saveStore(this.state);
    return { added, updated, participants: this.state.participants };
  }

  async updateParticipant(participant: StudentParticipant) {
    const idx = this.state.participants.findIndex(
      (p) => p.id === participant.id,
    );
    if (idx >= 0) {
      this.state.participants[idx] = participant;
      this.saveStore(this.state);
    }
    return participant;
  }

  async deleteParticipant(id: string) {
    this.state.participants = this.state.participants.filter(
      (p) => p.id !== id,
    );
    this.saveStore(this.state);
  }

  async listExams() {
    return this.state.exams;
  }

  async getExamById(examId: string) {
    return this.state.exams.find((e) => e.id === examId) ?? null;
  }

  async createExam(exam: Exam) {
    this.state.exams.unshift(exam);
    this.saveStore(this.state);
    return exam;
  }

  async createExamsBatch(exams: Exam[]) {
    for (const exam of exams) {
      this.state.exams.unshift(exam);
    }
    this.saveStore(this.state);
    return exams;
  }

  async updateExam(exam: Exam) {
    const idx = this.state.exams.findIndex((e) => e.id === exam.id);
    if (idx >= 0) {
      this.state.exams[idx] = exam;
      this.saveStore(this.state);
    }
    return exam;
  }

  async deleteExam(examId: string) {
    this.state.exams = this.state.exams.filter((e) => e.id !== examId);
    this.state.attempts = this.state.attempts.filter(
      (a) => a.examId !== examId,
    );
    this.saveStore(this.state);
  }

  async listAttempts(filters?: { examId?: string; status?: string }) {
    let filtered = this.state.attempts;
    if (filters?.examId && filters.examId !== 'all') {
      filtered = filtered.filter((a) => a.examId === filters.examId);
    }
    if (filters?.status && filters.status !== 'all') {
      filtered = filtered.filter((a) => a.status === filters.status);
    }
    return filtered;
  }

  async getAttemptById(attemptId: string) {
    return this.state.attempts.find((a) => a.id === attemptId) ?? null;
  }

  async findAttemptByExamAndParticipant(
    examId: string,
    participantNumber: string,
  ) {
    const target = participantNumber.trim().toLowerCase();
    return (
      this.state.attempts.find(
        (a) =>
          a.examId === examId &&
          a.participantNumber.toLowerCase() === target,
      ) ?? null
    );
  }

  async saveAttempt(attempt: StudentAttempt) {
    const idx = this.state.attempts.findIndex((a) => a.id === attempt.id);
    if (idx >= 0) {
      this.state.attempts[idx] = attempt;
    } else {
      this.state.attempts.unshift(attempt);
    }
    this.saveStore(this.state);
    return attempt;
  }

  async saveAttemptsBatch(attempts: StudentAttempt[]) {
    for (const attempt of attempts) {
      const idx = this.state.attempts.findIndex((a) => a.id === attempt.id);
      if (idx >= 0) {
        this.state.attempts[idx] = attempt;
      } else {
        this.state.attempts.unshift(attempt);
      }
    }
    this.saveStore(this.state);
  }

  async deleteAttempt(attemptId: string) {
    this.state.attempts = this.state.attempts.filter(
      (a) => a.id !== attemptId,
    );
    this.saveStore(this.state);
  }
}

/* ============================================================================
 * 2. Supabase PostgreSQL Repository (exa_setting, exa_participants, etc.)
 * ========================================================================== */

interface ExaSettingRow {
  id: string;
  app_name: string;
  school_name: string;
  logo_data_url: string;
  accent_color: string;
  block_tab_switch: boolean;
  tab_switch_limit?: number | null;
  show_score_to_student?: boolean | null;
  show_review_to_student?: boolean | null;
  login_subtitle: string;
  schedule_document_title?: string | null;
  signer_city?: string | null;
  signer_title?: string | null;
  signer_name?: string | null;
  signer_nip?: string | null;
}

function isMissingExtendedSettingColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = (err as { message?: string }).message || '';
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('schedule_document_title') ||
    msg.includes('signer_city') ||
    msg.includes('signer_title') ||
    msg.includes('signer_name') ||
    msg.includes('signer_nip') ||
    msg.includes('show_score_to_student') ||
    msg.includes('show_review_to_student')
  );
}

function parseExtendedMetaFallback(raw?: string | null): {
  signerTitle: string;
  signerName: string;
  signerNip: string;
  showScoreToStudent: boolean;
  showReviewToStudent: boolean;
} {
  if (!raw) {
    return {
      signerTitle: DEFAULT_SETTINGS.signerTitle,
      signerName: DEFAULT_SETTINGS.signerName,
      signerNip: DEFAULT_SETTINGS.signerNip,
      showScoreToStudent: DEFAULT_SETTINGS.showScoreToStudent,
      showReviewToStudent: DEFAULT_SETTINGS.showReviewToStudent,
    };
  }
  try {
    const parsed = JSON.parse(raw) as {
      signerTitle?: string;
      signerName?: string;
      signerNip?: string;
      showScoreToStudent?: boolean;
      showReviewToStudent?: boolean;
    };
    return {
      signerTitle: parsed.signerTitle ?? DEFAULT_SETTINGS.signerTitle,
      signerName: parsed.signerName ?? '',
      signerNip: parsed.signerNip ?? '',
      showScoreToStudent:
        typeof parsed.showScoreToStudent === 'boolean'
          ? parsed.showScoreToStudent
          : DEFAULT_SETTINGS.showScoreToStudent,
      showReviewToStudent:
        typeof parsed.showReviewToStudent === 'boolean'
          ? parsed.showReviewToStudent
          : DEFAULT_SETTINGS.showReviewToStudent,
    };
  } catch {
    return {
      signerTitle: DEFAULT_SETTINGS.signerTitle,
      signerName: '',
      signerNip: '',
      showScoreToStudent: DEFAULT_SETTINGS.showScoreToStudent,
      showReviewToStudent: DEFAULT_SETTINGS.showReviewToStudent,
    };
  }
}

interface ExaParticipantRow {
  id: string;
  participant_number: string;
  password: string;
  full_name: string;
  class_name: string;
  created_at: string;
}

interface ExaExamRow {
  id: string;
  title: string;
  subject: string;
  class_name: string;
  duration_minutes: number;
  question_count: number;
  max_score: number;
  passing_score: number;
  status: ExamStatus;
  shuffle_questions: boolean;
  scheduled_start?: string | null;
  scheduled_end?: string | null;
  created_at: string;
}

interface ExaQuestionRow {
  id: string;
  exam_id: string;
  number: number;
  prompt: string;
  prompt_html: string | null;
  options: QuestionOption[];
  correct_option: OptionKey;
  weight: number | string;
}

interface ExaAttemptRow {
  id: string;
  exam_id: string;
  exam_title: string;
  participant_id: string | null;
  participant_number: string;
  student_name: string;
  class_name: string;
  question_order: string[];
  answers: Record<string, OptionKey>;
  doubtful_ids: string[];
  current_question_index: number;
  status: 'in_progress' | 'submitted' | 'timed_out';
  tab_switch_count: number;
  is_blocked: boolean;
  blocked_at: string | null;
  started_at: string;
  last_active_at: string;
  submitted_at: string | null;
  earned_weight: number | string | null;
  total_weight: number | string | null;
  score: number | string | null;
  correct_count: number | null;
  total_questions: number;
  passed: boolean | null;
  is_connected: boolean;
}

function mapSettingRow(row: ExaSettingRow): AppSettings {
  return {
    appName: row.app_name || DEFAULT_SETTINGS.appName,
    schoolName: row.school_name || DEFAULT_SETTINGS.schoolName,
    logoDataUrl: row.logo_data_url ?? '',
    accentColor: row.accent_color || DEFAULT_SETTINGS.accentColor,
    blockTabSwitch: Boolean(row.block_tab_switch),
    tabSwitchLimit: Math.max(1, Number(row.tab_switch_limit) || 1),
    showScoreToStudent:
      row.show_score_to_student !== null &&
      row.show_score_to_student !== undefined
        ? Boolean(row.show_score_to_student)
        : DEFAULT_SETTINGS.showScoreToStudent,
    showReviewToStudent:
      row.show_review_to_student !== null &&
      row.show_review_to_student !== undefined
        ? Boolean(row.show_review_to_student)
        : DEFAULT_SETTINGS.showReviewToStudent,
    loginSubtitle: row.login_subtitle ?? DEFAULT_SETTINGS.loginSubtitle,
    scheduleDocumentTitle:
      row.schedule_document_title ?? DEFAULT_SETTINGS.scheduleDocumentTitle,
    signerCity: row.signer_city ?? DEFAULT_SETTINGS.signerCity,
    signerTitle: row.signer_title ?? DEFAULT_SETTINGS.signerTitle,
    signerName: row.signer_name ?? DEFAULT_SETTINGS.signerName,
    signerNip: row.signer_nip ?? DEFAULT_SETTINGS.signerNip,
  };
}

function mapParticipantRow(row: ExaParticipantRow): StudentParticipant {
  return {
    id: row.id,
    participantNumber: row.participant_number,
    password: row.password,
    fullName: row.full_name,
    className: row.class_name,
    createdAt: row.created_at,
  };
}

function mapQuestionRow(row: ExaQuestionRow): Question {
  return {
    id: row.id,
    number: Number(row.number),
    prompt: row.prompt,
    promptHtml: row.prompt_html ?? undefined,
    options: Array.isArray(row.options) ? row.options : [],
    correctOption: row.correct_option,
    weight: Number(row.weight) > 0 ? Number(row.weight) : 1,
  };
}

function mapExamRow(row: ExaExamRow, questions: Question[]): Exam {
  return {
    id: row.id,
    title: row.title,
    subject: row.subject,
    className: row.class_name,
    durationMinutes: Number(row.duration_minutes) || 60,
    questionCount: Number(row.question_count) || 0,
    maxScore: Number(row.max_score) || 100,
    passingScore: Number(row.passing_score) ?? 75,
    status: row.status,
    shuffleQuestions: Boolean(row.shuffle_questions),
    scheduledStart: row.scheduled_start ?? null,
    scheduledEnd: row.scheduled_end ?? null,
    createdAt: row.created_at,
    questions,
  };
}

function mapAttemptRow(row: ExaAttemptRow): StudentAttempt {
  return {
    id: row.id,
    examId: row.exam_id,
    examTitle: row.exam_title,
    participantId: row.participant_id ?? '',
    participantNumber: row.participant_number,
    studentName: row.student_name,
    className: row.class_name,
    questionOrder: Array.isArray(row.question_order) ? row.question_order : [],
    answers: row.answers && typeof row.answers === 'object' ? row.answers : {},
    doubtfulIds: Array.isArray(row.doubtful_ids) ? row.doubtful_ids : [],
    currentQuestionIndex: Number(row.current_question_index) || 0,
    status: row.status,
    tabSwitchCount: Number(row.tab_switch_count) || 0,
    isBlocked: Boolean(row.is_blocked),
    blockedAt: row.blocked_at ?? null,
    startedAt: row.started_at,
    lastActiveAt: row.last_active_at,
    submittedAt: row.submitted_at ?? null,
    earnedWeight:
      row.earned_weight === null || row.earned_weight === undefined
        ? null
        : Number(row.earned_weight),
    totalWeight:
      row.total_weight === null || row.total_weight === undefined
        ? null
        : Number(row.total_weight),
    score:
      row.score === null || row.score === undefined ? null : Number(row.score),
    correctCount:
      row.correct_count === null || row.correct_count === undefined
        ? null
        : Number(row.correct_count),
    totalQuestions: Number(row.total_questions) || 0,
    passed: row.passed === null || row.passed === undefined ? null : Boolean(row.passed),
    isConnected: Boolean(row.is_connected),
  };
}

function attemptToRow(attempt: StudentAttempt): ExaAttemptRow {
  return {
    id: attempt.id,
    exam_id: attempt.examId,
    exam_title: attempt.examTitle,
    participant_id: attempt.participantId || null,
    participant_number: attempt.participantNumber,
    student_name: attempt.studentName,
    class_name: attempt.className,
    question_order: attempt.questionOrder,
    answers: attempt.answers,
    doubtful_ids: attempt.doubtfulIds,
    current_question_index: attempt.currentQuestionIndex,
    status: attempt.status,
    tab_switch_count: attempt.tabSwitchCount,
    is_blocked: attempt.isBlocked,
    blocked_at: attempt.blockedAt,
    started_at: attempt.startedAt,
    last_active_at: attempt.lastActiveAt,
    submitted_at: attempt.submittedAt,
    earned_weight: attempt.earnedWeight,
    total_weight: attempt.totalWeight,
    score: attempt.score,
    correct_count: attempt.correctCount,
    total_questions: attempt.totalQuestions,
    passed: attempt.passed,
    is_connected: attempt.isConnected,
  };
}

export class SupabaseRepository implements ExamRepository {
  readonly mode = 'supabase' as const;
  private supabase: SupabaseClient;
  private initPromise: Promise<void> | null = null;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.bootstrapIfEmpty().catch((err) => {
        this.initPromise = null;
        console.error('Supabase bootstrap check error:', err);
      });
    }
    await this.initPromise;
  }

  private async bootstrapIfEmpty(): Promise<void> {
    const { data: settingRow, error: settingErr } = await this.supabase
      .from('exa_setting')
      .select('id')
      .eq('id', 'default')
      .maybeSingle();

    if (settingErr) {
      throw settingErr;
    }
    if (settingRow) return;

    const [{ count: partCount }, { count: examCount }] = await Promise.all([
      this.supabase
        .from('exa_participants')
        .select('id', { count: 'exact', head: true }),
      this.supabase
        .from('exa_exams')
        .select('id', { count: 'exact', head: true }),
    ]);

    const seed = createSeedData();

    const { error: upsertErr } = await this.supabase.from('exa_setting').upsert({
      id: 'default',
      app_name: seed.settings.appName,
      school_name: seed.settings.schoolName,
      logo_data_url: seed.settings.logoDataUrl,
      accent_color: seed.settings.accentColor,
      block_tab_switch: seed.settings.blockTabSwitch,
      tab_switch_limit: seed.settings.tabSwitchLimit,
      login_subtitle: seed.settings.loginSubtitle,
      admin_passcode: seed.adminPasscode || DEFAULT_ADMIN_PASSCODE,
      updated_at: new Date().toISOString(),
    });
    if (upsertErr) {
      await this.supabase.from('exa_setting').upsert({
        id: 'default',
        app_name: seed.settings.appName,
        school_name: seed.settings.schoolName,
        logo_data_url: seed.settings.logoDataUrl,
        accent_color: seed.settings.accentColor,
        block_tab_switch: seed.settings.blockTabSwitch,
        tab_switch_limit: seed.settings.tabSwitchLimit,
        login_subtitle: seed.settings.loginSubtitle,
        updated_at: new Date().toISOString(),
      });
    }

    if ((partCount ?? 0) === 0 && (examCount ?? 0) === 0) {
      await this.supabase.from('exa_participants').upsert(
        seed.participants.map((p) => ({
          id: p.id,
          participant_number: p.participantNumber,
          password: p.password,
          full_name: p.fullName,
          class_name: p.className,
          created_at: p.createdAt,
        })),
      );

      for (const exam of seed.exams) {
        await this.insertExamAndQuestions(exam);
      }

      if (seed.attempts.length > 0) {
        await this.supabase
          .from('exa_attempts')
          .upsert(seed.attempts.map(attemptToRow));
      }
    }
  }

  private async insertExamAndQuestions(exam: Exam): Promise<void> {
    const basePayload = {
      id: exam.id,
      title: exam.title,
      subject: exam.subject,
      class_name: exam.className,
      duration_minutes: exam.durationMinutes,
      question_count: exam.questionCount,
      max_score: exam.maxScore,
      passing_score: exam.passingScore,
      status: exam.status,
      shuffle_questions: exam.shuffleQuestions,
      created_at: exam.createdAt,
    };

    const { error: examErr } = await this.supabase.from('exa_exams').upsert({
      ...basePayload,
      scheduled_start: exam.scheduledStart ?? null,
      scheduled_end: exam.scheduledEnd ?? null,
    });
    if (examErr) {
      const code = (examErr as { code?: string }).code || '';
      const isMissingScheduleCol =
        code === '42703' ||
        code === 'PGRST204' ||
        examErr.message?.includes('scheduled_start') ||
        examErr.message?.includes('scheduled_end');
      if (isMissingScheduleCol) {
        if (exam.scheduledStart || exam.scheduledEnd) {
          throw new Error(
            'Kolom jadwal ujian (scheduled_start / scheduled_end) belum tersedia di tabel exa_exams. Jalankan ulang supabase/schema.sql di SQL Editor Supabase.',
          );
        }
        const { error: fallbackErr } = await this.supabase
          .from('exa_exams')
          .upsert(basePayload);
        if (fallbackErr) throw fallbackErr;
      } else {
        throw examErr;
      }
    }

    const { error: delErr } = await this.supabase
      .from('exa_questions')
      .delete()
      .eq('exam_id', exam.id);
    if (delErr) throw delErr;

    if (exam.questions.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < exam.questions.length; i += chunkSize) {
        const chunk = exam.questions.slice(i, i + chunkSize);
        const { error: qErr } = await this.supabase.from('exa_questions').insert(
          chunk.map((q) => ({
            id: q.id,
            exam_id: exam.id,
            number: q.number,
            prompt: q.prompt,
            prompt_html: q.promptHtml ?? null,
            options: q.options,
            correct_option: q.correctOption ?? 'A',
            weight: q.weight ?? 1,
          })),
        );
        if (qErr) throw qErr;
      }
    }
  }

  async isSchemaReady(): Promise<boolean> {
    const { error } = await this.supabase
      .from('exa_setting')
      .select('id')
      .limit(1);
    return !error;
  }

  async getStats() {
    await this.ensureInitialized();
    const [partRes, examRes, attRes] = await Promise.all([
      this.supabase
        .from('exa_participants')
        .select('id', { count: 'exact', head: true }),
      this.supabase
        .from('exa_exams')
        .select('id', { count: 'exact', head: true }),
      this.supabase
        .from('exa_attempts')
        .select('id', { count: 'exact', head: true }),
    ]);

    return {
      participantCount: partRes.count ?? 0,
      examCount: examRes.count ?? 0,
      attemptCount: attRes.count ?? 0,
    };
  }

  async getSettings(): Promise<AppSettings> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_setting')
      .select(
        'id, app_name, school_name, logo_data_url, accent_color, block_tab_switch, tab_switch_limit, show_score_to_student, show_review_to_student, login_subtitle, schedule_document_title, signer_city, signer_title, signer_name, signer_nip',
      )
      .eq('id', 'default')
      .maybeSingle();

    if (error && isMissingExtendedSettingColumnError(error)) {
      const [{ data: baseRow, error: baseErr }, { data: printRow }] =
        await Promise.all([
          this.supabase
            .from('exa_setting')
            .select(
              'id, app_name, school_name, logo_data_url, accent_color, block_tab_switch, tab_switch_limit, login_subtitle',
            )
            .eq('id', 'default')
            .maybeSingle(),
          this.supabase
            .from('exa_setting')
            .select('id, app_name, school_name, login_subtitle')
            .eq('id', 'schedule_print')
            .maybeSingle(),
        ]);

      if (baseErr) throw baseErr;
      if (!baseRow) return { ...DEFAULT_SETTINGS };
      const base = mapSettingRow(baseRow as ExaSettingRow);
      if (printRow) {
        const meta = parseExtendedMetaFallback(
          (printRow as { login_subtitle?: string | null }).login_subtitle,
        );
        return {
          ...base,
          scheduleDocumentTitle:
            (printRow as { app_name?: string | null }).app_name ||
            DEFAULT_SETTINGS.scheduleDocumentTitle,
          signerCity:
            (printRow as { school_name?: string | null }).school_name ?? '',
          signerTitle: meta.signerTitle,
          signerName: meta.signerName,
          signerNip: meta.signerNip,
          showScoreToStudent: meta.showScoreToStudent,
          showReviewToStudent: meta.showReviewToStudent,
        };
      }
      return base;
    }

    if (error) throw error;
    if (!data) return { ...DEFAULT_SETTINGS };
    return mapSettingRow(data as ExaSettingRow);
  }

  async updateSettings(next: AppSettings): Promise<AppSettings> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_setting')
      .upsert({
        id: 'default',
        app_name: next.appName,
        school_name: next.schoolName,
        logo_data_url: next.logoDataUrl,
        accent_color: next.accentColor,
        block_tab_switch: next.blockTabSwitch,
        tab_switch_limit: next.tabSwitchLimit,
        show_score_to_student: next.showScoreToStudent,
        show_review_to_student: next.showReviewToStudent,
        login_subtitle: next.loginSubtitle,
        schedule_document_title: next.scheduleDocumentTitle,
        signer_city: next.signerCity,
        signer_title: next.signerTitle,
        signer_name: next.signerName,
        signer_nip: next.signerNip,
        updated_at: new Date().toISOString(),
      })
      .select(
        'id, app_name, school_name, logo_data_url, accent_color, block_tab_switch, tab_switch_limit, show_score_to_student, show_review_to_student, login_subtitle, schedule_document_title, signer_city, signer_title, signer_name, signer_nip',
      )
      .single();

    if (error && isMissingExtendedSettingColumnError(error)) {
      const [{ data: baseData, error: baseErr }, { error: printErr }] =
        await Promise.all([
          this.supabase
            .from('exa_setting')
            .upsert({
              id: 'default',
              app_name: next.appName,
              school_name: next.schoolName,
              logo_data_url: next.logoDataUrl,
              accent_color: next.accentColor,
              block_tab_switch: next.blockTabSwitch,
              tab_switch_limit: next.tabSwitchLimit,
              login_subtitle: next.loginSubtitle,
              updated_at: new Date().toISOString(),
            })
            .select(
              'id, app_name, school_name, logo_data_url, accent_color, block_tab_switch, tab_switch_limit, login_subtitle',
            )
            .single(),
          this.supabase.from('exa_setting').upsert({
            id: 'schedule_print',
            app_name:
              next.scheduleDocumentTitle ||
              DEFAULT_SETTINGS.scheduleDocumentTitle,
            school_name: next.signerCity,
            logo_data_url: '',
            accent_color: next.accentColor,
            block_tab_switch: true,
            tab_switch_limit: 1,
            login_subtitle: JSON.stringify({
              signerTitle: next.signerTitle,
              signerName: next.signerName,
              signerNip: next.signerNip,
              showScoreToStudent: next.showScoreToStudent,
              showReviewToStudent: next.showReviewToStudent,
            }),
            updated_at: new Date().toISOString(),
          }),
        ]);

      if (baseErr) throw baseErr;
      if (printErr) throw printErr;
      return {
        ...mapSettingRow(baseData as ExaSettingRow),
        scheduleDocumentTitle: next.scheduleDocumentTitle,
        signerCity: next.signerCity,
        signerTitle: next.signerTitle,
        signerName: next.signerName,
        signerNip: next.signerNip,
        showScoreToStudent: next.showScoreToStudent,
        showReviewToStudent: next.showReviewToStudent,
      };
    }

    if (error) throw error;
    return mapSettingRow(data as ExaSettingRow);
  }

  async getAdminPasscode(): Promise<string> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_setting')
      .select('admin_passcode')
      .eq('id', 'default')
      .maybeSingle();

    if (error) {
      const code = (error as { code?: string }).code || '';
      if (
        code === '42703' ||
        code === 'PGRST204' ||
        error.message?.includes('admin_passcode')
      ) {
        return DEFAULT_ADMIN_PASSCODE;
      }
      throw error;
    }
    const val = (data as { admin_passcode?: string | null } | null)
      ?.admin_passcode;
    return typeof val === 'string' && val.trim()
      ? val.trim()
      : DEFAULT_ADMIN_PASSCODE;
  }

  async updateAdminPasscode(passcode: string): Promise<void> {
    await this.ensureInitialized();
    const trimmed = passcode.trim();
    const { error } = await this.supabase
      .from('exa_setting')
      .update({
        admin_passcode: trimmed,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 'default');

    if (error) {
      const code = (error as { code?: string }).code || '';
      if (
        code === '42703' ||
        code === 'PGRST204' ||
        error.message?.includes('admin_passcode')
      ) {
        throw new Error(
          'Kolom admin_passcode belum tersedia di tabel exa_setting. Jalankan ulang supabase/schema.sql di SQL Editor Supabase.',
        );
      }
      throw error;
    }
  }

  async listParticipants(): Promise<StudentParticipant[]> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_participants')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data as ExaParticipantRow[]).map(mapParticipantRow);
  }

  async findParticipantById(id: string): Promise<StudentParticipant | null> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_participants')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data ? mapParticipantRow(data as ExaParticipantRow) : null;
  }

  async findParticipantByNumber(
    participantNumber: string,
  ): Promise<StudentParticipant | null> {
    await this.ensureInitialized();
    const trimmed = participantNumber.trim();
    const { data, error } = await this.supabase
      .from('exa_participants')
      .select('*')
      .ilike('participant_number', escapeIlikePattern(trimmed));

    if (error) throw error;
    const match = ((data || []) as ExaParticipantRow[]).find(
      (r) => r.participant_number.toLowerCase() === trimmed.toLowerCase(),
    );
    return match ? mapParticipantRow(match) : null;
  }

  async createParticipant(
    participant: StudentParticipant,
  ): Promise<StudentParticipant> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_participants')
      .insert({
        id: participant.id,
        participant_number: participant.participantNumber,
        password: participant.password,
        full_name: participant.fullName,
        class_name: participant.className,
        created_at: participant.createdAt,
      })
      .select('*')
      .single();

    if (error) throw error;
    return mapParticipantRow(data as ExaParticipantRow);
  }

  async importParticipants(
    items: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>,
  ) {
    await this.ensureInitialized();
    const existingList = await this.listParticipants();
    const existingByNumber = new Map(
      existingList.map((p) => [p.participantNumber.toLowerCase(), p]),
    );

    let added = 0;
    let updated = 0;
    const toUpsert: Array<{
      id: string;
      participant_number: string;
      password: string;
      full_name: string;
      class_name: string;
      created_at: string;
    }> = [];

    for (const item of items) {
      const num = item.participantNumber?.trim();
      const pwd = item.password?.trim();
      const name = item.fullName?.trim();
      const cls = item.className?.trim();
      if (!num || !pwd || !name || !cls) continue;

      const existing = existingByNumber.get(num.toLowerCase());
      if (existing) {
        toUpsert.push({
          id: existing.id,
          participant_number: existing.participantNumber,
          password: pwd,
          full_name: name,
          class_name: cls,
          created_at: existing.createdAt,
        });
        existingByNumber.set(num.toLowerCase(), {
          ...existing,
          password: pwd,
          fullName: name,
          className: cls,
        });
        updated += 1;
      } else {
        const created: StudentParticipant = {
          id: `stu-${crypto.randomUUID().slice(0, 8)}`,
          participantNumber: num,
          password: pwd,
          fullName: name,
          className: cls,
          createdAt: new Date().toISOString(),
        };
        toUpsert.push({
          id: created.id,
          participant_number: created.participantNumber,
          password: created.password,
          full_name: created.fullName,
          class_name: created.className,
          created_at: created.createdAt,
        });
        existingByNumber.set(num.toLowerCase(), created);
        added += 1;
      }
    }

    if (toUpsert.length > 0) {
      const chunkSize = 200;
      for (let i = 0; i < toUpsert.length; i += chunkSize) {
        const { error } = await this.supabase
          .from('exa_participants')
          .upsert(toUpsert.slice(i, i + chunkSize));
        if (error) throw error;
      }
    }

    const participants = await this.listParticipants();
    return { added, updated, participants };
  }

  async updateParticipant(
    participant: StudentParticipant,
  ): Promise<StudentParticipant> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_participants')
      .update({
        participant_number: participant.participantNumber,
        password: participant.password,
        full_name: participant.fullName,
        class_name: participant.className,
      })
      .eq('id', participant.id)
      .select('*')
      .single();

    if (error) throw error;
    return mapParticipantRow(data as ExaParticipantRow);
  }

  async deleteParticipant(id: string): Promise<void> {
    await this.ensureInitialized();
    const { error } = await this.supabase
      .from('exa_participants')
      .delete()
      .eq('id', id);
    if (error) throw error;
  }

  async listExams(): Promise<Exam[]> {
    await this.ensureInitialized();
    const [examsRes, questionsRes] = await Promise.all([
      this.supabase
        .from('exa_exams')
        .select('*')
        .order('created_at', { ascending: false }),
      this.supabase
        .from('exa_questions')
        .select('*')
        .order('number', { ascending: true }),
    ]);

    if (examsRes.error) throw examsRes.error;
    if (questionsRes.error) throw questionsRes.error;

    const qByExam = new Map<string, Question[]>();
    for (const row of (questionsRes.data || []) as ExaQuestionRow[]) {
      const list = qByExam.get(row.exam_id) || [];
      list.push(mapQuestionRow(row));
      qByExam.set(row.exam_id, list);
    }

    return ((examsRes.data || []) as ExaExamRow[]).map((row) =>
      mapExamRow(row, qByExam.get(row.id) || []),
    );
  }

  async getExamById(examId: string): Promise<Exam | null> {
    await this.ensureInitialized();
    const [examRes, questionsRes] = await Promise.all([
      this.supabase
        .from('exa_exams')
        .select('*')
        .eq('id', examId)
        .maybeSingle(),
      this.supabase
        .from('exa_questions')
        .select('*')
        .eq('exam_id', examId)
        .order('number', { ascending: true }),
    ]);

    if (examRes.error) throw examRes.error;
    if (questionsRes.error) throw questionsRes.error;
    if (!examRes.data) return null;

    const questions = ((questionsRes.data || []) as ExaQuestionRow[]).map(
      mapQuestionRow,
    );
    return mapExamRow(examRes.data as ExaExamRow, questions);
  }

  async createExam(exam: Exam): Promise<Exam> {
    await this.ensureInitialized();
    await this.insertExamAndQuestions(exam);
    return exam;
  }

  async createExamsBatch(exams: Exam[]): Promise<Exam[]> {
    await this.ensureInitialized();
    for (const exam of exams) {
      await this.insertExamAndQuestions(exam);
    }
    return exams;
  }

  async updateExam(exam: Exam): Promise<Exam> {
    await this.ensureInitialized();
    await this.insertExamAndQuestions(exam);
    return exam;
  }

  async deleteExam(examId: string): Promise<void> {
    await this.ensureInitialized();
    const { error } = await this.supabase
      .from('exa_exams')
      .delete()
      .eq('id', examId);
    if (error) throw error;
  }

  async listAttempts(filters?: {
    examId?: string;
    status?: string;
  }): Promise<StudentAttempt[]> {
    await this.ensureInitialized();
    let query = this.supabase
      .from('exa_attempts')
      .select('*')
      .order('started_at', { ascending: false });

    if (filters?.examId && filters.examId !== 'all') {
      query = query.eq('exam_id', filters.examId);
    }
    if (filters?.status && filters.status !== 'all') {
      query = query.eq('status', filters.status);
    }

    const { data, error } = await query;
    if (error) throw error;
    return ((data || []) as ExaAttemptRow[]).map(mapAttemptRow);
  }

  async getAttemptById(attemptId: string): Promise<StudentAttempt | null> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_attempts')
      .select('*')
      .eq('id', attemptId)
      .maybeSingle();

    if (error) throw error;
    return data ? mapAttemptRow(data as ExaAttemptRow) : null;
  }

  async findAttemptByExamAndParticipant(
    examId: string,
    participantNumber: string,
  ): Promise<StudentAttempt | null> {
    await this.ensureInitialized();
    const trimmed = participantNumber.trim();
    const { data, error } = await this.supabase
      .from('exa_attempts')
      .select('*')
      .eq('exam_id', examId)
      .ilike('participant_number', escapeIlikePattern(trimmed));

    if (error) throw error;
    const match = ((data || []) as ExaAttemptRow[]).find(
      (r) => r.participant_number.toLowerCase() === trimmed.toLowerCase(),
    );
    return match ? mapAttemptRow(match) : null;
  }

  async saveAttempt(attempt: StudentAttempt): Promise<StudentAttempt> {
    await this.ensureInitialized();
    const { error } = await this.supabase
      .from('exa_attempts')
      .upsert(attemptToRow(attempt));
    if (error) throw error;
    return attempt;
  }

  async saveAttemptsBatch(attempts: StudentAttempt[]): Promise<void> {
    if (attempts.length === 0) return;
    await this.ensureInitialized();
    const { error } = await this.supabase
      .from('exa_attempts')
      .upsert(attempts.map(attemptToRow));
    if (error) throw error;
  }

  async deleteAttempt(attemptId: string): Promise<void> {
    await this.ensureInitialized();
    const { error } = await this.supabase
      .from('exa_attempts')
      .delete()
      .eq('id', attemptId);
    if (error) throw error;
  }
}

export class SmartExamRepository implements ExamRepository {
  private primary: SupabaseRepository | null;
  private fallback: LocalFileRepository | null = null;
  private schemaVerified = false;

  constructor(supabase: SupabaseClient | null) {
    this.primary = supabase ? new SupabaseRepository(supabase) : null;
  }

  private getFallback(): LocalFileRepository {
    if (!this.fallback) {
      this.fallback = new LocalFileRepository();
    }
    return this.fallback;
  }

  get mode(): 'supabase' | 'local' {
    return this.primary && this.schemaVerified ? 'supabase' : 'local';
  }

  async isSchemaReady(): Promise<boolean> {
    if (!this.primary) return false;
    if (this.schemaVerified) return true;
    const ready = await this.primary.isSchemaReady();
    if (ready) this.schemaVerified = true;
    return ready;
  }

  private async activeRepo(): Promise<ExamRepository> {
    if (!this.primary) return this.getFallback();
    if (this.schemaVerified) return this.primary;
    const ready = await this.primary.isSchemaReady();
    if (ready) {
      this.schemaVerified = true;
      return this.primary;
    }
    return this.getFallback();
  }

  async getStats() {
    return (await this.activeRepo()).getStats();
  }
  async getSettings() {
    return (await this.activeRepo()).getSettings();
  }
  async updateSettings(next: AppSettings) {
    return (await this.activeRepo()).updateSettings(next);
  }
  async getAdminPasscode() {
    return (await this.activeRepo()).getAdminPasscode();
  }
  async updateAdminPasscode(passcode: string) {
    return (await this.activeRepo()).updateAdminPasscode(passcode);
  }
  async listParticipants() {
    return (await this.activeRepo()).listParticipants();
  }
  async findParticipantById(id: string) {
    return (await this.activeRepo()).findParticipantById(id);
  }
  async findParticipantByNumber(participantNumber: string) {
    return (await this.activeRepo()).findParticipantByNumber(participantNumber);
  }
  async createParticipant(participant: StudentParticipant) {
    return (await this.activeRepo()).createParticipant(participant);
  }
  async importParticipants(
    items: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>,
  ) {
    return (await this.activeRepo()).importParticipants(items);
  }
  async updateParticipant(participant: StudentParticipant) {
    return (await this.activeRepo()).updateParticipant(participant);
  }
  async deleteParticipant(id: string) {
    return (await this.activeRepo()).deleteParticipant(id);
  }
  async listExams() {
    return (await this.activeRepo()).listExams();
  }
  async getExamById(examId: string) {
    return (await this.activeRepo()).getExamById(examId);
  }
  async createExam(exam: Exam) {
    return (await this.activeRepo()).createExam(exam);
  }
  async createExamsBatch(exams: Exam[]) {
    return (await this.activeRepo()).createExamsBatch(exams);
  }
  async updateExam(exam: Exam) {
    return (await this.activeRepo()).updateExam(exam);
  }
  async deleteExam(examId: string) {
    return (await this.activeRepo()).deleteExam(examId);
  }
  async listAttempts(filters?: { examId?: string; status?: string }) {
    return (await this.activeRepo()).listAttempts(filters);
  }
  async getAttemptById(attemptId: string) {
    return (await this.activeRepo()).getAttemptById(attemptId);
  }
  async findAttemptByExamAndParticipant(
    examId: string,
    participantNumber: string,
  ) {
    return (await this.activeRepo()).findAttemptByExamAndParticipant(
      examId,
      participantNumber,
    );
  }
  async saveAttempt(attempt: StudentAttempt) {
    return (await this.activeRepo()).saveAttempt(attempt);
  }
  async saveAttemptsBatch(attempts: StudentAttempt[]) {
    return (await this.activeRepo()).saveAttemptsBatch(attempts);
  }
  async deleteAttempt(attemptId: string) {
    return (await this.activeRepo()).deleteAttempt(attemptId);
  }
}

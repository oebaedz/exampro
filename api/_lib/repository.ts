import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AppSettings,
  AttemptSnapshot,
  Exam,
  ExamCameraMode,
  ExamStatus,
  OptionKey,
  Question,
  QuestionOption,
  SnapshotTrigger,
  StudentAttempt,
  StudentParticipant,
} from '../../src/types/exam.js';
import {
  createSeedData,
  DEFAULT_ADMIN_PASSCODE,
  DEFAULT_SETTINGS,
  type StoreState,
} from './seed.js';

export interface SaveSnapshotInput {
  attemptId: string;
  examId: string;
  trigger: SnapshotTrigger;
  capturedAt: string;
  questionIndex: number;
  isDark: boolean;
  jpegBuffer?: Buffer | null;
}

export interface StoredSnapshotMeta {
  id: string;
  attemptId: string;
  examId: string;
  storagePath: string | null;
  trigger: SnapshotTrigger;
  capturedAt: string;
  questionIndex: number;
  isDark: boolean;
}

const attemptLockQueues = new Map<string, Promise<void>>();

export async function withAttemptLock<T>(
  attemptId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = attemptLockQueues.get(attemptId) ?? Promise.resolve();
  let release!: () => void;
  const nextGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => nextGate);
  attemptLockQueues.set(attemptId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (attemptLockQueues.get(attemptId) === chained) {
      attemptLockQueues.delete(attemptId);
    }
  }
}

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
  updateAttemptFields(
    attemptId: string,
    fields: Partial<StudentAttempt>,
  ): Promise<StudentAttempt | null>;
  saveAttemptsBatch(attempts: StudentAttempt[]): Promise<void>;
  deleteAttempt(attemptId: string): Promise<void>;

  saveSnapshot(input: SaveSnapshotInput): Promise<AttemptSnapshot>;
  listAttemptSnapshots(attemptId: string): Promise<AttemptSnapshot[]>;
  getSnapshotImage(attemptId: string, snapshotId: string): Promise<Buffer | null>;
  clearExamSnapshots(examId: string): Promise<{ deletedCount: number }>;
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
              cameraMode: ex.cameraMode ?? 'off',
              scheduledStart: ex.scheduledStart ?? null,
              scheduledEnd: ex.scheduledEnd ?? null,
            })),
            attempts: parsed.attempts.map((a) => ({
              ...a,
              snapshotCount: Number(a.snapshotCount) || 0,
              cameraWarning: a.cameraWarning ?? null,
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
    await this.clearExamSnapshots(examId);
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

  async updateAttemptFields(
    attemptId: string,
    fields: Partial<StudentAttempt>,
  ): Promise<StudentAttempt | null> {
    const idx = this.state.attempts.findIndex((a) => a.id === attemptId);
    if (idx < 0) return null;
    const updated: StudentAttempt = {
      ...this.state.attempts[idx],
      ...fields,
    };
    this.state.attempts[idx] = updated;
    this.saveStore(this.state);
    return updated;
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
    const target = this.state.attempts.find((a) => a.id === attemptId);
    if (target) {
      this.removeLocalAttemptSnapshots(target.examId, target.id);
    }
    this.state.attempts = this.state.attempts.filter(
      (a) => a.id !== attemptId,
    );
    this.saveStore(this.state);
  }

  private getSnapshotsBaseDir(): string {
    return path.join(this.dataDir, 'snapshots');
  }

  private getAttemptManifestPath(attemptId: string): string {
    const safeAttempt = attemptId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.getSnapshotsBaseDir(), 'manifests', `${safeAttempt}.json`);
  }

  private readLocalManifest(attemptId: string): StoredSnapshotMeta[] {
    try {
      const file = this.getAttemptManifestPath(attemptId);
      if (!fs.existsSync(file)) return [];
      const raw = fs.readFileSync(file, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as StoredSnapshotMeta[]) : [];
    } catch {
      return [];
    }
  }

  private writeLocalManifest(attemptId: string, items: StoredSnapshotMeta[]) {
    const file = this.getAttemptManifestPath(attemptId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(items, null, 2), 'utf-8');
  }

  private removeLocalAttemptSnapshots(examId: string, attemptId: string) {
    try {
      const safeExam = examId.replace(/[^a-zA-Z0-9_-]/g, '');
      const safeAttempt = attemptId.replace(/[^a-zA-Z0-9_-]/g, '');
      const dir = path.join(this.getSnapshotsBaseDir(), safeExam, safeAttempt);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      const manifest = this.getAttemptManifestPath(attemptId);
      if (fs.existsSync(manifest)) {
        fs.rmSync(manifest, { force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  async saveSnapshot(input: SaveSnapshotInput): Promise<AttemptSnapshot> {
    const id = `snap-${crypto.randomUUID().slice(0, 12)}`;
    const safeExam = input.examId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeAttempt = input.attemptId.replace(/[^a-zA-Z0-9_-]/g, '');
    let storagePath: string | null = null;

    if (input.jpegBuffer && input.jpegBuffer.length > 0) {
      const rel = path.join(safeExam, safeAttempt, `${id}.jpg`);
      const fullPath = path.join(this.getSnapshotsBaseDir(), rel);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, input.jpegBuffer);
      storagePath = rel;
    }

    const record: StoredSnapshotMeta = {
      id,
      attemptId: input.attemptId,
      examId: input.examId,
      storagePath,
      trigger: input.trigger,
      capturedAt: input.capturedAt,
      questionIndex: input.questionIndex,
      isDark: input.isDark,
    };

    const existing = this.readLocalManifest(input.attemptId);
    existing.unshift(record);
    this.writeLocalManifest(input.attemptId, existing);

    return {
      id: record.id,
      attemptId: record.attemptId,
      examId: record.examId,
      trigger: record.trigger,
      capturedAt: record.capturedAt,
      questionIndex: record.questionIndex,
      isDark: record.isDark,
      hasImage: Boolean(storagePath),
    };
  }

  async listAttemptSnapshots(attemptId: string): Promise<AttemptSnapshot[]> {
    const items = this.readLocalManifest(attemptId);
    return items
      .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))
      .map((item) => ({
        id: item.id,
        attemptId: item.attemptId,
        examId: item.examId,
        trigger: item.trigger,
        capturedAt: item.capturedAt,
        questionIndex: item.questionIndex,
        isDark: item.isDark,
        hasImage: Boolean(item.storagePath),
      }));
  }

  async getSnapshotImage(
    attemptId: string,
    snapshotId: string,
  ): Promise<Buffer | null> {
    const items = this.readLocalManifest(attemptId);
    const match = items.find((i) => i.id === snapshotId);
    if (!match?.storagePath) return null;
    const fullPath = path.join(this.getSnapshotsBaseDir(), match.storagePath);
    if (!fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath);
  }

  async clearExamSnapshots(examId: string): Promise<{ deletedCount: number }> {
    const safeExam = examId.replace(/[^a-zA-Z0-9_-]/g, '');
    let deletedCount = 0;
    const examAttempts = this.state.attempts.filter((a) => a.examId === examId);
    for (const att of examAttempts) {
      const manifest = this.readLocalManifest(att.id);
      deletedCount += manifest.length;
      this.removeLocalAttemptSnapshots(examId, att.id);
      att.snapshotCount = 0;
      att.cameraWarning = null;
    }
    try {
      const examDir = path.join(this.getSnapshotsBaseDir(), safeExam);
      if (fs.existsSync(examDir)) {
        fs.rmSync(examDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
    if (examAttempts.length > 0) {
      this.saveStore(this.state);
    }
    return { deletedCount };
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
  camera_mode?: ExamCameraMode | null;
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
  snapshot_count?: number | null;
  camera_warning?: string | null;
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

interface ExaSnapshotRow {
  id: string;
  attempt_id: string;
  exam_id: string;
  storage_path: string | null;
  trigger: SnapshotTrigger;
  captured_at: string;
  question_index: number;
  is_dark: boolean;
}

function isMissingColumnError(err: unknown, cols: string[]): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = (err as { message?: string }).message || '';
  if (code === '42703' || code === 'PGRST204') return true;
  return cols.some((c) => msg.includes(c));
}

function isMissingTableError(err: unknown, table: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = (err as { message?: string }).message || '';
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes(`Could not find the table`) ||
    msg.includes(table)
  );
}

const SNAPSHOT_BUCKET = 'exa-proctor-snapshots';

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
    cameraMode:
      row.camera_mode === 'required' || row.camera_mode === 'optional'
        ? row.camera_mode
        : 'off',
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
    snapshotCount: Number(row.snapshot_count) || 0,
    cameraWarning: row.camera_warning ?? null,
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

function attemptToRow(
  attempt: StudentAttempt,
  includeCameraCols = true,
): ExaAttemptRow {
  const row: ExaAttemptRow = {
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
  if (includeCameraCols) {
    row.snapshot_count = attempt.snapshotCount ?? 0;
    row.camera_warning = attempt.cameraWarning ?? null;
  }
  return row;
}

export class SupabaseRepository implements ExamRepository {
  readonly mode = 'supabase' as const;
  private supabase: SupabaseClient;
  private initPromise: Promise<void> | null = null;
  private snapshotBucketReady = false;
  private examCameraColSupported: boolean | null = null;
  private attemptCameraColSupported: boolean | null = null;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async ensureSnapshotBucket(): Promise<void> {
    if (this.snapshotBucketReady) return;
    const { data, error } = await this.supabase.storage.getBucket(SNAPSHOT_BUCKET);
    if (!data || error) {
      const { error: createErr } = await this.supabase.storage.createBucket(
        SNAPSHOT_BUCKET,
        { public: false },
      );
      if (createErr && !createErr.message?.toLowerCase().includes('already exists')) {
        throw createErr;
      }
    }
    this.snapshotBucketReady = true;
  }

  private async getSettingMetaMap<T>(settingId: string): Promise<Record<string, T>> {
    try {
      const { data } = await this.supabase
        .from('exa_setting')
        .select('login_subtitle')
        .eq('id', settingId)
        .maybeSingle();
      const raw = (data as { login_subtitle?: string | null } | null)?.login_subtitle;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
    } catch {
      return {};
    }
  }

  private async saveSettingMetaMap<T>(
    settingId: string,
    map: Record<string, T>,
  ): Promise<void> {
    await this.supabase.from('exa_setting').upsert({
      id: settingId,
      app_name: 'meta',
      school_name: 'meta',
      logo_data_url: '',
      accent_color: '#1d4ed8',
      block_tab_switch: true,
      tab_switch_limit: 1,
      login_subtitle: JSON.stringify(map),
      updated_at: new Date().toISOString(),
    });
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
        await this.saveAttemptsBatch(seed.attempts);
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

    const fullPayload = {
      ...basePayload,
      camera_mode: exam.cameraMode || 'off',
      scheduled_start: exam.scheduledStart ?? null,
      scheduled_end: exam.scheduledEnd ?? null,
    };

    const { error: examErr } = await this.supabase
      .from('exa_exams')
      .upsert(fullPayload);
    if (examErr) {
      if (isMissingColumnError(examErr, ['camera_mode'])) {
        this.examCameraColSupported = false;
        const { error: retryErr } = await this.supabase.from('exa_exams').upsert({
          ...basePayload,
          scheduled_start: exam.scheduledStart ?? null,
          scheduled_end: exam.scheduledEnd ?? null,
        });
        if (retryErr) {
          const isMissingSched = isMissingColumnError(retryErr, [
            'scheduled_start',
            'scheduled_end',
          ]);
          if (isMissingSched) {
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
            throw retryErr;
          }
        }
        const modes = await this.getSettingMetaMap<ExamCameraMode>('exam_camera_modes');
        modes[exam.id] = exam.cameraMode || 'off';
        await this.saveSettingMetaMap('exam_camera_modes', modes);
      } else {
        throw examErr;
      }
    } else {
      this.examCameraColSupported = true;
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

    const rows = (examsRes.data || []) as ExaExamRow[];
    const hasNativeCameraCol =
      rows.length === 0
        ? this.examCameraColSupported !== false
        : Object.prototype.hasOwnProperty.call(rows[0], 'camera_mode');
    if (rows.length > 0) {
      this.examCameraColSupported = hasNativeCameraCol;
    }

    const fallbackModes =
      !hasNativeCameraCol
        ? await this.getSettingMetaMap<ExamCameraMode>('exam_camera_modes')
        : null;

    const qByExam = new Map<string, Question[]>();
    for (const row of (questionsRes.data || []) as ExaQuestionRow[]) {
      const list = qByExam.get(row.exam_id) || [];
      list.push(mapQuestionRow(row));
      qByExam.set(row.exam_id, list);
    }

    return rows.map((row) => {
      const mapped = mapExamRow(row, qByExam.get(row.id) || []);
      if (fallbackModes && fallbackModes[row.id]) {
        mapped.cameraMode = fallbackModes[row.id];
      }
      return mapped;
    });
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

    const row = examRes.data as ExaExamRow;
    const questions = ((questionsRes.data || []) as ExaQuestionRow[]).map(
      mapQuestionRow,
    );
    const mapped = mapExamRow(row, questions);
    const hasNativeCameraCol = Object.prototype.hasOwnProperty.call(
      row,
      'camera_mode',
    );
    this.examCameraColSupported = hasNativeCameraCol;
    if (!hasNativeCameraCol) {
      const fallbackModes = await this.getSettingMetaMap<ExamCameraMode>(
        'exam_camera_modes',
      );
      if (fallbackModes[row.id]) {
        mapped.cameraMode = fallbackModes[row.id];
      }
    }
    return mapped;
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
    await this.clearExamSnapshots(examId).catch(() => {});
    const { error } = await this.supabase
      .from('exa_exams')
      .delete()
      .eq('id', examId);
    if (error) throw error;
    if (this.examCameraColSupported === false) {
      const modes = await this.getSettingMetaMap<ExamCameraMode>(
        'exam_camera_modes',
      );
      if (modes[examId]) {
        delete modes[examId];
        await this.saveSettingMetaMap('exam_camera_modes', modes);
      }
    }
  }

  private async mergeFallbackAttemptCameraStats(
    attempts: StudentAttempt[],
  ): Promise<StudentAttempt[]> {
    if (this.attemptCameraColSupported !== false || attempts.length === 0) {
      return attempts;
    }
    const stats = await this.getSettingMetaMap<{
      snapshotCount?: number;
      cameraWarning?: string | null;
    }>('attempt_camera_stats');
    return attempts.map((a) => {
      const entry = stats[a.id];
      if (!entry) return a;
      return {
        ...a,
        snapshotCount: Number(entry.snapshotCount) || 0,
        cameraWarning: entry.cameraWarning ?? null,
      };
    });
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
    const rows = (data || []) as ExaAttemptRow[];
    if (rows.length > 0) {
      this.attemptCameraColSupported = Object.prototype.hasOwnProperty.call(
        rows[0],
        'snapshot_count',
      );
    }
    const mapped = rows.map(mapAttemptRow);
    return this.mergeFallbackAttemptCameraStats(mapped);
  }

  async getAttemptById(attemptId: string): Promise<StudentAttempt | null> {
    await this.ensureInitialized();
    const { data, error } = await this.supabase
      .from('exa_attempts')
      .select('*')
      .eq('id', attemptId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    const row = data as ExaAttemptRow;
    this.attemptCameraColSupported = Object.prototype.hasOwnProperty.call(
      row,
      'snapshot_count',
    );
    const [merged] = await this.mergeFallbackAttemptCameraStats([
      mapAttemptRow(row),
    ]);
    return merged;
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
    const rows = (data || []) as ExaAttemptRow[];
    if (rows.length > 0) {
      this.attemptCameraColSupported = Object.prototype.hasOwnProperty.call(
        rows[0],
        'snapshot_count',
      );
    }
    const match = rows.find(
      (r) => r.participant_number.toLowerCase() === trimmed.toLowerCase(),
    );
    if (!match) return null;
    const [merged] = await this.mergeFallbackAttemptCameraStats([
      mapAttemptRow(match),
    ]);
    return merged;
  }

  async saveAttempt(attempt: StudentAttempt): Promise<StudentAttempt> {
    await this.ensureInitialized();
    const includeCols = this.attemptCameraColSupported !== false;
    const { error } = await this.supabase
      .from('exa_attempts')
      .upsert(attemptToRow(attempt, includeCols));
    if (error) {
      if (
        includeCols &&
        isMissingColumnError(error, ['snapshot_count', 'camera_warning'])
      ) {
        this.attemptCameraColSupported = false;
        const { error: retryErr } = await this.supabase
          .from('exa_attempts')
          .upsert(attemptToRow(attempt, false));
        if (retryErr) throw retryErr;
        if ((attempt.snapshotCount ?? 0) > 0 || attempt.cameraWarning) {
          const stats = await this.getSettingMetaMap<{
            snapshotCount?: number;
            cameraWarning?: string | null;
          }>('attempt_camera_stats');
          stats[attempt.id] = {
            snapshotCount: attempt.snapshotCount ?? 0,
            cameraWarning: attempt.cameraWarning ?? null,
          };
          await this.saveSettingMetaMap('attempt_camera_stats', stats);
        }
        return attempt;
      }
      throw error;
    }
    if (includeCols) {
      this.attemptCameraColSupported = true;
    } else if (
      this.attemptCameraColSupported === false &&
      ((attempt.snapshotCount ?? 0) > 0 || attempt.cameraWarning !== undefined)
    ) {
      const stats = await this.getSettingMetaMap<{
        snapshotCount?: number;
        cameraWarning?: string | null;
      }>('attempt_camera_stats');
      stats[attempt.id] = {
        snapshotCount: attempt.snapshotCount ?? 0,
        cameraWarning: attempt.cameraWarning ?? null,
      };
      await this.saveSettingMetaMap('attempt_camera_stats', stats);
    }
    return attempt;
  }

  async updateAttemptFields(
    attemptId: string,
    fields: Partial<StudentAttempt>,
  ): Promise<StudentAttempt | null> {
    await this.ensureInitialized();
    const buildPayload = (includeCameraCols: boolean): Record<string, unknown> => {
      const payload: Record<string, unknown> = {};
      if (fields.answers !== undefined) payload.answers = fields.answers;
      if (fields.doubtfulIds !== undefined) payload.doubtful_ids = fields.doubtfulIds;
      if (fields.currentQuestionIndex !== undefined)
        payload.current_question_index = fields.currentQuestionIndex;
      if (fields.status !== undefined) payload.status = fields.status;
      if (fields.tabSwitchCount !== undefined)
        payload.tab_switch_count = fields.tabSwitchCount;
      if (fields.isBlocked !== undefined) payload.is_blocked = fields.isBlocked;
      if (fields.blockedAt !== undefined) payload.blocked_at = fields.blockedAt;
      if (fields.lastActiveAt !== undefined) payload.last_active_at = fields.lastActiveAt;
      if (fields.submittedAt !== undefined) payload.submitted_at = fields.submittedAt;
      if (fields.earnedWeight !== undefined) payload.earned_weight = fields.earnedWeight;
      if (fields.totalWeight !== undefined) payload.total_weight = fields.totalWeight;
      if (fields.score !== undefined) payload.score = fields.score;
      if (fields.correctCount !== undefined) payload.correct_count = fields.correctCount;
      if (fields.totalQuestions !== undefined)
        payload.total_questions = fields.totalQuestions;
      if (fields.passed !== undefined) payload.passed = fields.passed;
      if (fields.isConnected !== undefined) payload.is_connected = fields.isConnected;
      if (includeCameraCols) {
        if (fields.snapshotCount !== undefined)
          payload.snapshot_count = fields.snapshotCount;
        if (fields.cameraWarning !== undefined)
          payload.camera_warning = fields.cameraWarning;
      }
      return payload;
    };

    const includeCols = this.attemptCameraColSupported !== false;
    let payload = buildPayload(includeCols);
    if (Object.keys(payload).length === 0) {
      if (
        !includeCols &&
        (fields.snapshotCount !== undefined || fields.cameraWarning !== undefined)
      ) {
        const stats = await this.getSettingMetaMap<{
          snapshotCount?: number;
          cameraWarning?: string | null;
        }>('attempt_camera_stats');
        const prev = stats[attemptId] || {};
        stats[attemptId] = {
          snapshotCount:
            fields.snapshotCount !== undefined
              ? fields.snapshotCount
              : prev.snapshotCount ?? 0,
          cameraWarning:
            fields.cameraWarning !== undefined
              ? fields.cameraWarning
              : prev.cameraWarning ?? null,
        };
        await this.saveSettingMetaMap('attempt_camera_stats', stats);
      }
      return this.getAttemptById(attemptId);
    }

    const { data, error } = await this.supabase
      .from('exa_attempts')
      .update(payload)
      .eq('id', attemptId)
      .select('*')
      .maybeSingle();

    if (error) {
      if (
        includeCols &&
        isMissingColumnError(error, ['snapshot_count', 'camera_warning'])
      ) {
        this.attemptCameraColSupported = false;
        payload = buildPayload(false);
        let rowData: ExaAttemptRow | null = null;
        if (Object.keys(payload).length > 0) {
          const { data: retryData, error: retryErr } = await this.supabase
            .from('exa_attempts')
            .update(payload)
            .eq('id', attemptId)
            .select('*')
            .maybeSingle();
          if (retryErr) throw retryErr;
          if (!retryData) return null;
          rowData = retryData as ExaAttemptRow;
        } else {
          const existing = await this.getAttemptById(attemptId);
          if (!existing) return null;
          if (fields.snapshotCount !== undefined || fields.cameraWarning !== undefined) {
            const stats = await this.getSettingMetaMap<{
              snapshotCount?: number;
              cameraWarning?: string | null;
            }>('attempt_camera_stats');
            const prev = stats[attemptId] || {};
            stats[attemptId] = {
              snapshotCount:
                fields.snapshotCount !== undefined
                  ? fields.snapshotCount
                  : prev.snapshotCount ?? 0,
              cameraWarning:
                fields.cameraWarning !== undefined
                  ? fields.cameraWarning
                  : prev.cameraWarning ?? null,
            };
            await this.saveSettingMetaMap('attempt_camera_stats', stats);
            return {
              ...existing,
              snapshotCount: stats[attemptId].snapshotCount ?? 0,
              cameraWarning: stats[attemptId].cameraWarning ?? null,
            };
          }
          return existing;
        }
        if (fields.snapshotCount !== undefined || fields.cameraWarning !== undefined) {
          const stats = await this.getSettingMetaMap<{
            snapshotCount?: number;
            cameraWarning?: string | null;
          }>('attempt_camera_stats');
          const prev = stats[attemptId] || {};
          stats[attemptId] = {
            snapshotCount:
              fields.snapshotCount !== undefined
                ? fields.snapshotCount
                : prev.snapshotCount ?? 0,
            cameraWarning:
              fields.cameraWarning !== undefined
                ? fields.cameraWarning
                : prev.cameraWarning ?? null,
          };
          await this.saveSettingMetaMap('attempt_camera_stats', stats);
        }
        const [merged] = await this.mergeFallbackAttemptCameraStats([
          mapAttemptRow(rowData),
        ]);
        return merged;
      }
      throw error;
    }

    if (!data) return null;
    const row = data as ExaAttemptRow;
    this.attemptCameraColSupported = Object.prototype.hasOwnProperty.call(
      row,
      'snapshot_count',
    );
    if (
      this.attemptCameraColSupported === false &&
      (fields.snapshotCount !== undefined || fields.cameraWarning !== undefined)
    ) {
      const stats = await this.getSettingMetaMap<{
        snapshotCount?: number;
        cameraWarning?: string | null;
      }>('attempt_camera_stats');
      const prev = stats[attemptId] || {};
      stats[attemptId] = {
        snapshotCount:
          fields.snapshotCount !== undefined
            ? fields.snapshotCount
            : prev.snapshotCount ?? 0,
        cameraWarning:
          fields.cameraWarning !== undefined
            ? fields.cameraWarning
            : prev.cameraWarning ?? null,
      };
      await this.saveSettingMetaMap('attempt_camera_stats', stats);
    }
    const [merged] = await this.mergeFallbackAttemptCameraStats([mapAttemptRow(row)]);
    return merged;
  }

  async saveAttemptsBatch(attempts: StudentAttempt[]): Promise<void> {
    if (attempts.length === 0) return;
    await this.ensureInitialized();
    const includeCols = this.attemptCameraColSupported !== false;
    const { error } = await this.supabase
      .from('exa_attempts')
      .upsert(attempts.map((a) => attemptToRow(a, includeCols)));
    if (error) {
      if (
        includeCols &&
        isMissingColumnError(error, ['snapshot_count', 'camera_warning'])
      ) {
        this.attemptCameraColSupported = false;
        const { error: retryErr } = await this.supabase
          .from('exa_attempts')
          .upsert(attempts.map((a) => attemptToRow(a, false)));
        if (retryErr) throw retryErr;
        return;
      }
      throw error;
    }
  }

  async deleteAttempt(attemptId: string): Promise<void> {
    await this.ensureInitialized();
    const attempt = await this.getAttemptById(attemptId).catch(() => null);
    if (attempt) {
      await this.deleteAttemptSnapshotFiles(attempt.examId, attempt.id).catch(
        () => {},
      );
    }
    const { error } = await this.supabase
      .from('exa_attempts')
      .delete()
      .eq('id', attemptId);
    if (error) throw error;
    if (this.attemptCameraColSupported === false) {
      const stats = await this.getSettingMetaMap<{
        snapshotCount?: number;
        cameraWarning?: string | null;
      }>('attempt_camera_stats');
      if (stats[attemptId]) {
        delete stats[attemptId];
        await this.saveSettingMetaMap('attempt_camera_stats', stats);
      }
    }
  }

  private async readSupabaseManifest(
    attemptId: string,
  ): Promise<StoredSnapshotMeta[]> {
    try {
      await this.ensureSnapshotBucket();
      const { data, error } = await this.supabase.storage
        .from(SNAPSHOT_BUCKET)
        .download(`manifests/${attemptId}.json`);
      if (error || !data) return [];
      const text = await data.text();
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? (parsed as StoredSnapshotMeta[]) : [];
    } catch {
      return [];
    }
  }

  private async writeSupabaseManifest(
    attemptId: string,
    items: StoredSnapshotMeta[],
  ): Promise<void> {
    await this.ensureSnapshotBucket();
    const payload = Buffer.from(JSON.stringify(items), 'utf-8');
    const { error } = await this.supabase.storage
      .from(SNAPSHOT_BUCKET)
      .upload(`manifests/${attemptId}.json`, payload, {
        contentType: 'application/json',
        upsert: true,
      });
    if (error) throw error;
  }

  private async deleteAttemptSnapshotFiles(
    examId: string,
    attemptId: string,
  ): Promise<number> {
    await this.ensureSnapshotBucket();
    let removedCount = 0;
    const prefix = `${examId}/${attemptId}`;
    const { data: listed } = await this.supabase.storage
      .from(SNAPSHOT_BUCKET)
      .list(prefix, { limit: 1000 });
    const paths = (listed || [])
      .filter((f) => Boolean(f.name))
      .map((f) => `${prefix}/${f.name}`);
    if (paths.length > 0) {
      await this.supabase.storage.from(SNAPSHOT_BUCKET).remove(paths);
      removedCount += paths.length;
    }
    await this.supabase.storage
      .from(SNAPSHOT_BUCKET)
      .remove([`manifests/${attemptId}.json`]);
    return removedCount;
  }

  async saveSnapshot(input: SaveSnapshotInput): Promise<AttemptSnapshot> {
    await this.ensureInitialized();
    await this.ensureSnapshotBucket();
    const id = `snap-${crypto.randomUUID().slice(0, 12)}`;
    let storagePath: string | null = null;

    if (input.jpegBuffer && input.jpegBuffer.length > 0) {
      storagePath = `${input.examId}/${input.attemptId}/${id}.jpg`;
      const { error: uploadErr } = await this.supabase.storage
        .from(SNAPSHOT_BUCKET)
        .upload(storagePath, input.jpegBuffer, {
          contentType: 'image/jpeg',
          upsert: true,
        });
      if (uploadErr) throw uploadErr;
    }

    const row: ExaSnapshotRow = {
      id,
      attempt_id: input.attemptId,
      exam_id: input.examId,
      storage_path: storagePath,
      trigger: input.trigger,
      captured_at: input.capturedAt,
      question_index: input.questionIndex,
      is_dark: input.isDark,
    };

    const { error: insertErr } = await this.supabase
      .from('exa_snapshots')
      .insert(row);
    if (insertErr) {
      if (isMissingTableError(insertErr, 'exa_snapshots')) {
        const existing = await this.readSupabaseManifest(input.attemptId);
        existing.unshift({
          id,
          attemptId: input.attemptId,
          examId: input.examId,
          storagePath,
          trigger: input.trigger,
          capturedAt: input.capturedAt,
          questionIndex: input.questionIndex,
          isDark: input.isDark,
        });
        await this.writeSupabaseManifest(input.attemptId, existing);
      } else {
        throw insertErr;
      }
    }

    return {
      id,
      attemptId: input.attemptId,
      examId: input.examId,
      trigger: input.trigger,
      capturedAt: input.capturedAt,
      questionIndex: input.questionIndex,
      isDark: input.isDark,
      hasImage: Boolean(storagePath),
    };
  }

  async listAttemptSnapshots(attemptId: string): Promise<AttemptSnapshot[]> {
    await this.ensureInitialized();
    let records: StoredSnapshotMeta[] = [];

    const { data, error } = await this.supabase
      .from('exa_snapshots')
      .select('*')
      .eq('attempt_id', attemptId)
      .order('captured_at', { ascending: false });

    if (error) {
      if (isMissingTableError(error, 'exa_snapshots')) {
        records = await this.readSupabaseManifest(attemptId);
      } else {
        throw error;
      }
    } else {
      records = ((data || []) as ExaSnapshotRow[]).map((r) => ({
        id: r.id,
        attemptId: r.attempt_id,
        examId: r.exam_id,
        storagePath: r.storage_path,
        trigger: r.trigger,
        capturedAt: r.captured_at,
        questionIndex: Number(r.question_index) || 0,
        isDark: Boolean(r.is_dark),
      }));
    }

    records.sort(
      (a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt),
    );

    const imagePaths = records
      .map((r) => r.storagePath)
      .filter((p): p is string => Boolean(p));

    const signedUrlMap = new Map<string, string>();
    if (imagePaths.length > 0) {
      await this.ensureSnapshotBucket();
      const { data: signedList } = await this.supabase.storage
        .from(SNAPSHOT_BUCKET)
        .createSignedUrls(imagePaths, 3600);
      for (const item of signedList || []) {
        if (item.path && item.signedUrl) {
          signedUrlMap.set(item.path, item.signedUrl);
        }
      }
    }

    return records.map((r) => ({
      id: r.id,
      attemptId: r.attemptId,
      examId: r.examId,
      trigger: r.trigger,
      capturedAt: r.capturedAt,
      questionIndex: r.questionIndex,
      isDark: r.isDark,
      hasImage: Boolean(r.storagePath),
      url: r.storagePath ? signedUrlMap.get(r.storagePath) : undefined,
    }));
  }

  async getSnapshotImage(
    attemptId: string,
    snapshotId: string,
  ): Promise<Buffer | null> {
    await this.ensureInitialized();
    let storagePath: string | null = null;
    const { data, error } = await this.supabase
      .from('exa_snapshots')
      .select('storage_path')
      .eq('id', snapshotId)
      .eq('attempt_id', attemptId)
      .maybeSingle();

    if (error && isMissingTableError(error, 'exa_snapshots')) {
      const manifest = await this.readSupabaseManifest(attemptId);
      storagePath =
        manifest.find((item) => item.id === snapshotId)?.storagePath ?? null;
    } else if (!error && data) {
      storagePath = (data as { storage_path?: string | null }).storage_path ?? null;
    }

    if (!storagePath) return null;
    await this.ensureSnapshotBucket();
    const { data: blob, error: dlErr } = await this.supabase.storage
      .from(SNAPSHOT_BUCKET)
      .download(storagePath);
    if (dlErr || !blob) return null;
    return Buffer.from(await blob.arrayBuffer());
  }

  async clearExamSnapshots(examId: string): Promise<{ deletedCount: number }> {
    await this.ensureInitialized();
    await this.ensureSnapshotBucket();
    let deletedCount = 0;

    const attempts = await this.listAttempts({ examId });
    for (const att of attempts) {
      const removed = await this.deleteAttemptSnapshotFiles(examId, att.id);
      deletedCount += Math.max(removed, att.snapshotCount ?? 0);
      if ((att.snapshotCount ?? 0) > 0 || att.cameraWarning) {
        await this.saveAttempt({
          ...att,
          snapshotCount: 0,
          cameraWarning: null,
        });
      }
    }

    // Also remove any orphaned storage objects directly under examId/
    const { data: folders } = await this.supabase.storage
      .from(SNAPSHOT_BUCKET)
      .list(examId, { limit: 1000 });
    for (const entry of folders || []) {
      if (!entry.name) continue;
      const subPrefix = `${examId}/${entry.name}`;
      const { data: files } = await this.supabase.storage
        .from(SNAPSHOT_BUCKET)
        .list(subPrefix, { limit: 1000 });
      const paths = (files || [])
        .filter((f) => Boolean(f.name))
        .map((f) => `${subPrefix}/${f.name}`);
      if (paths.length > 0) {
        await this.supabase.storage.from(SNAPSHOT_BUCKET).remove(paths);
        deletedCount += paths.length;
      }
    }

    const { error: delDbErr } = await this.supabase
      .from('exa_snapshots')
      .delete()
      .eq('exam_id', examId);
    if (delDbErr && !isMissingTableError(delDbErr, 'exa_snapshots')) {
      throw delDbErr;
    }

    return { deletedCount };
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
  async updateAttemptFields(
    attemptId: string,
    fields: Partial<StudentAttempt>,
  ) {
    return (await this.activeRepo()).updateAttemptFields(attemptId, fields);
  }
  async saveAttemptsBatch(attempts: StudentAttempt[]) {
    return (await this.activeRepo()).saveAttemptsBatch(attempts);
  }
  async deleteAttempt(attemptId: string) {
    return (await this.activeRepo()).deleteAttempt(attemptId);
  }
  async saveSnapshot(input: SaveSnapshotInput) {
    return (await this.activeRepo()).saveSnapshot(input);
  }
  async listAttemptSnapshots(attemptId: string) {
    return (await this.activeRepo()).listAttemptSnapshots(attemptId);
  }
  async getSnapshotImage(attemptId: string, snapshotId: string) {
    return (await this.activeRepo()).getSnapshotImage(attemptId, snapshotId);
  }
  async clearExamSnapshots(examId: string) {
    return (await this.activeRepo()).clearExamSnapshots(examId);
  }
}

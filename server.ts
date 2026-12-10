import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppSettings,
  Exam,
  OptionKey,
  Question,
  StudentAttempt,
  StudentParticipant,
} from './src/types/exam.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || 'ADMIN2026';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'exam-store-v2.json');

interface StoreState {
  settings: AppSettings;
  participants: StudentParticipant[];
  exams: Exam[];
  attempts: StudentAttempt[];
}

const DEFAULT_SETTINGS: AppSettings = {
  appName: 'ScolaUjian',
  schoolName: 'SMP Negeri 1 Nusantara',
  logoDataUrl: '',
  accentColor: '#1d4ed8',
  blockTabSwitch: true,
  tabSwitchLimit: 1,
  loginSubtitle:
    'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
};

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
let supabase: SupabaseClient | null = null;
if (
  supabaseUrl &&
  supabaseKey &&
  !supabaseUrl.includes('your-project-id') &&
  !supabaseKey.includes('your-supabase')
) {
  supabase = createClient(supabaseUrl, supabaseKey);
}

const SAMPLE_MILK_POSTER_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="240" viewBox="0 0 520 240">
      <rect width="520" height="240" fill="#e2e8f0" rx="8"/>
      <rect x="8" y="8" width="504" height="36" fill="#1d4ed8" rx="4"/>
      <text x="260" y="32" font-family="sans-serif" font-size="18" font-weight="bold" fill="#ffffff" text-anchor="middle">SUSU SEHAT KUAT</text>
      <rect x="65" y="70" width="80" height="105" fill="#cbd5e1" stroke="#64748b" stroke-width="2" rx="4"/>
      <rect x="75" y="100" width="60" height="28" fill="#1d4ed8"/>
      <text x="105" y="119" font-family="sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">SUSU</text>
      <text x="340" y="95" font-family="sans-serif" font-size="15" font-weight="bold" fill="#0f172a" text-anchor="middle">Minum setiap pagi,</text>
      <text x="340" y="117" font-family="sans-serif" font-size="15" font-weight="bold" fill="#0f172a" text-anchor="middle">tubuh bugar sepanjang hari!</text>
      <text x="340" y="150" font-family="sans-serif" font-size="12" fill="#334155" text-anchor="middle">Mengandung kalsium dan vitamin D.</text>
      <rect x="8" y="198" width="504" height="30" fill="#1d4ed8" rx="4"/>
      <text x="260" y="218" font-family="sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">Dapatkan di toko terdekat.</text>
    </svg>`,
  );

function createSeedData(): StoreState {
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const twentyMinsAgo = new Date(now.getTime() - 20 * 60 * 1000).toISOString();

  const participants: StudentParticipant[] = [
    {
      id: 'stu-1',
      participantNumber: '2026-8A-001',
      password: '123456',
      fullName: 'Alya Putri Ramadhani',
      className: '8A',
      createdAt: oneHourAgo,
    },
    {
      id: 'stu-2',
      participantNumber: '2026-8A-002',
      password: '123456',
      fullName: 'Bima Pratama Wijaya',
      className: '8A',
      createdAt: oneHourAgo,
    },
    {
      id: 'stu-3',
      participantNumber: '2026-8B-001',
      password: '123456',
      fullName: 'Citra Lestari',
      className: '8B',
      createdAt: oneHourAgo,
    },
    {
      id: 'stu-4',
      participantNumber: '2026-8B-002',
      password: '123456',
      fullName: 'Dimas Saputra',
      className: '8B',
      createdAt: oneHourAgo,
    },
  ];

  const examId = 'exam-bid-8-pts';
  const questions: Question[] = [
    {
      id: 'bid-q1',
      number: 1,
      prompt: 'Tujuan teks laporan hasil observasi adalah ....',
      promptHtml: '<p>Tujuan teks laporan hasil observasi adalah ....</p>',
      options: [
        { key: 'A', text: 'mengajak pembaca membeli suatu produk' },
        { key: 'B', text: 'menceritakan pengalaman pribadi secara imajinatif' },
        { key: 'C', text: 'memerintahkan pembaca mengikuti langkah-langkah tertentu' },
        {
          key: 'D',
          text: 'menyampaikan hasil pengamatan terhadap suatu objek secara objektif dan sistematis',
        },
      ],
      correctOption: 'D',
      weight: 1,
    },
    {
      id: 'bid-q2',
      number: 2,
      prompt:
        'Perhatikan tabel nilai hasil observasi berikut, lalu jawab pertanyaannya! Kelas manakah yang memiliki nilai lebih tinggi?',
      promptHtml:
        '<p>Perhatikan tabel berikut, lalu jawab pertanyaannya!</p><table><tbody><tr><th>Kelas</th><th>Nilai 1</th><th>Nilai 2</th></tr><tr><td>7A</td><td>89</td><td>88</td></tr><tr><td>7B</td><td>87</td><td>78</td></tr></tbody></table><p>Berdasarkan tabel di atas, kelas manakah yang memperoleh nilai lebih tinggi?</p>',
      options: [
        { key: 'A', text: 'Kelas 7A' },
        { key: 'B', text: 'Kelas 7B' },
        { key: 'C', text: 'Nilainya sama rata' },
        { key: 'D', text: 'Tidak ada data pembanding' },
      ],
      correctOption: 'A',
      weight: 2,
    },
    {
      id: 'bid-q3',
      number: 3,
      prompt: 'Perhatikan iklan berikut! Slogan dalam iklan tersebut adalah ....',
      promptHtml: `<p>Perhatikan iklan berikut!</p><img src="${SAMPLE_MILK_POSTER_SVG}" alt="Iklan Susu Sehat Kuat" /><p>Slogan dalam iklan tersebut adalah ....</p>`,
      options: [
        { key: 'A', text: 'Mengandung kalsium dan vitamin D.' },
        { key: 'B', text: 'Dapatkan di toko terdekat.' },
        { key: 'C', text: 'Minum setiap pagi, tubuh bugar sepanjang hari!' },
        { key: 'D', text: 'Susu Sehat Kuat' },
      ],
      correctOption: 'C',
      weight: 2,
    },
    {
      id: 'bid-q4',
      number: 4,
      prompt: 'Urutan struktur teks laporan hasil observasi yang benar adalah ....',
      promptHtml:
        '<p>Urutan struktur teks laporan hasil observasi yang benar adalah ....</p>',
      options: [
        { key: 'A', text: 'orientasi, komplikasi, resolusi' },
        { key: 'B', text: 'tesis, argumentasi, penegasan ulang' },
        { key: 'C', text: 'pernyataan umum, deskripsi manfaat, deskripsi bagian' },
        { key: 'D', text: 'pernyataan umum, deskripsi bagian, deskripsi manfaat' },
      ],
      correctOption: 'D',
      weight: 1,
    },
    {
      id: 'bid-q5',
      number: 5,
      prompt: 'Sinonim kata fenomena adalah ....',
      promptHtml: '<p>Sinonim kata <em>fenomena</em> adalah ....</p>',
      options: [
        { key: 'A', text: 'teori' },
        { key: 'B', text: 'gejala' },
        { key: 'C', text: 'bencana' },
        { key: 'D', text: 'percobaan' },
      ],
      correctOption: 'B',
      weight: 1,
    },
  ];

  const exams: Exam[] = [
    {
      id: examId,
      title: 'Penilaian Tengah Semester — Bahasa Indonesia Kelas 8',
      subject: 'Bahasa Indonesia',
      className: '8A, 8B',
      durationMinutes: 45,
      questionCount: 5,
      maxScore: 100,
      passingScore: 75,
      status: 'active',
      shuffleQuestions: false,
      createdAt: oneHourAgo,
      questions,
    },
  ];

  const attempts: StudentAttempt[] = [
    {
      id: 'att-seed-1',
      examId,
      examTitle: exams[0].title,
      participantId: 'stu-2',
      participantNumber: '2026-8A-002',
      studentName: 'Bima Pratama Wijaya',
      className: '8A',
      questionOrder: ['bid-q1', 'bid-q2', 'bid-q3', 'bid-q4', 'bid-q5'],
      answers: {
        'bid-q1': 'D',
        'bid-q2': 'A',
        'bid-q3': 'C',
        'bid-q4': 'D',
        'bid-q5': 'A',
      },
      doubtfulIds: [],
      currentQuestionIndex: 4,
      status: 'submitted',
      tabSwitchCount: 0,
      isBlocked: false,
      blockedAt: null,
      startedAt: oneHourAgo,
      lastActiveAt: twentyMinsAgo,
      submittedAt: twentyMinsAgo,
      earnedWeight: 6,
      totalWeight: 7,
      score: 85.7,
      correctCount: 4,
      totalQuestions: 5,
      passed: true,
      isConnected: false,
    },
  ];

  return { settings: { ...DEFAULT_SETTINGS }, participants, exams, attempts };
}

function loadStore(): StoreState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreState>;
      if (
        Array.isArray(parsed.participants) &&
        Array.isArray(parsed.exams) &&
        Array.isArray(parsed.attempts)
      ) {
        return {
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
          participants: parsed.participants,
          exams: parsed.exams,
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
    console.error('Failed to read exam store, initializing seed:', err);
  }
  const seed = createSeedData();
  saveStore(seed);
  return seed;
}

function saveStore(state: StoreState) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('Failed to save exam store:', err);
  }
}

const store: StoreState = loadStore();

async function syncSettingsToSupabase(settings: AppSettings) {
  if (!supabase) return;
  try {
    await supabase.from('app_settings').upsert({
      id: 'default',
      app_name: settings.appName,
      school_name: settings.schoolName,
      logo_data_url: settings.logoDataUrl,
      accent_color: settings.accentColor,
      block_tab_switch: settings.blockTabSwitch,
      login_subtitle: settings.loginSubtitle,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Supabase settings sync error:', err);
  }
}

async function syncAttemptToSupabase(attempt: StudentAttempt) {
  if (!supabase) return;
  try {
    await supabase.from('student_attempts').upsert({
      id: attempt.id,
      exam_id: attempt.examId,
      exam_title: attempt.examTitle,
      participant_id: attempt.participantId,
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
    });
  } catch (err) {
    console.error('Supabase attempt sync error:', err);
  }
}

async function syncExamToSupabase(exam: Exam) {
  if (!supabase) return;
  try {
    await supabase.from('exams').upsert({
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
    });
    await supabase.from('questions').delete().eq('exam_id', exam.id);
    if (exam.questions.length > 0) {
      await supabase.from('questions').insert(
        exam.questions.map((q) => ({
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
    }
  } catch (err) {
    console.error('Supabase exam sync error:', err);
  }
}

function examMatchesClass(examClassName: string, studentClassName: string): boolean {
  const normExam = examClassName.trim().toLowerCase();
  const normStudent = studentClassName.trim().toLowerCase();
  if (!normExam || normExam === 'semua' || normExam === 'semua kelas') return true;
  const targets = normExam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return targets.some(
    (t) => t === normStudent || (normStudent.startsWith(t) && t.length <= 2),
  );
}

function stripCorrectAnswers(exam: Exam, questionOrder?: string[]): Exam {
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

function gradeAttempt(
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

const app = express();
app.use(express.json({ limit: '25mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface SocketMeta {
  role: 'admin' | 'student' | 'unknown';
  attemptId?: string;
}

const clientMeta = new Map<WebSocket, SocketMeta>();

function broadcastToAdmins(payload: unknown) {
  const serialized = JSON.stringify(payload);
  for (const [ws, meta] of clientMeta.entries()) {
    if (meta.role === 'admin' && ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}

function broadcastToAll(payload: unknown) {
  const serialized = JSON.stringify(payload);
  for (const [ws] of clientMeta.entries()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}

function sendToStudent(attemptId: string, payload: unknown) {
  const serialized = JSON.stringify(payload);
  for (const [ws, meta] of clientMeta.entries()) {
    if (
      meta.role === 'student' &&
      meta.attemptId === attemptId &&
      ws.readyState === WebSocket.OPEN
    ) {
      ws.send(serialized);
    }
  }
}

wss.on('connection', (ws) => {
  clientMeta.set(ws, { role: 'unknown' });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        attemptId?: string;
        answers?: Record<string, OptionKey>;
        doubtfulIds?: string[];
        currentQuestionIndex?: number;
      };

      if (msg.type === 'admin:join') {
        clientMeta.set(ws, { role: 'admin' });
        ws.send(
          JSON.stringify({
            type: 'monitor:init',
            attempts: store.attempts,
            exams: store.exams,
            participants: store.participants,
            settings: store.settings,
          }),
        );
        return;
      }

      if (msg.type === 'student:join' && msg.attemptId) {
        clientMeta.set(ws, { role: 'student', attemptId: msg.attemptId });
        const attempt = store.attempts.find((a) => a.id === msg.attemptId);
        if (attempt && attempt.status === 'in_progress') {
          attempt.isConnected = true;
          attempt.lastActiveAt = new Date().toISOString();
          saveStore(store);
          broadcastToAdmins({
            type: 'attempt:presence',
            attemptId: attempt.id,
            isConnected: true,
            lastActiveAt: attempt.lastActiveAt,
          });
          if (attempt.isBlocked) {
            ws.send(JSON.stringify({ type: 'attempt:blocked', attempt }));
          }
        }
        return;
      }

      if (msg.type === 'student:progress' && msg.attemptId) {
        const attempt = store.attempts.find((a) => a.id === msg.attemptId);
        if (attempt && attempt.status === 'in_progress' && !attempt.isBlocked) {
          if (msg.answers && typeof msg.answers === 'object') {
            attempt.answers = { ...msg.answers };
          }
          if (Array.isArray(msg.doubtfulIds)) {
            attempt.doubtfulIds = [...msg.doubtfulIds];
          }
          if (typeof msg.currentQuestionIndex === 'number') {
            attempt.currentQuestionIndex = msg.currentQuestionIndex;
          }
          attempt.isConnected = true;
          attempt.lastActiveAt = new Date().toISOString();
          saveStore(store);
          void syncAttemptToSupabase(attempt);
          broadcastToAdmins({
            type: 'attempt:updated',
            attempt,
          });
        }
        return;
      }

      if (msg.type === 'student:tab_switch' && msg.attemptId) {
        const attempt = store.attempts.find((a) => a.id === msg.attemptId);
        if (attempt && attempt.status === 'in_progress') {
          attempt.tabSwitchCount += 1;
          attempt.lastActiveAt = new Date().toISOString();
          const threshold = Math.max(1, store.settings.tabSwitchLimit || 1);
          if (store.settings.blockTabSwitch && attempt.tabSwitchCount >= threshold) {
            attempt.isBlocked = true;
            attempt.blockedAt = attempt.lastActiveAt;
          }
          saveStore(store);
          void syncAttemptToSupabase(attempt);
          broadcastToAdmins({
            type: 'attempt:updated',
            attempt,
          });
          if (attempt.isBlocked) {
            sendToStudent(attempt.id, { type: 'attempt:blocked', attempt });
          }
        }
      }
    } catch (err) {
      console.error('WebSocket message error:', err);
    }
  });

  ws.on('close', () => {
    const meta = clientMeta.get(ws);
    clientMeta.delete(ws);
    if (meta?.role === 'student' && meta.attemptId) {
      const stillConnected = Array.from(clientMeta.values()).some(
        (m) => m.role === 'student' && m.attemptId === meta.attemptId,
      );
      if (!stillConnected) {
        const attempt = store.attempts.find((a) => a.id === meta.attemptId);
        if (attempt) {
          attempt.isConnected = false;
          attempt.lastActiveAt = new Date().toISOString();
          saveStore(store);
          broadcastToAdmins({
            type: 'attempt:presence',
            attemptId: attempt.id,
            isConnected: false,
            lastActiveAt: attempt.lastActiveAt,
          });
        }
      }
    }
  });
});

function isAdminRequest(req: express.Request): boolean {
  const code = req.header('x-admin-code');
  return code === ADMIN_PASSCODE;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    supabaseConnected: Boolean(supabase),
    participantCount: store.participants.length,
    examCount: store.exams.length,
    attemptCount: store.attempts.length,
  });
});

// App Settings (public read for branding & tab block config, admin write)
app.get('/api/settings', (_req, res) => {
  res.json({ settings: store.settings });
});

app.put('/api/settings', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const body = req.body as Partial<AppSettings>;
  const nextLimit =
    body.tabSwitchLimit !== undefined
      ? Math.max(1, Math.min(10, Number(body.tabSwitchLimit) || 1))
      : store.settings.tabSwitchLimit || 1;
  store.settings = {
    appName: body.appName?.trim() || store.settings.appName,
    schoolName: body.schoolName?.trim() || store.settings.schoolName,
    logoDataUrl:
      body.logoDataUrl !== undefined ? body.logoDataUrl : store.settings.logoDataUrl,
    accentColor: body.accentColor?.trim() || store.settings.accentColor,
    blockTabSwitch:
      body.blockTabSwitch !== undefined
        ? Boolean(body.blockTabSwitch)
        : store.settings.blockTabSwitch,
    tabSwitchLimit: nextLimit,
    loginSubtitle:
      body.loginSubtitle?.trim() ?? store.settings.loginSubtitle,
  };
  saveStore(store);
  void syncSettingsToSupabase(store.settings);
  broadcastToAll({ type: 'settings:updated', settings: store.settings });
  res.json({ settings: store.settings });
});

app.post('/api/admin/verify', (req, res) => {
  const { passcode } = req.body as { passcode?: string };
  if (passcode === ADMIN_PASSCODE) {
    res.json({ verified: true });
    return;
  }
  res.status(401).json({ verified: false, error: 'Kode akses admin tidak sesuai.' });
});

// Student Login with Nomor Peserta & Password ONLY
app.post('/api/student/login', (req, res) => {
  const { participantNumber, password } = req.body as {
    participantNumber?: string;
    password?: string;
  };
  if (!participantNumber?.trim() || !password?.trim()) {
    res.status(400).json({ error: 'Nomor peserta dan password wajib diisi.' });
    return;
  }

  const participant = store.participants.find(
    (p) =>
      p.participantNumber.toLowerCase() === participantNumber.trim().toLowerCase() &&
      p.password === password.trim(),
  );

  if (!participant) {
    res.status(401).json({
      error: 'Nomor peserta atau password tidak cocok. Periksa kembali kartu ujian Anda.',
    });
    return;
  }

  const availableExams = store.exams
    .filter((e) => e.status === 'active' && examMatchesClass(e.className, participant.className))
    .map((e) => {
      const effectiveCount =
        e.questionCount > 0 && e.questionCount < e.questions.length
          ? e.questionCount
          : e.questions.length;
      const existingAttempt = store.attempts.find(
        (a) => a.examId === e.id && a.participantNumber === participant.participantNumber,
      );
      return {
        ...stripCorrectAnswers(e),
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
});

// Participant & Class Management (Admin)
app.get('/api/participants', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  res.json({ participants: store.participants });
});

app.post('/api/participants', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const { participantNumber, password, fullName, className } =
    req.body as Partial<StudentParticipant>;

  if (!participantNumber?.trim() || !password?.trim() || !fullName?.trim() || !className?.trim()) {
    res.status(400).json({
      error: 'Nomor peserta, password, nama lengkap, dan kelas wajib diisi.',
    });
    return;
  }

  const exists = store.participants.some(
    (p) => p.participantNumber.toLowerCase() === participantNumber.trim().toLowerCase(),
  );
  if (exists) {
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

  store.participants.unshift(created);
  saveStore(store);
  broadcastToAdmins({
    type: 'participants:updated',
    participants: store.participants,
  });
  res.status(201).json({ participant: created });
});

app.post('/api/participants/import', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const { participants } = req.body as {
    participants: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>;
  };
  if (!Array.isArray(participants) || participants.length === 0) {
    res.status(400).json({ error: 'Daftar peserta kosong.' });
    return;
  }

  let added = 0;
  let updated = 0;

  for (const item of participants) {
    const num = item.participantNumber?.trim();
    const pwd = item.password?.trim();
    const name = item.fullName?.trim();
    const cls = item.className?.trim();
    if (!num || !pwd || !name || !cls) continue;

    const existing = store.participants.find(
      (p) => p.participantNumber.toLowerCase() === num.toLowerCase(),
    );
    if (existing) {
      existing.password = pwd;
      existing.fullName = name;
      existing.className = cls;
      updated += 1;
    } else {
      store.participants.push({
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

  saveStore(store);
  broadcastToAdmins({
    type: 'participants:updated',
    participants: store.participants,
  });
  res.json({ added, updated, participants: store.participants });
});

app.put('/api/participants/:id', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const idx = store.participants.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Peserta tidak ditemukan.' });
    return;
  }
  const existing = store.participants[idx];
  const body = req.body as Partial<StudentParticipant>;
  const updated: StudentParticipant = {
    ...existing,
    participantNumber: body.participantNumber?.trim() ?? existing.participantNumber,
    password: body.password?.trim() ?? existing.password,
    fullName: body.fullName?.trim() ?? existing.fullName,
    className: body.className?.trim() ?? existing.className,
  };
  store.participants[idx] = updated;
  saveStore(store);
  broadcastToAdmins({
    type: 'participants:updated',
    participants: store.participants,
  });
  res.json({ participant: updated });
});

app.delete('/api/participants/:id', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  store.participants = store.participants.filter((p) => p.id !== req.params.id);
  saveStore(store);
  broadcastToAdmins({
    type: 'participants:updated',
    participants: store.participants,
  });
  res.json({ ok: true });
});

// Exams API
app.get('/api/exams', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  res.json({ exams: store.exams });
});

app.get('/api/exams/:id', (req, res) => {
  const exam = store.exams.find((e) => e.id === req.params.id);
  if (!exam) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }
  if (isAdminRequest(req)) {
    res.json({ exam });
    return;
  }
  res.json({ exam: stripCorrectAnswers(exam) });
});

app.post('/api/exams', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const body = req.body as Partial<Exam>;
  if (!body.title || !body.subject || !body.className) {
    res.status(400).json({ error: 'Judul, mata pelajaran, dan kelas wajib diisi.' });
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
    createdAt: new Date().toISOString(),
    questions: Array.isArray(body.questions) ? body.questions : [],
  };

  store.exams.unshift(newExam);
  saveStore(store);
  void syncExamToSupabase(newExam);
  broadcastToAdmins({ type: 'exam:updated', exams: store.exams });
  res.status(201).json({ exam: newExam });
});

// Batch import Exam Packages from TSV
app.post('/api/exams/import-tsv', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const { packages } = req.body as { packages: Array<Partial<Exam>> };
  if (!Array.isArray(packages) || packages.length === 0) {
    res.status(400).json({ error: 'Daftar paket ujian kosong.' });
    return;
  }

  const createdList: Exam[] = [];
  for (const body of packages) {
    if (!body.title?.trim() || !body.subject?.trim() || !body.className?.trim()) {
      continue;
    }
    const newExam: Exam = {
      id: `exam-${crypto.randomUUID().slice(0, 8)}`,
      title: body.title.trim(),
      subject: body.subject.trim(),
      className: body.className.trim(),
      durationMinutes: Number(body.durationMinutes) || 45,
      questionCount: Math.max(0, Number(body.questionCount) || 0),
      maxScore: Math.max(1, Number(body.maxScore) || 100),
      passingScore: Number(body.passingScore) >= 0 ? Number(body.passingScore) : 75,
      status: body.status || 'active',
      shuffleQuestions: Boolean(body.shuffleQuestions),
      createdAt: new Date().toISOString(),
      questions: [],
    };
    store.exams.unshift(newExam);
    createdList.push(newExam);
    void syncExamToSupabase(newExam);
  }

  saveStore(store);
  broadcastToAdmins({ type: 'exam:updated', exams: store.exams });
  res.status(201).json({ createdCount: createdList.length, exams: createdList });
});

app.put('/api/exams/:id', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const idx = store.exams.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }
  const existing = store.exams[idx];
  const body = req.body as Partial<Exam>;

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
    questions: Array.isArray(body.questions)
      ? body.questions.map((q, i) => ({
          ...q,
          id: q.id || `q-${crypto.randomUUID().slice(0, 8)}`,
          number: i + 1,
          weight: Number(q.weight) > 0 ? Number(q.weight) : 1,
        }))
      : existing.questions,
  };

  store.exams[idx] = updated;
  saveStore(store);
  void syncExamToSupabase(updated);
  broadcastToAdmins({ type: 'exam:updated', exams: store.exams });
  res.json({ exam: updated });
});

app.delete('/api/exams/:id', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  store.exams = store.exams.filter((e) => e.id !== req.params.id);
  saveStore(store);
  broadcastToAdmins({ type: 'exam:updated', exams: store.exams });
  res.json({ ok: true });
});

app.post('/api/exams/:id/questions/import', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const exam = store.exams.find((e) => e.id === req.params.id);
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

  saveStore(store);
  void syncExamToSupabase(exam);
  broadcastToAdmins({ type: 'exam:updated', exams: store.exams });
  res.json({ exam });
});

// Start Attempt via verified Participant Number + Password
app.post('/api/attempts/start', (req, res) => {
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

  const participant = store.participants.find(
    (p) =>
      p.participantNumber.toLowerCase() === participantNumber.trim().toLowerCase() &&
      p.password === password.trim(),
  );
  if (!participant) {
    res.status(401).json({ error: 'Nomor peserta atau password tidak sesuai.' });
    return;
  }

  const exam = store.exams.find((e) => e.id === examId);
  if (!exam) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }
  if (exam.status !== 'active') {
    res.status(403).json({ error: 'Ujian saat ini belum dibuka atau sudah ditutup.' });
    return;
  }
  if (exam.questions.length === 0) {
    res.status(400).json({ error: 'Paket ujian ini belum memiliki soal.' });
    return;
  }

  const existing = store.attempts.find(
    (a) =>
      a.examId === exam.id &&
      a.participantNumber.toLowerCase() === participant.participantNumber.toLowerCase(),
  );

  if (existing) {
    if (existing.status !== 'in_progress') {
      res.json({
        attempt: existing,
        exam: stripCorrectAnswers(exam, existing.questionOrder),
        alreadySubmitted: true,
      });
      return;
    }
    existing.lastActiveAt = new Date().toISOString();
    existing.isConnected = true;
    saveStore(store);
    broadcastToAdmins({ type: 'attempt:updated', attempt: existing });
    res.json({
      attempt: existing,
      exam: stripCorrectAnswers(exam, existing.questionOrder),
      resumed: true,
    });
    return;
  }

  let pool = [...exam.questions];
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

  store.attempts.unshift(attempt);
  saveStore(store);
  void syncAttemptToSupabase(attempt);
  broadcastToAdmins({ type: 'attempt:updated', attempt });
  res.status(201).json({
    attempt,
    exam: stripCorrectAnswers(exam, questionOrder),
  });
});

app.put('/api/attempts/:attemptId/progress', (req, res) => {
  const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
  if (!attempt) {
    res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
    return;
  }
  if (attempt.status !== 'in_progress') {
    res.status(409).json({ error: 'Ujian sudah dikumpulkan.', attempt });
    return;
  }
  if (attempt.isBlocked) {
    res.status(423).json({ error: 'Sesi ujian terblokir sementara.', attempt });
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
  attempt.lastActiveAt = new Date().toISOString();
  saveStore(store);
  void syncAttemptToSupabase(attempt);
  broadcastToAdmins({ type: 'attempt:updated', attempt });
  res.json({ attempt });
});

app.post('/api/attempts/:attemptId/tab-switch', (req, res) => {
  const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
  if (!attempt) {
    res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
    return;
  }
  if (attempt.status === 'in_progress') {
    attempt.tabSwitchCount += 1;
    attempt.lastActiveAt = new Date().toISOString();
    const threshold = Math.max(1, store.settings.tabSwitchLimit || 1);
    if (store.settings.blockTabSwitch && attempt.tabSwitchCount >= threshold) {
      attempt.isBlocked = true;
      attempt.blockedAt = attempt.lastActiveAt;
    }
    saveStore(store);
    void syncAttemptToSupabase(attempt);
    broadcastToAdmins({ type: 'attempt:updated', attempt });
    if (attempt.isBlocked) {
      sendToStudent(attempt.id, { type: 'attempt:blocked', attempt });
    }
  }
  res.json({ attempt });
});

app.post('/api/attempts/:attemptId/unblock', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
  if (!attempt) {
    res.status(404).json({ error: 'Sesi siswa tidak ditemukan.' });
    return;
  }
  attempt.isBlocked = false;
  attempt.blockedAt = null;
  attempt.lastActiveAt = new Date().toISOString();
  saveStore(store);
  void syncAttemptToSupabase(attempt);
  broadcastToAdmins({ type: 'attempt:updated', attempt });
  sendToStudent(attempt.id, { type: 'attempt:unblocked', attempt });
  res.json({ attempt });
});

app.post('/api/attempts/:attemptId/submit', (req, res) => {
  const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
  if (!attempt) {
    res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
    return;
  }
  const exam = store.exams.find((e) => e.id === attempt.examId);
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
    saveStore(store);
    void syncAttemptToSupabase(attempt);
    broadcastToAdmins({ type: 'attempt:submitted', attempt });
  }

  res.json({ attempt });
});

app.get('/api/attempts', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const { examId, status } = req.query as { examId?: string; status?: string };
  let filtered = store.attempts;
  if (examId && examId !== 'all') {
    filtered = filtered.filter((a) => a.examId === examId);
  }
  if (status && status !== 'all') {
    filtered = filtered.filter((a) => a.status === status);
  }
  res.json({ attempts: filtered });
});

app.get('/api/attempts/:attemptId', (req, res) => {
  const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
  if (!attempt) {
    res.status(404).json({ error: 'Data hasil ujian tidak ditemukan.' });
    return;
  }
  const exam = store.exams.find((e) => e.id === attempt.examId);
  if (!exam) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }

  const orderedIds =
    attempt.questionOrder.length > 0
      ? attempt.questionOrder
      : exam.questions.map((q) => q.id);

  const canRevealKey = attempt.status !== 'in_progress' || isAdminRequest(req);
  if (!canRevealKey) {
    res.json({
      attempt,
      exam: stripCorrectAnswers(exam, orderedIds),
      breakdown: [],
    });
    return;
  }

  const qMap = new Map(exam.questions.map((q) => [q.id, q]));
  const breakdown = orderedIds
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
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  res.json({
    attempt,
    exam: {
      id: exam.id,
      title: exam.title,
      subject: exam.subject,
      className: exam.className,
      passingScore: exam.passingScore,
      maxScore: exam.maxScore,
      durationMinutes: exam.durationMinutes,
    },
    breakdown,
  });
});

app.delete('/api/attempts/:attemptId', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const targetId = req.params.attemptId;
  store.attempts = store.attempts.filter((a) => a.id !== targetId);
  saveStore(store);
  broadcastToAdmins({ type: 'attempt:deleted', attemptId: targetId });
  sendToStudent(targetId, { type: 'attempt:reset', attemptId: targetId });
  res.json({ ok: true });
});

app.post('/api/attempts/regrade', (req, res) => {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Akses ditolak.' });
    return;
  }
  const { examId } = req.body as { examId?: string };
  let updatedCount = 0;

  for (const attempt of store.attempts) {
    if (attempt.status === 'in_progress') continue;
    if (examId && examId !== 'all' && attempt.examId !== examId) continue;
    const exam = store.exams.find((e) => e.id === attempt.examId);
    if (!exam) continue;
    gradeAttempt(attempt, exam, attempt.status === 'timed_out');
    updatedCount += 1;
    void syncAttemptToSupabase(attempt);
    broadcastToAdmins({ type: 'attempt:updated', attempt });
  }

  saveStore(store);
  res.json({ updatedCount, attempts: store.attempts });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ScolaUjian server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

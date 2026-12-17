import type {
  AppSettings,
  Exam,
  Question,
  StudentAttempt,
  StudentParticipant,
} from '../../src/types/exam.js';

export interface StoreState {
  settings: AppSettings;
  adminPasscode?: string;
  participants: StudentParticipant[];
  exams: Exam[];
  attempts: StudentAttempt[];
}

export const DEFAULT_ADMIN_PASSCODE = 'ADMIN2026';

export const DEFAULT_SETTINGS: AppSettings = {
  appName: 'ScolaUjian',
  schoolName: 'SMP Negeri 1 Nusantara',
  logoDataUrl: '',
  accentColor: '#1d4ed8',
  blockTabSwitch: true,
  tabSwitchLimit: 1,
  showScoreToStudent: true,
  showReviewToStudent: false,
  loginSubtitle:
    'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
  scheduleDocumentTitle: 'JADWAL PELAKSANAAN UJIAN',
  signerCity: '',
  signerTitle: 'Kepala Sekolah',
  signerName: '',
  signerNip: '',
};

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
      <text x="340" y="150" font-family="sans-serif" font-size="12" fill="#334755" text-anchor="middle">Mengandung kalsium dan vitamin D.</text>
      <rect x="8" y="198" width="504" height="30" fill="#1d4ed8" rx="4"/>
      <text x="260" y="218" font-family="sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">Dapatkan di toko terdekat.</text>
    </svg>`,
  );

export function createSeedData(): StoreState {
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
        'Bacalah teks berikut! Kupu-kupu adalah serangga yang termasuk dalam ordo Lepidoptera. Hewan ini mengalami metamorfosis sempurna, yaitu telur, ulat, kepompong, dan dewasa. Urutan metamorfosis kupu-kupu menurut teks tersebut adalah ....',
      promptHtml:
        '<p><strong>Bacalah teks berikut untuk menjawab soal!</strong></p><p>Kupu-kupu adalah serangga yang termasuk dalam ordo Lepidoptera. Hewan ini mengalami metamorfosis sempurna, yaitu telur, ulat, kepompong, dan dewasa.</p><p>Urutan metamorfosis kupu-kupu menurut teks tersebut adalah ....</p>',
      options: [
        { key: 'A', text: 'telur, kepompong, ulat, dewasa' },
        { key: 'B', text: 'ulat, telur, kepompong, dewasa' },
        { key: 'C', text: 'kepompong, ulat, telur, dewasa' },
        { key: 'D', text: 'telur, ulat, kepompong, dewasa' },
      ],
      correctOption: 'D',
      weight: 1,
    },
    {
      id: 'bid-q3',
      number: 3,
      prompt: 'Perhatikan tabel nilai observasi berikut, lalu jawab pertanyaannya!',
      promptHtml:
        '<p>Perhatikan tabel nilai berikut! Selisih nilai tertinggi dan terendah pada kelas 7A adalah ....</p><table><thead><tr><th>Kelas</th><th>Pengamatan 1</th><th>Pengamatan 2</th></tr></thead><tbody><tr><td>7A</td><td>89</td><td>88</td></tr><tr><td>7B</td><td>87</td><td>78</td></tr></tbody></table>',
      options: [
        { key: 'A', text: '11 poin' },
        { key: 'B', text: '9 poin' },
        { key: 'C', text: '1 poin' },
        { key: 'D', text: '2 poin' },
      ],
      correctOption: 'C',
      weight: 2,
    },
    {
      id: 'bid-q4',
      number: 4,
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
      id: 'bid-q5',
      number: 5,
      prompt: 'Artikel ilmiah populer adalah ....',
      promptHtml: '<p>Artikel ilmiah populer adalah ....</p>',
      options: [
        {
          key: 'A',
          text: 'tulisan yang membahas topik ilmiah dengan bahasa yang mudah dipahami masyarakat umum',
        },
        {
          key: 'B',
          text: 'laporan penelitian lengkap dengan metode dan tabel statistik untuk ilmuwan',
        },
        { key: 'C', text: 'cerita fiksi yang bertema sains' },
        { key: 'D', text: 'iklan produk bertema ilmu pengetahuan' },
      ],
      correctOption: 'A',
      weight: 1,
    },
  ];

  const seedExam: Exam = {
    id: examId,
    title: 'Penilaian Tengah Semester — Bahasa Indonesia Kelas 8',
    subject: 'Bahasa Indonesia',
    className: '8A, 8B',
    durationMinutes: 60,
    questionCount: 0,
    maxScore: 100,
    passingScore: 75,
    status: 'active',
    shuffleQuestions: false,
    createdAt: oneHourAgo,
    questions,
  };

  const seedAttempts: StudentAttempt[] = [
    {
      id: 'att-seed-1',
      examId,
      examTitle: seedExam.title,
      participantId: 'stu-2',
      participantNumber: '2026-8A-002',
      studentName: 'Bima Pratama Wijaya',
      className: '8A',
      questionOrder: questions.map((q) => q.id),
      answers: {
        'bid-q1': 'D',
        'bid-q2': 'D',
        'bid-q3': 'C',
        'bid-q4': 'C',
        'bid-q5': 'B',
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

  return {
    settings: { ...DEFAULT_SETTINGS },
    participants,
    exams: [seedExam],
    attempts: seedAttempts,
  };
}

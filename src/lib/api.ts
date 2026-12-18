import type {
  AppSettings,
  AttemptResultDetail,
  AttemptSnapshot,
  Exam,
  OptionKey,
  PublicScheduleItem,
  Question,
  SnapshotTrigger,
  StudentAttempt,
  StudentParticipant,
} from '../types/exam';

const ADMIN_SESSION_KEY = 'scolaujian_admin_code';

export function getStoredAdminCode(): string {
  return sessionStorage.getItem(ADMIN_SESSION_KEY) || '';
}

export function setStoredAdminCode(code: string) {
  if (code) {
    sessionStorage.setItem(ADMIN_SESSION_KEY, code);
  } else {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  includeAdmin = false,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (includeAdmin) {
    const code = getStoredAdminCode();
    if (code) {
      headers.set('x-admin-code', code);
    }
  }
  const res = await fetch(url, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data;
}

export interface StudentLoginExam extends Exam {
  effectiveQuestionCount: number;
  existingAttemptStatus: string | null;
  existingAttemptId: string | null;
  existingAttemptBlocked?: boolean;
}

export interface StudentSessionUser {
  id: string;
  participantNumber: string;
  fullName: string;
  className: string;
}

export const api = {
  getSettings() {
    return requestJson<{ settings: AppSettings }>('/api/settings');
  },

  getPublicSchedule() {
    return requestJson<{ exams: PublicScheduleItem[] }>('/api/public/schedule');
  },

  updateSettings(payload: Partial<AppSettings> & { newAdminPasscode?: string }) {
    return requestJson<{ settings: AppSettings; adminPasscodeUpdated?: boolean }>(
      '/api/settings',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
      true,
    );
  },

  verifyAdmin(passcode: string) {
    return requestJson<{ verified: boolean }>('/api/admin/verify', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  studentLogin(participantNumber: string, password: string) {
    return requestJson<{
      participant: StudentSessionUser;
      exams: StudentLoginExam[];
    }>('/api/student/login', {
      method: 'POST',
      body: JSON.stringify({ participantNumber, password }),
    });
  },

  getParticipants() {
    return requestJson<{ participants: StudentParticipant[] }>(
      '/api/participants',
      {},
      true,
    );
  },

  createParticipant(payload: Omit<StudentParticipant, 'id' | 'createdAt'>) {
    return requestJson<{ participant: StudentParticipant }>(
      '/api/participants',
      { method: 'POST', body: JSON.stringify(payload) },
      true,
    );
  },

  importParticipants(
    participants: Array<Omit<StudentParticipant, 'id' | 'createdAt'>>,
  ) {
    return requestJson<{
      added: number;
      updated: number;
      participants: StudentParticipant[];
    }>(
      '/api/participants/import',
      { method: 'POST', body: JSON.stringify({ participants }) },
      true,
    );
  },

  updateParticipant(id: string, payload: Partial<StudentParticipant>) {
    return requestJson<{ participant: StudentParticipant }>(
      `/api/participants/${id}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      true,
    );
  },

  deleteParticipant(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/participants/${id}`,
      { method: 'DELETE' },
      true,
    );
  },

  getAdminExams() {
    return requestJson<{ exams: Exam[] }>('/api/exams', {}, true);
  },

  getExamById(examId: string, asAdmin = false) {
    return requestJson<{ exam: Exam }>(`/api/exams/${examId}`, {}, asAdmin);
  },

  createExam(payload: Partial<Exam>) {
    return requestJson<{ exam: Exam }>(
      '/api/exams',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true,
    );
  },

  importExamPackagesTsv(packages: Array<Partial<Exam>>) {
    return requestJson<{ createdCount: number; exams: Exam[] }>(
      '/api/exams/import-tsv',
      {
        method: 'POST',
        body: JSON.stringify({ packages }),
      },
      true,
    );
  },

  updateExam(examId: string, payload: Partial<Exam>) {
    return requestJson<{ exam: Exam }>(
      `/api/exams/${examId}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
      true,
    );
  },

  deleteExam(examId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/exams/${examId}`,
      { method: 'DELETE' },
      true,
    );
  },

  importQuestions(
    examId: string,
    questions: Question[],
    mode: 'append' | 'replace',
  ) {
    return requestJson<{ exam: Exam }>(
      `/api/exams/${examId}/questions/import`,
      {
        method: 'POST',
        body: JSON.stringify({ questions, mode }),
      },
      true,
    );
  },

  startAttempt(payload: {
    examId: string;
    participantNumber: string;
    password: string;
  }) {
    return requestJson<{
      attempt: StudentAttempt;
      exam: Exam;
      resumed?: boolean;
      alreadySubmitted?: boolean;
    }>('/api/attempts/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveAttemptProgress(
    attemptId: string,
    payload: {
      answers: Record<string, OptionKey>;
      doubtfulIds: string[];
      currentQuestionIndex: number;
    },
  ) {
    return requestJson<{ attempt: StudentAttempt }>(
      `/api/attempts/${attemptId}/progress`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  },

  reportTabSwitch(attemptId: string) {
    return requestJson<{
      attempt: StudentAttempt;
      blockTabSwitch?: boolean;
      tabSwitchLimit?: number;
    }>(`/api/attempts/${attemptId}/tab-switch`, { method: 'POST' });
  },

  unblockAttempt(attemptId: string) {
    return requestJson<{ attempt: StudentAttempt }>(
      `/api/attempts/${attemptId}/unblock`,
      { method: 'POST' },
      true,
    );
  },

  forceSubmitAttempt(attemptId: string) {
    return requestJson<{ attempt: StudentAttempt }>(
      `/api/attempts/${attemptId}/force-submit`,
      { method: 'POST' },
      true,
    );
  },

  submitAttempt(
    attemptId: string,
    payload: {
      answers: Record<string, OptionKey>;
      doubtfulIds: string[];
      timedOut?: boolean;
    },
  ) {
    return requestJson<{ attempt: StudentAttempt }>(
      `/api/attempts/${attemptId}/submit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  getAdminAttempts(examId = 'all', status = 'all') {
    const params = new URLSearchParams();
    if (examId !== 'all') params.set('examId', examId);
    if (status !== 'all') params.set('status', status);
    const qs = params.toString();
    return requestJson<{ attempts: StudentAttempt[] }>(
      `/api/attempts${qs ? `?${qs}` : ''}`,
      {},
      true,
    );
  },

  getAttemptDetail(attemptId: string, asAdmin = false) {
    return requestJson<AttemptResultDetail>(
      `/api/attempts/${attemptId}`,
      {},
      asAdmin,
    );
  },

  deleteAttempt(attemptId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/attempts/${attemptId}`,
      { method: 'DELETE' },
      true,
    );
  },

  regradeAttempts(examId = 'all') {
    return requestJson<{ updatedCount: number; attempts: StudentAttempt[] }>(
      '/api/attempts/regrade',
      {
        method: 'POST',
        body: JSON.stringify({ examId }),
      },
      true,
    );
  },

  uploadAttemptSnapshot(
    attemptId: string,
    payload: {
      imageDataUrl?: string;
      trigger: SnapshotTrigger;
      questionIndex: number;
      isDark?: boolean;
    },
  ) {
    return requestJson<{ snapshot: AttemptSnapshot; attempt: StudentAttempt }>(
      `/api/attempts/${attemptId}/snapshots`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  getAttemptSnapshots(attemptId: string) {
    return requestJson<{ snapshots: AttemptSnapshot[] }>(
      `/api/attempts/${attemptId}/snapshots`,
      {},
      true,
    );
  },

  clearExamSnapshots(examId: string) {
    return requestJson<{ ok: boolean; deletedCount: number }>(
      `/api/exams/${examId}/snapshots`,
      { method: 'DELETE' },
      true,
    );
  },
};

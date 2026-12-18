export type OptionKey = 'A' | 'B' | 'C' | 'D';

export interface QuestionOption {
  key: OptionKey;
  text: string;
  html?: string;
}

export interface Question {
  id: string;
  number: number;
  prompt: string;
  promptHtml?: string;
  options: QuestionOption[];
  correctOption?: OptionKey;
  weight: number;
}

export type ExamStatus = 'draft' | 'active' | 'closed';

export type ExamCameraMode = 'off' | 'optional' | 'required';

export type SnapshotTrigger =
  | 'start'
  | 'interval'
  | 'tab_switch'
  | 'split_screen'
  | 'camera_dark'
  | 'camera_lost'
  | 'submit';

export interface AttemptSnapshot {
  id: string;
  attemptId: string;
  examId: string;
  trigger: SnapshotTrigger;
  capturedAt: string;
  questionIndex: number;
  isDark: boolean;
  hasImage: boolean;
  url?: string;
}

export interface Exam {
  id: string;
  title: string;
  subject: string;
  className: string;
  durationMinutes: number;
  questionCount: number;
  maxScore: number;
  passingScore: number;
  status: ExamStatus;
  shuffleQuestions: boolean;
  cameraMode?: ExamCameraMode;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  createdAt: string;
  questions: Question[];
}

export interface StudentParticipant {
  id: string;
  participantNumber: string;
  password: string;
  fullName: string;
  className: string;
  createdAt: string;
}

export interface AppSettings {
  appName: string;
  schoolName: string;
  logoDataUrl: string;
  accentColor: string;
  blockTabSwitch: boolean;
  tabSwitchLimit: number;
  showScoreToStudent: boolean;
  showReviewToStudent: boolean;
  loginSubtitle: string;
  scheduleDocumentTitle: string;
  signerCity: string;
  signerTitle: string;
  signerName: string;
  signerNip: string;
}

export interface PublicScheduleItem {
  id: string;
  title: string;
  subject: string;
  className: string;
  durationMinutes: number;
  questionCount: number;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
}

export type AttemptStatus = 'in_progress' | 'submitted' | 'timed_out';

export interface StudentAttempt {
  id: string;
  examId: string;
  examTitle: string;
  participantId: string;
  participantNumber: string;
  studentName: string;
  className: string;
  questionOrder: string[];
  answers: Record<string, OptionKey>;
  doubtfulIds: string[];
  currentQuestionIndex: number;
  status: AttemptStatus;
  tabSwitchCount: number;
  snapshotCount?: number;
  cameraWarning?: string | null;
  isBlocked: boolean;
  blockedAt: string | null;
  startedAt: string;
  lastActiveAt: string;
  submittedAt: string | null;
  earnedWeight: number | null;
  totalWeight: number | null;
  score: number | null;
  correctCount: number | null;
  totalQuestions: number;
  passed: boolean | null;
  isConnected: boolean;
}

export interface AttemptResultDetail {
  attempt: StudentAttempt;
  exam: {
    id: string;
    title: string;
    subject: string;
    className: string;
    passingScore: number;
    maxScore: number;
    durationMinutes: number;
  };
  visibility?: {
    showScore: boolean;
    showReview: boolean;
  };
  breakdown: Array<{
    questionId: string;
    number: number;
    prompt: string;
    promptHtml?: string;
    options: QuestionOption[];
    selectedOption: OptionKey | null;
    correctOption: OptionKey;
    isCorrect: boolean;
    weight: number;
  }>;
}

export type ServerWsEvent =
  | {
      type: 'monitor:init';
      attempts: StudentAttempt[];
      exams: Exam[];
      participants: StudentParticipant[];
      settings: AppSettings;
    }
  | {
      type: 'attempt:updated';
      attempt: StudentAttempt;
    }
  | {
      type: 'attempt:submitted';
      attempt: StudentAttempt;
    }
  | {
      type: 'attempt:presence';
      attemptId: string;
      isConnected: boolean;
      lastActiveAt: string;
    }
  | {
      type: 'attempt:deleted';
      attemptId: string;
    }
  | {
      type: 'exam:updated';
      exams: Exam[];
    }
  | {
      type: 'participants:updated';
      participants: StudentParticipant[];
    }
  | {
      type: 'settings:updated';
      settings: AppSettings;
    };

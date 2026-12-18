export function compareClassNames(a: string, b: string): number {
  return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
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

export function formatAttemptDuration(
  startedAt?: string | null,
  endAt?: string | null,
  nowMs: number = Date.now(),
): string {
  if (!startedAt) return '—';
  const startMs = Date.parse(startedAt);
  if (Number.isNaN(startMs)) return '—';

  const endMs = endAt ? Date.parse(endAt) : nowMs;
  if (Number.isNaN(endMs)) return '—';

  const totalSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (hrs > 0) {
    return mins > 0 ? `${hrs} jam ${mins} mnt` : `${hrs} jam`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins} mnt ${secs} dtk` : `${mins} mnt`;
  }
  return `${secs} dtk`;
}


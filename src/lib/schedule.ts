import type { Exam } from '../types/exam';

export type ExamScheduleState = 'open' | 'upcoming' | 'ended';

/**
 * Convert an ISO timestamp string to local `YYYY-MM-DDTHH:mm` for `<input type="datetime-local">`.
 */
export function toDateTimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Convert `<input type="datetime-local">` value to ISO string (or null when empty/invalid).
 */
export function fromDateTimeLocalInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

/**
 * Format an ISO timestamp in clean Indonesian date + 24h time.
 */
export function formatScheduleDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${datePart}, ${timePart}`;
}

/**
 * Format a schedule window cleanly (same-day ranges avoid repeating the date).
 */
export function formatScheduleRange(
  startIso?: string | null,
  endIso?: string | null,
): string {
  const start = startIso ? new Date(startIso) : null;
  const end = endIso ? new Date(endIso) : null;
  const validStart = start && !Number.isNaN(start.getTime()) ? start : null;
  const validEnd = end && !Number.isNaN(end.getTime()) ? end : null;

  if (!validStart && !validEnd) return '';

  const fmtTime = (d: Date) =>
    d.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

  if (validStart && validEnd) {
    const sameDay =
      validStart.getFullYear() === validEnd.getFullYear() &&
      validStart.getMonth() === validEnd.getMonth() &&
      validStart.getDate() === validEnd.getDate();

    if (sameDay) {
      return `${formatScheduleDateTime(startIso)} – ${fmtTime(validEnd)}`;
    }
    return `${formatScheduleDateTime(startIso)} – ${formatScheduleDateTime(endIso)}`;
  }

  if (validStart) {
    return `Mulai ${formatScheduleDateTime(startIso)}`;
  }
  return `Selesai ${formatScheduleDateTime(endIso)}`;
}

export function getExamScheduleState(
  exam: Pick<Exam, 'scheduledStart' | 'scheduledEnd'>,
  nowMs = Date.now(),
): ExamScheduleState {
  if (exam.scheduledStart) {
    const startMs = Date.parse(exam.scheduledStart);
    if (!Number.isNaN(startMs) && nowMs < startMs) {
      return 'upcoming';
    }
  }
  if (exam.scheduledEnd) {
    const endMs = Date.parse(exam.scheduledEnd);
    if (!Number.isNaN(endMs) && nowMs > endMs) {
      return 'ended';
    }
  }
  return 'open';
}

export function formatCountdownToStart(startIso: string, nowMs: number): string {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) return '';
  const diffSec = Math.max(0, Math.ceil((startMs - nowMs) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days} hari ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export function toLocalDateKeyFromMs(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isExamScheduledForDate(
  exam: Pick<Exam, 'scheduledStart' | 'scheduledEnd'>,
  targetDateKey: string,
): boolean {
  const startMs = exam.scheduledStart ? Date.parse(exam.scheduledStart) : Number.NaN;
  const endMs = exam.scheduledEnd ? Date.parse(exam.scheduledEnd) : Number.NaN;
  if (Number.isNaN(startMs) && Number.isNaN(endMs)) return false;
  if (!Number.isNaN(startMs) && Number.isNaN(endMs)) {
    return toLocalDateKeyFromMs(startMs) === targetDateKey;
  }
  if (Number.isNaN(startMs) && !Number.isNaN(endMs)) {
    return toLocalDateKeyFromMs(endMs) === targetDateKey;
  }
  const startKey = toLocalDateKeyFromMs(startMs);
  const endKey = toLocalDateKeyFromMs(endMs);
  return targetDateKey >= startKey && targetDateKey <= endKey;
}

export function formatIndonesianFullDate(ms: number): string {
  return new Date(ms).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatIndonesianClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}


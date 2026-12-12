import type { ExamStatus, OptionKey, Question } from '../types/exam';

// Parse TSV string supporting quoted cells with embedded newlines/tabs (standard Excel/Sheets clipboard format)
export function parseTsvMatrix(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === '\t') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

export interface ParsedTsvQuestionsResult {
  questions: Question[];
  errors: string[];
  warnings: string[];
}

export function parseQuestionsTsv(tsvText: string): ParsedTsvQuestionsResult {
  const rows = parseTsvMatrix(tsvText);
  const questions: Question[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length < 6) {
      // Allow 6-col (Pertanyaan, A, B, C, D, Kunci) or 7-col (No, Pertanyaan, A, B, C, D, Kunci)
      errors.push(
        `Baris ${i + 1}: minimal 6 kolom dipisahkan Tab (PERTANYAAN, A, B, C, D, KUNCI).`,
      );
      continue;
    }

    const first = cols[0];
    const isHeader =
      /NO\s*SOAL|^NO$/i.test(first) ||
      /PERTANYAAN/i.test(first) ||
      /PERTANYAAN/i.test(cols[1] || '');
    if (isHeader) continue;

    // Detect if col[0] is question number (7+ cols) or prompt (6 cols)
    const hasNoCol = cols.length >= 7 && /^\d+$/.test(first.replace(/[^\d]/g, ''));
    const offset = hasNoCol ? 1 : 0;

    const num = hasNoCol
      ? Number(first.replace(/[^\d]/g, '')) || questions.length + 1
      : questions.length + 1;

    const prompt = (cols[offset] || '').trim();
    const optA = (cols[offset + 1] || '').trim();
    const optB = (cols[offset + 2] || '').trim();
    const optC = (cols[offset + 3] || '').trim();
    const optD = (cols[offset + 4] || '').trim();
    const rawKey = (cols[offset + 5] || '').trim().toUpperCase();
    const rawWeight = cols[offset + 6] ? Number(cols[offset + 6]) : 1;

    if (!prompt) {
      errors.push(`Baris ${i + 1}: teks pertanyaan kosong.`);
      continue;
    }

    let correctOption: OptionKey = 'A';
    const keyMatch = rawKey.match(/[A-D]/);
    if (keyMatch) {
      correctOption = keyMatch[0] as OptionKey;
    } else {
      warnings.push(
        `Soal #${num}: kunci "${rawKey}" tidak valid, otomatis disetel ke A.`,
      );
    }

    questions.push({
      id: `tsv-${Date.now().toString(36)}-${questions.length + 1}`,
      number: num,
      prompt,
      promptHtml: `<p>${prompt.replace(/\n/g, '<br/>')}</p>`,
      options: [
        { key: 'A', text: optA || '-' },
        { key: 'B', text: optB || '-' },
        { key: 'C', text: optC || '-' },
        { key: 'D', text: optD || '-' },
      ],
      correctOption,
      weight: rawWeight > 0 ? rawWeight : 1,
    });
  }

  return { questions, errors, warnings };
}

export interface ParsedExamPackageRow {
  title: string;
  subject: string;
  className: string;
  durationMinutes: number;
  questionCount: number;
  maxScore: number;
  passingScore: number;
  status: ExamStatus;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
}

function parseOptionalScheduleCell(raw?: string): string | null {
  const val = (raw || '').trim();
  if (!val || val === '-') return null;
  const normalized = val.includes('T') ? val : val.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function parseExamPackagesTsv(tsvText: string): {
  packages: ParsedExamPackageRow[];
  errors: string[];
} {
  const rows = parseTsvMatrix(tsvText);
  const packages: ParsedExamPackageRow[] = [];
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length < 3) {
      errors.push(
        `Baris ${i + 1}: minimal 3 kolom (Judul Ujian [Tab] Mata Pelajaran [Tab] Kelas).`,
      );
      continue;
    }

    if (/^JUDUL/i.test(cols[0]) || /^MATA\s*PELAJARAN/i.test(cols[1])) {
      continue;
    }

    const title = cols[0].trim();
    const subject = cols[1].trim();
    const className = cols[2].trim();
    const durationMinutes = Number(cols[3]) > 0 ? Number(cols[3]) : 45;
    const questionCount = Number(cols[4]) >= 0 ? Number(cols[4]) : 0;
    const maxScore = Number(cols[5]) > 0 ? Number(cols[5]) : 100;
    const passingScore = Number(cols[6]) >= 0 ? Number(cols[6]) : 75;
    const rawStatus = (cols[7] || 'active').trim().toLowerCase();
    const status: ExamStatus =
      rawStatus === 'draft' || rawStatus === 'draf'
        ? 'draft'
        : rawStatus === 'closed' || rawStatus === 'ditutup'
          ? 'closed'
          : 'active';
    const scheduledStart = parseOptionalScheduleCell(cols[8]);
    const scheduledEnd = parseOptionalScheduleCell(cols[9]);

    if (!title || !subject || !className) {
      errors.push(`Baris ${i + 1}: Judul, Mapel, dan Kelas tidak boleh kosong.`);
      continue;
    }

    if (
      scheduledStart &&
      scheduledEnd &&
      Date.parse(scheduledEnd) <= Date.parse(scheduledStart)
    ) {
      errors.push(
        `Baris ${i + 1}: Jadwal selesai harus lebih akhir dari jadwal mulai.`,
      );
      continue;
    }

    packages.push({
      title,
      subject,
      className,
      durationMinutes,
      questionCount,
      maxScore,
      passingScore,
      status,
      scheduledStart,
      scheduledEnd,
    });
  }

  return { packages, errors };
}

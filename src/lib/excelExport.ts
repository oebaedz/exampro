import * as XLSX from 'xlsx';
import type { StudentAttempt, StudentParticipant } from '../types/exam';
import { formatAttemptDuration } from './examUtils';

export function exportAttemptsToExcel(
  attempts: StudentAttempt[],
  filename = 'Rekap_Nilai_ScolaUjian.xlsx',
) {
  const detailRows = attempts.map((a, idx) => ({
    No: idx + 1,
    'Nomor Peserta': a.participantNumber,
    'Nama Siswa': a.studentName,
    Kelas: a.className,
    'Paket Ujian': a.examTitle,
    Status:
      a.status === 'submitted'
        ? 'Selesai'
        : a.status === 'timed_out'
          ? 'Waktu Habis'
          : 'Mengerjakan',
    Benar: a.correctCount ?? 0,
    'Jumlah Soal': a.totalQuestions,
    'Bobot Diperoleh': a.earnedWeight ?? 0,
    'Total Bobot': a.totalWeight ?? a.totalQuestions,
    'Nilai Akhir': a.score !== null ? Number(a.score.toFixed(1)) : 0,
    'Status KKM': a.passed === null ? 'Proses' : a.passed ? 'Tuntas' : 'Remedial',
    'Pindah Tab': a.tabSwitchCount,
    'Durasi Pengerjaan': a.submittedAt
      ? formatAttemptDuration(a.startedAt, a.submittedAt)
      : '-',
    'Waktu Selesai': a.submittedAt
      ? new Date(a.submittedAt).toLocaleString('id-ID')
      : '-',
  }));

  // Build Class Summary Sheet
  const byClass = new Map<string, StudentAttempt[]>();
  for (const att of attempts) {
    const cls = att.className || 'Tanpa Kelas';
    const list = byClass.get(cls) || [];
    list.push(att);
    byClass.set(cls, list);
  }

  const classSummaryRows = Array.from(byClass.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cls, list]) => {
      const scores = list.map((x) => x.score ?? 0);
      const avg =
        scores.length > 0
          ? Number(
              (scores.reduce((acc, s) => acc + s, 0) / scores.length).toFixed(1),
            )
          : 0;
      const max = scores.length > 0 ? Number(Math.max(...scores).toFixed(1)) : 0;
      const min = scores.length > 0 ? Number(Math.min(...scores).toFixed(1)) : 0;
      const passedCount = list.filter((x) => x.passed).length;
      const passRate =
        list.length > 0 ? `${Math.round((passedCount / list.length) * 100)}%` : '0%';
      return {
        Kelas: cls,
        'Jumlah Peserta': list.length,
        'Rata-Rata Nilai': avg,
        'Nilai Tertinggi': max,
        'Nilai Terendah': min,
        'Lulus KKM': passedCount,
        'Persentase Tuntas': passRate,
      };
    });

  const wb = XLSX.utils.book_new();

  const detailSheet = XLSX.utils.json_to_sheet(detailRows);
  detailSheet['!cols'] = [
    { wch: 5 },
    { wch: 16 },
    { wch: 26 },
    { wch: 10 },
    { wch: 36 },
    { wch: 14 },
    { wch: 8 },
    { wch: 12 },
    { wch: 15 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 11 },
    { wch: 18 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, detailSheet, 'Rekap Nilai');

  if (classSummaryRows.length > 0) {
    const summarySheet = XLSX.utils.json_to_sheet(classSummaryRows);
    summarySheet['!cols'] = [
      { wch: 14 },
      { wch: 16 },
      { wch: 16 },
      { wch: 16 },
      { wch: 16 },
      { wch: 12 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan Kelas');
  }

  XLSX.writeFile(wb, filename);
}

export function downloadParticipantsTemplateExcel() {
  const sample = [
    {
      'Nomor Peserta': '2026-8A-001',
      Password: '123456',
      'Nama Lengkap': 'Alya Putri Ramadhani',
      Kelas: '8A',
    },
    {
      'Nomor Peserta': '2026-8A-002',
      Password: '123456',
      'Nama Lengkap': 'Bima Pratama',
      Kelas: '8A',
    },
    {
      'Nomor Peserta': '2026-8B-001',
      Password: '123456',
      'Nama Lengkap': 'Citra Lestari',
      Kelas: '8B',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sample);
  ws['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 28 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Daftar Peserta');
  XLSX.writeFile(wb, 'Template_Peserta_ScolaUjian.xlsx');
}

export async function parseParticipantsFromExcel(
  file: File,
): Promise<Array<Omit<StudentParticipant, 'id' | 'createdAt'>>> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File Excel kosong.');
  }
  const sheet = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
  });

  const parsed: Array<Omit<StudentParticipant, 'id' | 'createdAt'>> = [];

  for (const row of rows) {
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      normalized[k.trim().toLowerCase()] = String(v ?? '').trim();
    }

    const participantNumber =
      normalized['nomor peserta'] ||
      normalized['no peserta'] ||
      normalized['username'] ||
      normalized['nisn'] ||
      '';
    const password = normalized['password'] || normalized['pin'] || '123456';
    const fullName =
      normalized['nama lengkap'] ||
      normalized['nama'] ||
      normalized['nama siswa'] ||
      '';
    const className = normalized['kelas'] || normalized['class'] || '';

    if (participantNumber && fullName && className) {
      parsed.push({
        participantNumber,
        password,
        fullName,
        className,
      });
    }
  }

  if (parsed.length === 0) {
    throw new Error(
      'Tidak ada data peserta yang valid. Pastikan kolom bernama: Nomor Peserta, Password, Nama Lengkap, Kelas.',
    );
  }

  return parsed;
}

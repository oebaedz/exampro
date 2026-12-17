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

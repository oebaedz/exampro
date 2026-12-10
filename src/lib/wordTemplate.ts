import mammoth from 'mammoth';
import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { OptionKey, Question, QuestionOption } from '../types/exam';
import { sanitizeQuestionHtml } from './sanitizeHtml';

export interface ParsedWordResult {
  questions: Question[];
  warnings: string[];
  errors: string[];
  formatDetected: 'table-7col' | 'text-fallback' | 'none';
}

function getDirectTableRows(table: HTMLTableElement): HTMLTableRowElement[] {
  const rows: HTMLTableRowElement[] = [];
  for (const child of Array.from(table.children)) {
    const tag = child.tagName.toUpperCase();
    if (tag === 'TR') {
      rows.push(child as HTMLTableRowElement);
    } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
      for (const tr of Array.from(child.children)) {
        if (tr.tagName.toUpperCase() === 'TR') {
          rows.push(tr as HTMLTableRowElement);
        }
      }
    }
  }
  return rows;
}

function getDirectRowCells(row: HTMLTableRowElement): HTMLTableCellElement[] {
  return Array.from(row.children).filter((c) => {
    const tag = c.tagName.toUpperCase();
    return tag === 'TD' || tag === 'TH';
  }) as HTMLTableCellElement[];
}

function cellToPlainText(cell: HTMLElement): string {
  return (cell.textContent || '').replace(/\s+/g, ' ').trim();
}

function cellToSanitizedHtml(cell: HTMLElement): string {
  return sanitizeQuestionHtml(cell.innerHTML);
}

function hasRichMedia(html: string): boolean {
  return /<(img|table)\b/i.test(html);
}

async function compressDataUrlImage(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:image/') || dataUrl.startsWith('data:image/svg')) {
    return dataUrl;
  }
  // Skip compression if already tiny (< 80 KB)
  if (dataUrl.length < 80_000) {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 960;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/webp', 0.82);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function compressImagesInHtml(html: string): Promise<string> {
  if (!html || !html.includes('<img')) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imgs = Array.from(doc.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute('src') || '';
      if (src.startsWith('data:image/')) {
        const nextSrc = await compressDataUrlImage(src);
        img.setAttribute('src', nextSrc);
      }
    }),
  );
  return doc.body.innerHTML;
}

function parse7ColumnHtmlTables(html: string): ParsedWordResult {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const allTables = Array.from(doc.querySelectorAll('table')).filter(
    (tbl) => !tbl.parentElement?.closest('table'),
  );

  const questions: Question[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  for (const table of allTables) {
    const rows = getDirectTableRows(table as HTMLTableElement);
    if (rows.length === 0) continue;

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const cells = getDirectRowCells(rows[rIdx]);
      if (cells.length < 6) continue;

      const col0Text = cellToPlainText(cells[0]);
      const col1Text = cellToPlainText(cells[1]);

      const isHeader =
        /NO\s*SOAL|^NO$/i.test(col0Text) || /PERTANYAAN/i.test(col1Text);
      if (isHeader) continue;

      const noNum = Number(col0Text.replace(/[^\d]/g, '')) || questions.length + 1;
      const promptPlain = col1Text;
      const promptHtmlRaw = cellToSanitizedHtml(cells[1]);

      if (!promptPlain && !hasRichMedia(promptHtmlRaw)) {
        errors.push(`Baris soal #${noNum} memiliki kolom PERTANYAAN kosong.`);
        continue;
      }

      const optionKeys: OptionKey[] = ['A', 'B', 'C', 'D'];
      const options: QuestionOption[] = [];

      for (let i = 0; i < 4; i++) {
        const cell = cells[2 + i];
        if (!cell) continue;
        const optText = cellToPlainText(cell);
        const optHtml = cellToSanitizedHtml(cell);
        options.push({
          key: optionKeys[i],
          text: optText || (hasRichMedia(optHtml) ? `Pilihan ${optionKeys[i]}` : ''),
          ...(hasRichMedia(optHtml) ? { html: optHtml } : {}),
        });
      }

      if (options.some((o) => !o.text && !o.html)) {
        warnings.push(`Soal #${noNum} memiliki opsi jawaban yang kosong.`);
      }

      const rawKey = cells[6] ? cellToPlainText(cells[6]).toUpperCase() : '';
      const keyMatch = rawKey.match(/[A-D]/);
      let correctOption: OptionKey = 'A';
      if (keyMatch) {
        correctOption = keyMatch[0] as OptionKey;
      } else {
        warnings.push(
          `Soal #${noNum} kolom KUNCI tidak terbaca ("${rawKey}"), otomatis disetel ke A.`,
        );
      }

      questions.push({
        id: `imp-${Date.now().toString(36)}-${questions.length + 1}`,
        number: noNum,
        prompt: promptPlain || `Soal #${noNum}`,
        promptHtml: promptHtmlRaw || undefined,
        options,
        correctOption,
        weight: 1,
      });
    }
  }

  return {
    questions,
    warnings,
    errors,
    formatDetected: questions.length > 0 ? 'table-7col' : 'none',
  };
}

function parsePlainTextFallback(rawText: string): ParsedWordResult {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const questions: Question[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  const qStartRe = /^(?:SOAL\s*)?(?:\[?(\d+)\]?[.)])\s+(.+)$/i;
  const optRe = /^([A-D])[.)\]:\s]\s*(.+)$/i;
  const keyRe = /^(?:KUNCI(?:\s+JAWABAN)?|JAWABAN)\s*[:=]\s*([A-D])\b/i;

  let current: {
    number: number;
    promptLines: string[];
    options: QuestionOption[];
    correctOption?: OptionKey;
  } | null = null;

  const flush = () => {
    if (!current) return;
    const prompt = current.promptLines.join(' ').trim();
    if (prompt && current.options.length >= 2) {
      questions.push({
        id: `imp-${Date.now().toString(36)}-${questions.length + 1}`,
        number: current.number,
        prompt,
        options: current.options,
        correctOption: current.correctOption || 'A',
        weight: 1,
      });
    }
    current = null;
  };

  for (const line of lines) {
    const km = line.match(keyRe);
    if (km && current) {
      current.correctOption = km[1].toUpperCase() as OptionKey;
      continue;
    }
    const om = line.match(optRe);
    if (om && current) {
      current.options.push({
        key: om[1].toUpperCase() as OptionKey,
        text: om[2].trim(),
      });
      continue;
    }
    const qm = line.match(qStartRe);
    if (qm) {
      flush();
      current = {
        number: Number(qm[1]) || questions.length + 1,
        promptLines: [qm[2].trim()],
        options: [],
      };
      continue;
    }
    if (current && current.options.length === 0) {
      current.promptLines.push(line);
    }
  }
  flush();

  if (questions.length === 0) {
    errors.push(
      'Tidak ditemukan tabel 7 kolom (NO SOAL | PERTANYAAN | A | B | C | D | KUNCI) maupun format soal bernomor.',
    );
  }

  return {
    questions,
    warnings,
    errors,
    formatDetected: questions.length > 0 ? 'text-fallback' : 'none',
  };
}

export async function parseWordQuestionsFromFile(
  file: File,
): Promise<ParsedWordResult> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.docx')) {
    throw new Error('Format file harus berupa dokumen Microsoft Word (.docx).');
  }

  const arrayBuffer = await file.arrayBuffer();
  const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
  const compressedHtml = await compressImagesInHtml(htmlResult.value);
  const tableParsed = parse7ColumnHtmlTables(compressedHtml);

  if (tableParsed.questions.length > 0) {
    return tableParsed;
  }

  const textResult = await mammoth.extractRawText({ arrayBuffer });
  return parsePlainTextFallback(textResult.value);
}

const cellBorders = {
  top: { style: BorderStyle.SINGLE, size: 6, color: '334155' },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: '334155' },
  left: { style: BorderStyle.SINGLE, size: 6, color: '334155' },
  right: { style: BorderStyle.SINGLE, size: 6, color: '334155' },
};

function makeCell(content: (Paragraph | Table)[], widthPct?: number, bold = false) {
  return new TableCell({
    borders: cellBorders,
    width: widthPct
      ? { size: widthPct, type: WidthType.PERCENTAGE }
      : undefined,
    children: content.map((item) => {
      if (item instanceof Paragraph && bold) return item;
      return item;
    }),
  });
}

function p(text: string, bold = false) {
  return new Paragraph({
    children: [new TextRun({ text, bold, size: 20 })],
  });
}

export async function downloadWordTemplate() {
  const nestedDataTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          makeCell([p('7A', true)]),
          makeCell([p('89')]),
          makeCell([p('88')]),
        ],
      }),
      new TableRow({
        children: [
          makeCell([p('7B', true)]),
          makeCell([p('87')]),
          makeCell([p('78')]),
        ],
      }),
    ],
  });

  const mainTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          makeCell([p('NO SOAL', true)], 7),
          makeCell([p('PERTANYAAN', true)], 35),
          makeCell([p('A', true)], 13),
          makeCell([p('B', true)], 13),
          makeCell([p('C', true)], 13),
          makeCell([p('D', true)], 13),
          makeCell([p('KUNCI', true)], 6),
        ],
      }),
      new TableRow({
        children: [
          makeCell([p('1')]),
          makeCell([p('Tujuan teks laporan hasil observasi adalah ....')]),
          makeCell([p('mengajak pembaca membeli suatu produk')]),
          makeCell([p('menceritakan pengalaman pribadi secara imajinatif')]),
          makeCell([p('memerintahkan pembaca mengikuti langkah tertentu')]),
          makeCell([
            p(
              'menyampaikan hasil pengamatan terhadap suatu objek secara objektif dan sistematis',
            ),
          ]),
          makeCell([p('D', true)]),
        ],
      }),
      new TableRow({
        children: [
          makeCell([p('2')]),
          makeCell([
            p('Perhatikan tabel nilai berikut, lalu jawab pertanyaannya!'),
            nestedDataTable,
            p('Kelas manakah yang memiliki nilai rata-rata lebih tinggi?'),
          ]),
          makeCell([p('Kelas 7A')]),
          makeCell([p('Kelas 7B')]),
          makeCell([p('Keduanya sama')]),
          makeCell([p('Tidak dapat ditentukan')]),
          makeCell([p('A', true)]),
        ],
      }),
      new TableRow({
        children: [
          makeCell([p('3')]),
          makeCell([
            p(
              'Perhatikan gambar iklan berikut! (Tempelkan gambar/poster Anda langsung di dalam sel kolom PERTANYAAN ini di Microsoft Word).',
            ),
            p('Unsur apakah yang ditunjukkan oleh iklan tersebut?'),
          ]),
          makeCell([p('informasi keunggulan produk')]),
          makeCell([p('nama produk')]),
          makeCell([p('ajakan membeli')]),
          makeCell([p('ilustrasi gambar')]),
          makeCell([p('A', true)]),
        ],
      }),
    ],
  });

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            text: 'TEMPLATE SOAL PILIHAN GANDA SCOLAUJIAN (FORMAT TABEL 7 KOLOM)',
            heading: HeadingLevel.HEADING_2,
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: 'Petunjuk: Isi baris pada tabel di bawah (NO SOAL, PERTANYAAN, A, B, C, D, KUNCI). Anda dapat menyisipkan gambar maupun tabel data langsung di dalam sel kolom PERTANYAAN.',
                italics: true,
                size: 19,
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          mainTable,
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Template_Soal_Tabel_ScolaUjian.docx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

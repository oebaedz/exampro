const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'SUP',
  'SUB',
  'UL',
  'OL',
  'LI',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'IMG',
  'SPAN',
  'DIV',
]);

export function sanitizeQuestionHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof DOMParser === 'undefined') {
    return rawHtml.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  }

  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');

  const cleanNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT') {
      return null;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      for (const child of Array.from(el.childNodes)) {
        const cleaned = cleanNode(child);
        if (cleaned) frag.appendChild(cleaned);
      }
      return frag;
    }

    const cleanEl = document.createElement(tag.toLowerCase());

    if (tag === 'IMG') {
      const src = el.getAttribute('src') || '';
      if (
        src.startsWith('data:image/') ||
        src.startsWith('/') ||
        src.startsWith('https://') ||
        src.startsWith('http://')
      ) {
        cleanEl.setAttribute('src', src);
      } else {
        return null;
      }
      cleanEl.setAttribute('alt', el.getAttribute('alt') || 'Gambar ilustrasi soal');
      cleanEl.setAttribute('referrerpolicy', 'no-referrer');
    } else if (tag === 'TD' || tag === 'TH') {
      const colspan = el.getAttribute('colspan');
      const rowspan = el.getAttribute('rowspan');
      if (colspan && /^\d+$/.test(colspan)) cleanEl.setAttribute('colspan', colspan);
      if (rowspan && /^\d+$/.test(rowspan)) cleanEl.setAttribute('rowspan', rowspan);
    }

    for (const child of Array.from(el.childNodes)) {
      const cleaned = cleanNode(child);
      if (cleaned) cleanEl.appendChild(cleaned);
    }

    return cleanEl;
  };

  const wrapper = document.createElement('div');
  for (const child of Array.from(doc.body.childNodes)) {
    const cleaned = cleanNode(child);
    if (cleaned) wrapper.appendChild(cleaned);
  }

  return wrapper.innerHTML.trim();
}

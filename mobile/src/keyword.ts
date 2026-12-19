// Bộ lọc từ khóa — cùng luật với máy chủ (webapp/lib/keyword.js), dùng cho ô "Kiểm thử từ khóa".
// Viết không dùng biểu thức \p{…} để chạy được trên mọi bản bộ máy JavaScript của iOS.
//
// Mỗi dòng (hoặc ngăn bằng dấu phẩy / chấm phẩy) là một luật. Trong một luật, dấu "+"
// yêu cầu TẤT CẢ các cụm cùng xuất hiện. So khớp nguyên từ. Từ khóa gõ không dấu khớp cả
// tin có dấu lẫn không dấu; từ khóa gõ có dấu chỉ khớp đúng dấu đó.

export type MatchKind = 'NONE' | 'ACCEPT' | 'SCHEDULED' | 'EXCLUDED';
export interface MatchResult {
  kind: MatchKind;
  rule: string;
}

const COMBINING_MARKS = /[\u0300-\u036f]/g; // đủ cho mọi dấu tiếng Việt sau khi tách NFD

function nfc(s: string): string {
  return typeof s.normalize === 'function' ? s.normalize('NFC') : s;
}

function isWordChar(c: string | undefined): boolean {
  if (!c) return false;
  return (c >= '0' && c <= '9') || c.toLowerCase() !== c.toUpperCase();
}

export function parseRules(raw: string): string[][] {
  return String(raw || '')
    .split(/[\n,;]/)
    .map((rule) => rule.split('+').map((t) => t.trim()).filter(Boolean))
    .filter((rule) => rule.length > 0);
}

function accented(s: string): string {
  return nfc(String(s)).toLowerCase().replace(/\s+/g, ' ').trim();
}

function plain(acc: string): string {
  const decomposed = typeof acc.normalize === 'function' ? acc.normalize('NFD') : acc;
  return decomposed.replace(COMBINING_MARKS, '').replace(/đ/g, 'd');
}

function hasWord(text: string, term: string): boolean {
  if (!term) return false;
  let from = 0;
  for (;;) {
    const i = text.indexOf(term, from);
    if (i < 0) return false;
    const end = i + term.length;
    if (!isWordChar(text[i - 1]) && !isWordChar(text[end])) return true;
    from = i + 1;
  }
}

function firstMatch(text: { accented: string; plain: string }, rules: string[][]): string | null {
  for (const rule of rules) {
    const all = rule.every((term) => {
      const a = accented(term);
      const p = plain(a);
      return p === a ? hasWord(text.plain, p) : hasWord(text.accented, a);
    });
    if (all) return rule.join(' + ');
  }
  return null;
}

export function evaluate(message: string, accept: string, scheduled: string, exclude: string): MatchResult {
  const acc = accented(message);
  const text = { accented: acc, plain: plain(acc) };
  let hit: MatchResult;
  const sched = firstMatch(text, parseRules(scheduled));
  if (sched !== null) {
    hit = { kind: 'SCHEDULED', rule: sched };
  } else {
    const acceptRule = firstMatch(text, parseRules(accept));
    if (acceptRule === null) return { kind: 'NONE', rule: '' };
    hit = { kind: 'ACCEPT', rule: acceptRule };
  }
  const blocked = firstMatch(text, parseRules(exclude));
  return blocked !== null ? { kind: 'EXCLUDED', rule: blocked } : hit;
}

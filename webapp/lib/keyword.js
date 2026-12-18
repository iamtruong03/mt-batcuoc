/*
 * Bộ lọc từ khóa — cùng luật với ứng dụng (KeywordEngine.kt).
 *
 * Mỗi dòng (hoặc ngăn bằng dấu phẩy / chấm phẩy) là một luật.
 * Trong một luật, dấu "+" yêu cầu TẤT CẢ các cụm cùng xuất hiện.
 * So khớp nguyên từ. Từ khóa gõ không dấu khớp cả tin có dấu lẫn không dấu;
 * từ khóa gõ có dấu chỉ khớp đúng dấu đó.
 */
(function (root) {
  'use strict';

  var MARKS = /\p{Mn}+/gu;
  var WORD_CHAR = /[\p{L}\p{N}]/u;

  function parseRules(raw) {
    return String(raw || '')
      .split(/[\n,;]/)
      .map(function (rule) {
        return rule.split('+').map(function (t) { return t.trim(); }).filter(Boolean);
      })
      .filter(function (rule) { return rule.length > 0; });
  }

  function accented(s) {
    return String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function plain(acc) {
    return acc.normalize('NFD').replace(MARKS, '').replace(/đ/g, 'd');
  }

  function hasWord(text, term) {
    if (!term) return false;
    var from = 0;
    for (;;) {
      var i = text.indexOf(term, from);
      if (i < 0) return false;
      var end = i + term.length;
      var leftOk = i === 0 || !WORD_CHAR.test(text[i - 1]);
      var rightOk = end === text.length || !WORD_CHAR.test(text[end]);
      if (leftOk && rightOk) return true;
      from = i + 1;
    }
  }

  function firstMatch(text, rules) {
    for (var r = 0; r < rules.length; r++) {
      var all = rules[r].every(function (term) {
        var a = accented(term);
        var p = plain(a);
        return p === a ? hasWord(text.plain, p) : hasWord(text.accented, a);
      });
      if (all) return rules[r].join(' + ');
    }
    return null;
  }

  /** @returns {{kind: 'NONE'|'ACCEPT'|'SCHEDULED'|'EXCLUDED', rule: string}} */
  function evaluate(message, accept, scheduled, exclude) {
    var acc = accented(message);
    var text = { accented: acc, plain: plain(acc) };
    var hit;
    var rule = firstMatch(text, parseRules(scheduled));
    if (rule !== null) hit = { kind: 'SCHEDULED', rule: rule };
    else {
      rule = firstMatch(text, parseRules(accept));
      if (rule === null) return { kind: 'NONE', rule: '' };
      hit = { kind: 'ACCEPT', rule: rule };
    }
    var blocked = firstMatch(text, parseRules(exclude));
    return blocked !== null ? { kind: 'EXCLUDED', rule: blocked } : hit;
  }

  var api = { parseRules: parseRules, evaluate: evaluate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KeywordEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Chạy: node web/js/keyword.test.js
const assert = require('node:assert/strict');
const { evaluate } = require('./keyword.js');

const kind = (msg, { accept = '', scheduled = '', exclude = '' } = {}) =>
  evaluate(msg, accept, scheduled, exclude).kind;

assert.equal(kind('Cần xe đi Sân Bay ngay', { accept: 'san bay' }), 'ACCEPT');
assert.equal(kind('can xe di san bay', { accept: 'san bay' }), 'ACCEPT');
assert.equal(kind('Cần xe đi sân bay', { accept: 'sân bay' }), 'ACCEPT');
assert.equal(kind('can xe di san bay', { accept: 'sân bay' }), 'NONE');
assert.equal(kind('bán usb giá rẻ', { accept: 'sb' }), 'NONE');
assert.equal(kind('đi SB, 7c', { accept: 'sb' }), 'ACCEPT');
assert.equal(kind('sân bay 7 chỗ đi ngay', { accept: 'san bay + 7 cho' }), 'ACCEPT');
assert.equal(kind('sân bay 4 chỗ đi ngay', { accept: 'san bay + 7 cho' }), 'NONE');
assert.equal(kind('cần xe nội bài', { accept: 'san bay\nnoi bai' }), 'ACCEPT');
assert.equal(kind('cần xe nội bài', { accept: 'san bay, noi bai' }), 'ACCEPT');
assert.equal(kind('sân bay, đã có xe', { accept: 'san bay', exclude: 'da co xe' }), 'EXCLUDED');
assert.equal(kind('đã có xe', { accept: 'san bay', exclude: 'da co xe' }), 'NONE');
assert.equal(kind('5h sáng mai đi sân bay', { accept: 'san bay', scheduled: 'sang mai' }), 'SCHEDULED');
assert.equal(kind('Đón khách Hà Đông', { accept: 'ha dong' }), 'ACCEPT');
assert.equal(kind('bất kỳ', { accept: ' , + \n' }), 'NONE');
assert.equal(evaluate('sb 7 cho', 'sb + 7 cho', '', '').rule, 'sb + 7 cho');

console.log('Tất cả kiểm thử từ khóa đều đạt.');

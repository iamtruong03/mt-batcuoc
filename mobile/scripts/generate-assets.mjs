// Tạo biểu tượng app (assets/icon.png, assets/splash-icon.png) và tiếng chuông (assets/chime.wav).
// Chạy: node scripts/generate-assets.mjs   — không cần thư viện ngoài.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');

// ------------------------------------------------------------ biểu tượng (cùng hình với webapp/public/logo.svg)
const GREEN = [0x0b, 0x6e, 0x4f];
const WHITE = [255, 255, 255];
const ORANGE = [0xf5, 0xa6, 0x23];
// Toạ độ theo khung 64×64 của logo.svg; nét bo tròn đầu.
const SHAPES = [
  { color: WHITE, width: 5.5, points: [[11, 42], [11, 19], [21, 32], [31, 19], [31, 42]] }, // M
  { color: WHITE, width: 5.5, points: [[37, 19], [55, 19]] }, // gạch ngang chữ T
  { color: WHITE, width: 5.5, points: [[46, 19], [46, 42]] }, // thân chữ T
  { color: ORANGE, width: 4, points: [[11, 52], [38, 52]] },
  { color: ORANGE, width: 4, points: [[45, 52], [47, 52]] },
  { color: ORANGE, width: 4, points: [[53, 52], [54, 52]] },
];

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

function colorAt(x, y, background) {
  for (const s of SHAPES) {
    for (let i = 0; i + 1 < s.points.length; i++) {
      if (segDist(x, y, s.points[i], s.points[i + 1]) <= s.width / 2) return s.color;
    }
  }
  return background;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * background: màu nền [r,g,b], hoặc null = nền trong suốt (ảnh RGBA).
 * frame: phần của khung ảnh mà khung 64×64 của logo chiếm (1 = cả ảnh; nhỏ hơn = thu logo vào giữa).
 * mono: vẽ mọi nét màu trắng (biểu tượng đơn sắc / biểu tượng thông báo Android).
 */
function png(size, background, { frame = 1, mono = false } = {}) {
  const SS = 4; // khử răng cưa: 4×4 mẫu mỗi điểm ảnh
  const alpha = background === null;
  const ch = alpha ? 4 : 3;
  const scale = 64 / (size * frame);
  const offset = (size * (1 - frame)) / 2;
  const raw = Buffer.alloc(size * (size * ch + 1));
  for (let py = 0; py < size; py++) {
    const row = py * (size * ch + 1);
    raw[row] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px - offset + (sx + 0.5) / SS) * scale;
          const y = (py - offset + (sy + 0.5) / SS) * scale;
          let c = colorAt(x, y, null);
          if (c && mono) c = WHITE;
          if (c) {
            r += c[0]; g += c[1]; b += c[2]; a += 1;
          } else if (!alpha) {
            r += background[0]; g += background[1]; b += background[2]; a += 1;
          }
        }
      }
      const n = SS * SS, o = row + 1 + px * ch;
      if (alpha) {
        // màu không nhân trước với độ trong suốt
        raw[o] = a ? Math.round(r / a) : 0; raw[o + 1] = a ? Math.round(g / a) : 0; raw[o + 2] = a ? Math.round(b / a) : 0;
        raw[o + 3] = Math.round((255 * a) / n);
      } else {
        raw[o] = Math.round(r / n); raw[o + 1] = Math.round(g / n); raw[o + 2] = Math.round(b / n);
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2; // 8 bit, RGBA hoặc RGB (biểu tượng iOS không được có nền trong suốt)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------ tiếng chuông: ba nốt đi lên, ~0,8 giây
function chimeWav() {
  const RATE = 44100;
  const NOTES = [[880, 0], [1174.66, 0.22], [1567.98, 0.44]];
  const LEN = 0.32;
  const total = Math.ceil((0.44 + LEN + 0.05) * RATE);
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    const t = i / RATE;
    let v = 0;
    for (const [f, start] of NOTES) {
      const dt = t - start;
      if (dt < 0 || dt > LEN) continue;
      const attack = Math.min(1, dt / 0.015);
      const env = attack * Math.exp(-dt * 9);
      const phase = (dt * f) % 1;
      const tri = 4 * Math.abs(phase - 0.5) - 1; // sóng tam giác
      v += 0.55 * env * tri;
    }
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

fs.writeFileSync(path.join(ASSETS, 'icon.png'), png(1024, GREEN));
fs.writeFileSync(path.join(ASSETS, 'splash-icon.png'), png(512, GREEN));
fs.writeFileSync(path.join(ASSETS, 'favicon.png'), png(48, GREEN));
// Android: biểu tượng thích ứng = lớp trước trong suốt + màu nền xanh (app.json). Máy cắt hình theo
// mặt nạ tròn/vuông bo góc, chỉ chắc chắn giữ ~66% ở giữa, nên thu logo vào trong vùng đó.
fs.writeFileSync(path.join(ASSETS, 'android-icon-foreground.png'), png(1024, null, { frame: 0.6 }));
fs.writeFileSync(path.join(ASSETS, 'android-icon-monochrome.png'), png(1024, null, { frame: 0.6, mono: true }));
// Biểu tượng nhỏ trên thanh trạng thái khi có thông báo: phải trắng trên nền trong suốt.
fs.writeFileSync(path.join(ASSETS, 'notification-icon.png'), png(96, null, { frame: 0.95, mono: true }));
fs.writeFileSync(path.join(ASSETS, 'chime.wav'), chimeWav());
console.log('Đã tạo biểu tượng iOS/Android, biểu tượng thông báo và chime.wav trong', ASSETS);

// Tạo bộ ảnh marketing MT BắtCuốc: dựng từng ảnh bằng HTML/CSS rồi chụp bằng Chrome chạy ngầm.
// Chạy:  node marketing/build-images.mjs          (tất cả)
//        node marketing/build-images.mjs 08        (chỉ ảnh có tên bắt đầu bằng 08)
// Sửa giá, số Zalo, tên miền ở CONFIG rồi chạy lại.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ------------------------------------------------------------------ cấu hình
const CONFIG = {
  // Giá đề xuất trong báo cáo đối thủ (reports/Đối thủ app bắt cuốc Zalo.md) — chốt lại trước khi đăng.
  price: { month: '149.000đ', quarter: '399.000đ', year: '1.190.000đ', yearPerMonth: '≈ 99.000đ/tháng', quarterSave: 'Tiết kiệm 48.000đ' },
  trialDays: 7,
  // Để trống thì ảnh không in dòng liên hệ.
  zalo: '', // ví dụ '0912 345 678'
  web: '', // ví dụ 'mtbatcuoc.vn'
};

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'images');
const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

// ------------------------------------------------------------------ thành phần dùng chung
const logo = (size, rx = 14) => `<svg width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" rx="${rx}" fill="#0b6e4f"/><g fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="11,42 11,19 21,32 31,19 31,42"/><path d="M37 19H55M46 19V42"/></g><path d="M11 52H38M45 52H47M53 52H54" stroke="#f5a623" stroke-width="4" stroke-linecap="round"/></svg>`;

const ICON = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6 10.5v3M10 10.5v3"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 013 0V12m0-1.5V4a1.5 1.5 0 013 0v7m0-5.5a1.5 1.5 0 013 0V13c0 4-2.5 7-6.5 7-3 0-4.5-1.5-6-4l-2-3.5a1.5 1.5 0 012.5-1.5L8 13"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  apple: '<path d="M16.5 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.8-.9-3-.8C7 7.4 5.5 8.3 4.7 9.8c-1.7 2.9-.4 7.2 1.2 9.6.8 1.2 1.7 2.4 2.9 2.4 1.2-.1 1.6-.8 3-.8s1.8.8 3 .8c1.3 0 2.1-1.2 2.8-2.4.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.4-.9-2.4-4.1zM14.3 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z" fill="currentColor" stroke="none"/>',
  android: '<path d="M6 10h12v8a1 1 0 01-1 1H7a1 1 0 01-1-1zM6 9a6 5 0 0112 0zM9 6.5h.01M15 6.5h.01M8 4l1.2 2M16 4l-1.2 2M3.5 11v5M20.5 11v5M9.5 19v2.5M14.5 19v2.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  send: '<path d="M21 3L3 10.5l7 2.5 2.5 7L21 3zM10 13l5-5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5M16 4.8a3.5 3.5 0 010 6.4M18.5 14.8c1.8.8 2.8 2.6 3 5.2"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M17 20h4M14 20v.01M20 17v3"/>',
  tag: '<path d="M3 12V4a1 1 0 011-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.5 8-8 9-4.5-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  power: '<path d="M12 3v8M6.5 6.5a8 8 0 1011 0"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 010 7M19.5 5.5a9 9 0 010 13"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
const icon = (name, size = 40, color = 'currentColor', sw = 2) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

const brand = (size = 64, color = '#fff') =>
  `<div class="brand" style="color:${color}">${logo(size)}<span style="font-size:${Math.round(size * 0.56)}px">MT BắtCuốc</span></div>`;

function footer(dark = true) {
  const contact = [CONFIG.zalo && `Zalo ${CONFIG.zalo}`, CONFIG.web].filter(Boolean).join('  ·  ');
  return `<div class="foot ${dark ? 'on-dark' : 'on-light'}">${contact ? `<b>${contact}</b><br>` : ''}Công cụ độc lập, không liên kết với Zalo/VNG</div>`;
}

const notif = ({ title, body, actions = true, time = 'bây giờ', done = false }) => `
  <div class="notif">
    <div class="n-head">${logo(30, 8)}<b>MT BẮTCUỐC</b><span>${time}</span></div>
    <div class="n-title">${title}</div>
    <div class="n-body">${body}</div>
    ${actions ? `<div class="n-actions"><span class="ok">NHẬN CUỐC</span><span>Không nhận</span></div>` : ''}
    ${done ? `<div class="n-done">${icon('check', 26, '#0b6e4f', 3)} Đã nhận cuốc</div>` : ''}
  </div>`;

const phone = (inner, { w = 420, h = 860, time = '14:02', cls = '' } = {}) => `
  <div class="phone ${cls}" style="width:${w}px;height:${h}px">
    <div class="screen">
      <div class="island"></div>
      <div class="status"><b>${time}</b><span>●●● 5G ▮</span></div>
      <div class="lock-time">${time}</div>
      <div class="lock-date">Thứ Hai, 21 tháng 12</div>
      <div class="stack">${inner}</div>
    </div>
  </div>`;

const RIDE = { title: 'Cuốc mới · Xe ghép HN – BG', body: 'Cần xe 7 chỗ Hà Nội đi Bắc Giang 14h, đón Mỹ Đình, 3 khách' };

// ------------------------------------------------------------------ CSS chung
const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden}
body{font-family:'Segoe UI','Helvetica Neue',Arial,sans-serif;color:#14201b;-webkit-font-smoothing:antialiased}
.art{position:relative;width:100vw;height:100vh;overflow:hidden}
.g-dark{background:radial-gradient(120% 90% at 85% 10%,#13895f 0%,#0b6e4f 38%,#063a2a 100%);color:#fff}
.g-light{background:linear-gradient(160deg,#f4f7f5 0%,#e6f3ee 100%)}
.brand{display:flex;align-items:center;gap:16px;font-weight:800;letter-spacing:-.5px}
.brand svg{border-radius:22%;box-shadow:0 6px 18px rgba(0,0,0,.18)}
h1{font-weight:900;letter-spacing:-2px;line-height:1.02}
.accent{color:#f5a623}
.green{color:#0b6e4f}
.sub{font-weight:500;line-height:1.35;opacity:.92}
.pill{display:inline-flex;align-items:center;gap:12px;background:#f5a623;color:#1d1300;font-weight:800;border-radius:999px;box-shadow:0 10px 30px rgba(245,166,35,.35)}
.chip{display:inline-flex;align-items:center;gap:10px;border-radius:999px;font-weight:700}
.foot{position:absolute;left:0;right:0;bottom:34px;text-align:center;font-size:19px;line-height:1.5;opacity:.7}
.foot.on-dark{color:#d9efe6}.foot.on-light{color:#5b6b64}
.foot b{font-size:24px;opacity:1}
/* điện thoại */
.phone{border-radius:64px;background:#0d1110;padding:14px;box-shadow:0 40px 80px rgba(0,0,0,.35),inset 0 0 0 2px #2a302e}
.screen{position:relative;width:100%;height:100%;border-radius:52px;overflow:hidden;background:linear-gradient(170deg,#1f6f55 0%,#0f3d2f 55%,#0a241c 100%);color:#fff}
.island{position:absolute;top:14px;left:50%;transform:translateX(-50%);width:120px;height:34px;border-radius:20px;background:#000}
.status{display:flex;justify-content:space-between;padding:20px 34px 0;font-size:17px}
.status span{font-size:13px;letter-spacing:1px;opacity:.9}
.lock-time{text-align:center;font-size:96px;font-weight:300;margin-top:46px;letter-spacing:-2px}
.lock-date{text-align:center;font-size:20px;opacity:.85;margin-top:-6px}
.stack{position:absolute;left:14px;right:14px;bottom:60px;display:flex;flex-direction:column;gap:12px}
.notif{background:rgba(245,248,246,.94);color:#14201b;border-radius:26px;padding:16px 18px;box-shadow:0 12px 30px rgba(0,0,0,.25)}
.n-head{display:flex;align-items:center;gap:10px;font-size:14px;color:#5b6b64}
.n-head b{letter-spacing:.5px;color:#3c4a44}.n-head span{margin-left:auto}
.n-title{font-size:20px;font-weight:800;margin-top:8px}
.n-body{font-size:18px;line-height:1.3;margin-top:4px;color:#2b3833}
.n-actions{display:flex;gap:10px;margin-top:14px}
.n-actions span{flex:1;text-align:center;padding:12px 0;border-radius:14px;background:#e3ebe7;font-weight:700;font-size:17px;color:#3c4a44}
.n-actions .ok{background:#0b6e4f;color:#fff}
.n-done{display:flex;align-items:center;gap:8px;margin-top:12px;font-weight:800;color:#0b6e4f;font-size:18px}
/* thẻ */
.card{background:#fff;border-radius:28px;box-shadow:0 14px 40px rgba(11,110,79,.12);border:1px solid #dfe7e3}
.ico{display:flex;align-items:center;justify-content:center;border-radius:20px;background:#e6f3ee;color:#0b6e4f;flex:none}
.on-dark-ico{background:rgba(255,255,255,.12);color:#fff}
`;

const page = (w, h, body, extra = '') =>
  `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><style>${CSS}${extra}</style></head><body>${body}</body></html>`;

// ------------------------------------------------------------------ từng ảnh
const IMAGES = [];
const add = (name, w, h, html) => IMAGES.push({ name, w, h, html: page(w, h, html.body, html.css || '') });

// 00 — ảnh đại diện trang / nhóm
add('00-anh-dai-dien', 1000, 1000, {
  css: `.wrap{display:flex;align-items:center;justify-content:center;width:100%;height:100%;background:#0b6e4f}`,
  body: `<div class="wrap">${logo(1000, 0)}</div>`,
});

// 01 — ảnh bìa Facebook (1640×624; giữ nội dung chính ở giữa để không bị cắt trên điện thoại)
add('01-anh-bia-facebook', 1640, 624, {
  css: `.l{position:absolute;left:250px;top:92px;width:760px}
    .l h1{font-size:66px;margin-top:30px}
    .l .sub{font-size:27px;margin-top:22px;max-width:700px}
    .r{position:absolute;right:240px;top:40px;transform:rotate(-6deg)}
    .r .phone{transform:scale(.72);transform-origin:top right}
    .foot{bottom:18px;font-size:16px;left:250px;right:auto;text-align:left}`,
  body: `<div class="art g-dark">
    <div class="l">${brand(58)}
      <h1>Canh cuốc trên máy chủ.<br><span class="accent">Báo về mọi nơi.</span><br>Quản lý cả đội.</h1>
      <p class="sub">Công cụ bắt cuốc trong nhóm Zalo cho tài xế xe ghép, xe tiện chuyến, taxi tuyến tỉnh.</p>
    </div>
    <div class="r">${phone(notif(RIDE))}</div>
    ${footer()}
  </div>`,
});

// 02 — ảnh chính: không mất cuốc
add('02-cuoc-vua-dang-ban-da-nhan', 1080, 1080, {
  css: `.t{position:absolute;left:72px;top:72px;width:600px}
    h1{font-size:84px;margin-top:44px;white-space:nowrap}
    .sub{font-size:31px;margin-top:28px}
    .pill{position:absolute;left:72px;bottom:120px;font-size:30px;padding:22px 34px}
    .ph{position:absolute;right:-30px;top:150px;transform:rotate(7deg)}
    .ph .phone{transform:scale(.9);transform-origin:top left}`,
  body: `<div class="art g-dark">
    <div class="t">${brand(60)}
      <h1>Cuốc vừa đăng.<br><span class="accent">Bạn đã nhận.</span></h1>
      <p class="sub">Canh nhóm Zalo 24/7, lọc đúng tuyến và trả lời “nhận” thay bạn chỉ trong vài giây.</p>
    </div>
    <div class="ph">${phone(notif({ ...RIDE, actions: false, done: true }) + notif({ title: 'Cuốc mới · Taxi Bắc Giang', body: 'Bắc Giang về Nội Bài 5h sáng mai, 2 khách', time: '2 phút trước' }))}</div>
    <div class="pill">${icon('bolt', 30, '#1d1300', 2.4)} Dùng thử miễn phí ${CONFIG.trialDays} ngày</div>
    ${footer()}
  </div>`,
});

// 03 — chạy 24/7 trên máy chủ
const feature = (ic, title, text) => `<div class="f">${`<div class="ico" style="width:84px;height:84px">${icon(ic, 44)}</div>`}<div><b>${title}</b><p>${text}</p></div></div>`;
add('03-tat-man-hinh-van-bat-cuoc', 1080, 1080, {
  css: `.wrap{padding:80px 80px 0}
    h1{font-size:88px;margin-top:46px}
    .badge{position:absolute;right:80px;top:70px;width:230px;height:230px;border-radius:50%;background:#0b6e4f;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 20px 50px rgba(11,110,79,.35)}
    .badge b{font-size:84px;font-weight:900;letter-spacing:-2px;line-height:1}
    .badge span{font-size:22px;font-weight:600;opacity:.9;margin-top:6px}
    .list{margin-top:56px;display:flex;flex-direction:column;gap:26px}
    .f{display:flex;gap:28px;align-items:center;padding:28px 32px}
    .f b{font-size:34px;font-weight:800}.f p{font-size:25px;color:#5b6b64;margin-top:4px;line-height:1.3}`,
  body: `<div class="art g-light"><div class="wrap">
    ${brand(56, '#0b6e4f')}
    <div class="badge"><b>24/7</b><span>trên máy chủ</span></div>
    <h1>Tắt màn hình<br><span class="green">vẫn bắt cuốc</span></h1>
    <div class="list">
      <div class="card">${feature('server', 'Máy chủ canh nhóm thay bạn', 'Điện thoại khóa, hết pin hay mất sóng, hệ thống vẫn chạy.')}</div>
      <div class="card">${feature('battery', 'Không hao pin', 'Không cần giữ app mở, không cần để màn hình sáng.')}</div>
      <div class="card">${feature('shield', 'Không cần quyền Trợ năng', 'Không điều khiển điện thoại, không đụng tới app ngân hàng.')}</div>
    </div></div>${footer(false)}</div>`,
});

// 04 — lọc đúng tuyến
const msg = (text, ok) => `<div class="m ${ok ? 'yes' : 'no'}"><span class="mark">${icon(ok ? 'check' : 'x', 30, '#fff', 3)}</span><p>${text}</p></div>`;
add('04-chi-bao-dung-tuyen', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:76px;margin-top:40px}
    .rules{margin-top:34px;padding:24px 30px}
    .rules .lab{font-size:22px;color:#5b6b64;font-weight:600;display:flex;gap:10px;align-items:center}
    .rules code{display:inline-block;margin:14px 12px 0 0;font:700 32px Consolas,monospace;background:#e6f3ee;color:#084c37;border-radius:14px;padding:10px 18px}
    .msgs{margin-top:26px;display:flex;flex-direction:column;gap:14px}
    .m{display:flex;gap:20px;align-items:center;background:#fff;border-radius:22px;padding:20px 24px;border:1px solid #dfe7e3}
    .m p{font-size:27px;line-height:1.3}
    .mark{width:50px;height:50px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
    .yes .mark{background:#0b6e4f}.no .mark{background:#b9c4bf}
    .no p{color:#8a9892;text-decoration:line-through;text-decoration-color:#c3ccc8}
    .note{font-size:24px;color:#5b6b64;margin-top:22px}`,
  body: `<div class="art g-light"><div class="wrap">
    ${brand(56, '#0b6e4f')}
    <h1>Chỉ báo <span class="green">đúng tuyến</span><br>của bạn</h1>
    <div class="card rules"><div class="lab">${icon('filter', 26, '#5b6b64')} Từ khóa của bạn</div><code>ha noi + bac giang</code><code>HN BG</code></div>
    <div class="msgs">
      ${msg('Cần xe <b>Hà Nội</b> đi <b>Bắc Giang</b> 15h, 2 khách', true)}
      ${msg('Ghép xe Hải Phòng – Hà Nội tối nay', false)}
      ${msg('Xe <b>HN BG</b> 7 chỗ đón Mỹ Đình 16h', true)}
    </div>
    <p class="note">Gõ không dấu vẫn khớp tin có dấu. Dấu “+” bắt buộc các cụm cùng có mặt.</p>
    </div>${footer(false)}</div>`,
});

// 05 — hai chế độ
add('05-nhan-mot-cham-hoac-tu-dong', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:80px;margin-top:44px}
    .cols{display:flex;gap:28px;margin-top:50px}
    .col{flex:1;padding:34px 30px;border-radius:30px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)}
    .col h3{font-size:36px;font-weight:900;display:flex;gap:14px;align-items:center}
    .col p{font-size:24px;line-height:1.35;margin-top:12px;opacity:.9}
    .col .notif{margin-top:26px}
    .chat{margin-top:26px;background:#f2f6f4;border-radius:24px;padding:20px;color:#14201b}
    .bub{background:#fff;border-radius:18px 18px 18px 4px;padding:14px 16px;font-size:19px;line-height:1.3;max-width:92%;box-shadow:0 2px 6px rgba(0,0,0,.06)}
    .bub small{display:block;color:#5b6b64;font-size:15px;margin-bottom:4px}
    .mine{margin:14px 0 0 auto;background:#0b6e4f;color:#fff;border-radius:18px 18px 4px 18px;padding:12px 22px;font-size:22px;font-weight:800;width:max-content}
    .meta{text-align:right;font-size:15px;color:#5b6b64;margin-top:6px}
    .row{display:flex;gap:14px;margin-top:40px;flex-wrap:wrap}
    .row .chip{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);color:#fff;font-size:23px;padding:14px 22px}`,
  body: `<div class="art g-dark"><div class="wrap">
    ${brand(56)}
    <h1>Nhận 1 chạm,<br><span class="accent">hoặc để tự động</span></h1>
    <div class="cols">
      <div class="col"><h3>${icon('hand', 40, '#f5a623')} Hỏi tôi</h3><p>Báo cuốc kèm nút bấm. Bạn quyết định nhận hay không.</p>
        ${notif({ title: 'Cuốc mới · HN – BG', body: '7 chỗ, đón Mỹ Đình 14h' })}</div>
      <div class="col"><h3>${icon('bolt', 40, '#f5a623')} Tự động nhận</h3><p>Khớp tuyến là hệ thống tự trả lời “nhận” vào nhóm sau vài giây.</p>
        <div class="chat"><div class="bub"><small>Nhóm Xe ghép HN – BG</small>Cần xe 7 chỗ Hà Nội đi Bắc Giang 14h</div><div class="mine">nhận</div><div class="meta">Tự động · sau 2 giây</div></div></div>
    </div>
    <div class="row"><span class="chip">${icon('clock', 26, '#f5a623')} Tự chọn độ trễ trả lời</span><span class="chip">${icon('power', 26, '#f5a623')} Đổi chế độ bất cứ lúc nào</span></div>
    </div>${footer()}</div>`,
});

// 06 — báo mọi nơi
const tile = (ic, title, text) => `<div class="tile card"><div class="ico" style="width:72px;height:72px">${icon(ic, 40)}</div><b>${title}</b><p>${text}</p></div>`;
add('06-bao-cuoc-ve-moi-noi', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:84px;margin-top:40px}
    .sub{font-size:29px;color:#3c4a44;margin-top:14px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:34px}
    .tile{padding:24px 28px;display:flex;flex-direction:column;gap:6px}
    .tile b{font-size:32px;font-weight:800;margin-top:10px}.tile p{font-size:23px;color:#5b6b64;line-height:1.3}
    .extra{display:flex;gap:16px;margin-top:24px}
    .chip{background:#0b6e4f;color:#fff;font-size:23px;padding:14px 22px}`,
  body: `<div class="art g-light"><div class="wrap">
    ${brand(56, '#0b6e4f')}
    <h1>Báo cuốc <span class="green">về mọi nơi</span></h1>
    <p class="sub">Kênh này lỡ, kênh kia vẫn báo.</p>
    <div class="grid">
      ${tile('apple', 'App iPhone', 'Thông báo có nút Nhận cuốc ngay trên màn hình khóa')}
      ${tile('android', 'App Android', 'Chuông riêng, rung, hiện cả khi khóa máy')}
      ${tile('globe', 'Trang web', 'Mở trên máy tính, điện thoại, có thông báo đẩy')}
      ${tile('send', 'Telegram', 'Bot báo cuốc kèm nút Nhận / Không nhận')}
    </div>
    <div class="extra"><span class="chip">${icon('volume', 28, '#fff')} Đọc cuốc bằng giọng nói</span><span class="chip">${icon('clock', 28, '#fff')} Lịch sử cuốc</span></div>
    </div>${footer(false)}</div>`,
});

// 07 — đội xe
const row = (name, state, ok, until) => `<tr><td><b>${name}</b></td><td><span class="st ${ok ? 'ok' : 'bad'}">${state}</span></td><td>${until}</td></tr>`;
add('07-quan-ly-ca-doi-xe', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:80px;margin-top:44px}
    .panel{margin-top:44px;padding:10px 0 6px;overflow:hidden}
    .ph{display:flex;align-items:center;justify-content:space-between;padding:18px 30px 14px;border-bottom:1px solid #dfe7e3}
    .ph b{font-size:26px}.ph span{font-size:20px;color:#5b6b64}
    table{width:100%;border-collapse:collapse;font-size:24px}
    th{text-align:left;color:#5b6b64;font-weight:600;font-size:19px;padding:14px 30px 8px}
    td{padding:16px 30px;border-top:1px solid #eef2f0}
    .st{font-size:19px;font-weight:700;padding:6px 14px;border-radius:999px}
    .st.ok{background:#e6f3ee;color:#084c37}.st.bad{background:#fdf0ef;color:#b3261e}
    .pts{display:flex;gap:18px;margin-top:34px}
    .pt{flex:1;display:flex;gap:14px;align-items:center;font-size:23px;font-weight:700;line-height:1.25}`,
  body: `<div class="art g-light"><div class="wrap">
    ${brand(56, '#0b6e4f')}
    <h1>Quản lý <span class="green">cả đội xe</span><br>trên một màn hình</h1>
    <div class="card panel"><div class="ph"><b>Tài khoản tài xế</b><span>Quản trị</span></div>
      <table><tr><th>Tài xế</th><th>Zalo</th><th>Hạn dùng</th></tr>
      ${row('Anh Tuấn', 'Đang bắt cuốc', true, '31/01/2027')}
      ${row('Chị Hoa', 'Đang bắt cuốc', true, '15/02/2027')}
      ${row('Anh Minh', 'Chưa kết nối', false, '10/01/2027')}
      ${row('Anh Đức', 'Đang bắt cuốc', true, '28/02/2027')}</table></div>
    <div class="pts">
      <div class="pt"><div class="ico" style="width:64px;height:64px">${icon('users', 34)}</div>Tài khoản riêng cho từng tài xế</div>
      <div class="pt"><div class="ico" style="width:64px;height:64px">${icon('clock', 34)}</div>Đặt và gia hạn hạn dùng</div>
      <div class="pt"><div class="ico" style="width:64px;height:64px">${icon('tag', 34)}</div>Giá ưu đãi cho đội xe</div>
    </div></div>${footer(false)}</div>`,
});

// 08 — bảng giá
const plan = (name, price, unit, note, hot) => `<div class="plan ${hot ? 'hot' : ''}">${hot ? '<div class="ribbon">Tiết kiệm nhất</div>' : ''}<div class="pn">${name}</div><div class="pp">${price}</div><div class="pu">${unit}</div><div class="pnote">${note}</div></div>`;
add('08-bang-gia', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:84px;margin-top:44px}
    .trial{margin-top:30px;font-size:30px;padding:20px 32px}
    .plans{display:flex;gap:22px;margin-top:50px;align-items:stretch}
    .plan{position:relative;flex:1;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);border-radius:30px;padding:40px 24px 30px;text-align:center}
    .plan.hot{background:#fff;color:#14201b;transform:translateY(-14px);box-shadow:0 26px 60px rgba(0,0,0,.3)}
    .ribbon{position:absolute;top:-20px;left:50%;transform:translateX(-50%);background:#f5a623;color:#1d1300;font-weight:800;font-size:19px;padding:8px 18px;border-radius:999px;white-space:nowrap}
    .pn{font-size:30px;font-weight:700;opacity:.9}
    .pp{font-size:52px;font-weight:900;letter-spacing:-1.5px;margin-top:18px}
    .hot .pp{color:#0b6e4f}
    .pu{font-size:21px;opacity:.75;margin-top:2px}
    .pnote{margin-top:22px;font-size:21px;font-weight:700;color:#f5a623}
    .hot .pnote{color:#8a5a00}
    .terms{margin-top:46px;font-size:24px;opacity:.85;line-height:1.5}`,
  body: `<div class="art g-dark"><div class="wrap">
    ${brand(56)}
    <h1>Giá rõ ràng,<br><span class="accent">dùng thử trước</span></h1>
    <div class="pill trial">${icon('check', 30, '#1d1300', 3)} Miễn phí ${CONFIG.trialDays} ngày, chưa cần trả tiền</div>
    <div class="plans">
      ${plan('1 tháng', CONFIG.price.month, 'mỗi tháng', 'Linh hoạt', false)}
      ${plan('1 năm', CONFIG.price.year, 'mỗi năm', CONFIG.price.yearPerMonth, true)}
      ${plan('3 tháng', CONFIG.price.quarter, 'mỗi 3 tháng', CONFIG.price.quarterSave, false)}
    </div>
    <p class="terms">Đủ tính năng ở mọi gói · Thanh toán chuyển khoản · Không tự gia hạn<br>Đội xe từ 5 tài khoản: liên hệ để có giá riêng</p>
    </div>${footer()}</div>`,
});

// 09 — minh bạch, nói thẳng rủi ro
const trust = (ic, title, text) => `<div class="tr card"><div class="ico" style="width:78px;height:78px">${icon(ic, 42)}</div><div><b>${title}</b><p>${text}</p></div></div>`;
add('09-minh-bach-tu-dau', 1080, 1080, {
  css: `.wrap{padding:80px}
    h1{font-size:84px;margin-top:44px}
    .list{display:flex;flex-direction:column;gap:20px;margin-top:46px}
    .tr{display:flex;gap:26px;align-items:center;padding:26px 30px}
    .tr b{font-size:31px;font-weight:800}.tr p{font-size:23px;color:#5b6b64;margin-top:4px;line-height:1.3}
    .warn{border-color:#f3d19c;background:#fff8ec}.warn .ico{background:#ffefd2;color:#8a5a00}`,
  body: `<div class="art g-light"><div class="wrap">
    ${brand(56, '#0b6e4f')}
    <h1>Minh bạch <span class="green">từ đầu</span></h1>
    <div class="list">
      ${trust('qr', 'Đăng nhập Zalo bằng mã QR', 'Không hỏi, không lưu mật khẩu Zalo của bạn.')}
      ${trust('tag', 'Công khai giá', 'Dùng thử trước, thấy cuốc về rồi mới trả tiền.')}
      ${trust('power', 'Tắt bất cứ lúc nào', 'Một nút để dừng bắt cuốc hoặc đăng xuất Zalo.')}
      <div class="tr card warn"><div class="ico" style="width:78px;height:78px">${icon('shield', 42)}</div><div><b>Nói thẳng rủi ro</b><p>Zalo không hỗ trợ phần mềm bên thứ ba. Nên dùng một tài khoản Zalo phụ để bắt cuốc.</p></div></div>
    </div></div>${footer(false)}</div>`,
});

// 10 — story / TikTok dọc (chừa vùng dưới và mép phải cho nút của ứng dụng)
add('10-story-tiktok-doc', 1080, 1920, {
  css: `.t{position:absolute;left:80px;right:160px;top:150px}
    h1{font-size:120px;margin-top:50px}
    .sub{font-size:40px;margin-top:30px}
    .ph{position:absolute;left:50%;top:760px;transform:translateX(-50%)}
    .ph .stack{bottom:40px}
    .voice{position:absolute;left:50%;top:690px;transform:translateX(-50%);display:flex;gap:14px;align-items:center;background:#fff;color:#0b6e4f;font-weight:800;font-size:30px;padding:18px 30px;border-radius:999px;box-shadow:0 14px 40px rgba(0,0,0,.3);white-space:nowrap;z-index:2}
    .pill{position:absolute;left:50%;transform:translateX(-50%);top:1430px;font-size:40px;padding:26px 40px;white-space:nowrap}
    .foot{bottom:330px}`,
  body: `<div class="art g-dark">
    <div class="t">${brand(70)}
      <h1>Tài xế<br>xe ghép?</h1>
      <p class="sub">Đừng nhìn điện thoại khi lái. <span class="accent">Để MT BắtCuốc canh cuốc và đọc cho bạn nghe.</span></p>
    </div>
    <div class="voice">${icon('volume', 36, '#0b6e4f', 2.4)} “Cuốc mới, Hà Nội đi Bắc Giang…”</div>
    <div class="ph">${phone(notif(RIDE), { w: 460, h: 630 })}</div>
    <div class="pill">${icon('bolt', 40, '#1d1300', 2.4)} Dùng thử miễn phí ${CONFIG.trialDays} ngày</div>
    ${footer()}
  </div>`,
});

// ------------------------------------------------------------------ xuất ảnh
const browser = BROWSERS.find((b) => fs.existsSync(b));
if (!browser) {
  console.error('Không tìm thấy Chrome/Edge để chụp ảnh.');
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mtbc-mkt-'));
const only = process.argv[2];
let n = 0;
for (const img of IMAGES) {
  if (only && !img.name.startsWith(only)) continue;
  const htmlFile = path.join(tmp, img.name + '.html');
  fs.writeFileSync(htmlFile, img.html);
  const out = path.join(OUT, img.name + '.png');
  fs.rmSync(out, { force: true }); // để biết chắc ảnh mới đã được chụp
  const r = spawnSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-first-run', '--no-default-browser-check',
    `--window-size=${img.w},${img.h}`, `--screenshot=${out}`, pathToFileURL(htmlFile).href,
  ], { encoding: 'utf8', timeout: 60_000 });
  if (!fs.existsSync(out)) {
    console.error('Lỗi khi chụp', img.name, r.stderr || r.error);
    process.exitCode = 1;
    continue;
  }
  n++;
  console.log(`✓ ${img.name}.png  ${img.w}×${img.h}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Đã xuất ${n} ảnh vào ${OUT}`);

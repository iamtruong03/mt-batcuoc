(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var state = { status: null, settings: null, groups: {}, rides: [], telegram: null, me: null };
  var ws = null;
  var keywordsDirty = false;
  var KEYWORD_FIELDS = ['accept', 'scheduled', 'exclude', 'replyText', 'scheduledReplyText', 'delayMs'];

  // ------------------------------------------------------------ tiện ích
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function api(method, url, body) {
    return fetch(url, {
      method: method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin'
    }).then(function (res) {
      if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error('Chưa đăng nhập.'); }
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Có lỗi xảy ra (' + res.status + ').');
        return data;
      });
    });
  }

  function banner(text) {
    $('banner').textContent = text || '';
    $('banner').hidden = !text;
  }

  function fail(e) { banner(e.message); }

  // ------------------------------------------------------------ đăng nhập trang
  function showLogin() {
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    $('app-view').hidden = true;
    $('login-view').hidden = false;
    stopAdminRefresh();
    // Điền sẵn tên đăng nhập đã nhớ; mật khẩu do trình quản lý mật khẩu của trình duyệt tự điền.
    var saved = '';
    try { saved = localStorage.getItem('mtbatcuoc.username') || ''; } catch (e) { /* chế độ riêng tư */ }
    if (saved && !$('username').value) $('username').value = saved;
    $(saved ? 'password' : 'username').focus();
  }

  function showApp() {
    $('login-view').hidden = true;
    $('app-view').hidden = false;
    connect();
    initPush();
  }

  $('login-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('login-error').hidden = true;
    var remember = $('remember').checked;
    var username = $('username').value.trim();
    api('POST', '/api/login', { username: username, password: $('password').value, remember: remember }).then(function () {
      try {
        if (remember) localStorage.setItem('mtbatcuoc.username', username);
        else localStorage.removeItem('mtbatcuoc.username');
      } catch (e) { /* chế độ riêng tư */ }
      $('password').value = '';
      showApp();
    }, function (e) {
      $('login-error').textContent = e.message;
      $('login-error').hidden = false;
    });
  });

  $('logout').addEventListener('click', function () {
    // Tắt thông báo đẩy trên thiết bị này trước khi thoát, để người dùng sau không nhận cuốc của tài khoản này.
    var off = swReady ? disablePush().then(function () { setPushUi(false); }).catch(function () {}) : Promise.resolve();
    off.then(function () { return api('POST', '/api/logout'); }).then(showLogin, showLogin);
  });

  // ------------------------------------------------------------ kết nối trực tiếp
  function connect() {
    if (ws) return;
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    ws = new WebSocket(proto + location.host + '/ws');
    ws.onmessage = function (ev) { handle(JSON.parse(ev.data)); };
    ws.onopen = function () { banner(''); };
    ws.onclose = function () {
      ws = null;
      if ($('app-view').hidden) return;
      banner('Mất kết nối tới máy chủ, đang thử lại…');
      // Kiểm tra còn đăng nhập không rồi mới nối lại.
      setTimeout(function () {
        api('GET', '/api/state').then(connect, function () { if (!$('app-view').hidden) setTimeout(connect, 3000); });
      }, 2000);
    };
  }

  function handle(msg) {
    switch (msg.type) {
      case 'state':
        state.status = msg.status; state.settings = msg.settings; state.groups = msg.groups; state.rides = msg.rides;
        state.telegram = msg.telegram;
        state.me = msg.me;
        renderMe();
        renderStatus(); renderSettings(true); renderGroups(); renderRides(); renderTelegram();
        if (askOnLoad) { askRide(askOnLoad); askOnLoad = null; }
        break;
      case 'telegram': state.telegram = msg.telegram; renderTelegram(); break;
      case 'me': state.me = msg.me; renderMe(); break;
      case 'status': state.status = msg.status; renderStatus(); break;
      case 'settings': state.settings = msg.settings; renderSettings(false); break;
      case 'groups': state.groups = msg.groups; renderGroups(); break;
      case 'rides': state.rides = msg.rides; renderRides(); break;
      case 'ride': {
        var i = state.rides.findIndex(function (r) { return r.id === msg.ride.id; });
        if (i >= 0) state.rides[i] = msg.ride; else state.rides.unshift(msg.ride);
        renderRides();
        if (msg.isNew) {
          alertRide(msg.ride);
          if (msg.ride.status === 'pending') askRide(msg.ride.id);
        } else if (askingId === msg.ride.id && msg.ride.status !== 'pending' && $('ride-dialog').open) {
          $('ride-dialog').close(); // đã được xử lý ở nơi khác (thiết bị khác, Telegram…)
        }
        break;
      }
    }
  }

  // ------------------------------------------------------------ trạng thái Zalo
  var STATE_LABEL = {
    logged_out: ['Chưa đăng nhập Zalo', 'bad'],
    qr: ['Chờ quét mã QR', 'warn'],
    scanned: ['Chờ xác nhận trên điện thoại', 'warn'],
    connecting: ['Đang kết nối…', 'warn'],
    connected: ['Đã kết nối Zalo', 'ok'],
    disconnected: ['Mất kết nối Zalo', 'bad']
  };

  function renderStatus() {
    var s = state.status;
    var label = STATE_LABEL[s.state] || [s.state, ''];
    var listening = s.state === 'connected' && state.settings && state.settings.enabled;
    $('pill').textContent = listening ? 'Đang bắt cuốc' : (s.state === 'connected' ? 'Đã kết nối – đang tắt' : label[0]);
    $('pill').className = 'pill ' + (s.state === 'connected' && !listening ? 'warn' : label[1]);

    var text = label[0];
    if (s.account && s.account.name) text += ' — ' + s.account.name;
    if (s.state === 'qr') text = s.qr ? 'Mở Zalo trên điện thoại → quét mã QR bên dưới.' : 'Đang tạo mã QR…';
    if (s.state === 'scanned') text = 'Đã quét' + (s.account ? ' (' + s.account.name + ')' : '') + '. Hãy bấm xác nhận trên điện thoại.';
    if (s.message) text += ' ' + s.message;
    $('zalo-text').textContent = text;

    $('qr').hidden = !(s.state === 'qr' && s.qr);
    if (s.state === 'qr' && s.qr) $('qr').src = 'data:image/png;base64,' + s.qr;

    var busy = s.state === 'qr' || s.state === 'scanned' || s.state === 'connecting';
    $('zalo-login').hidden = s.state === 'connected' || busy;
    $('zalo-reconnect').hidden = s.state !== 'disconnected';
    $('zalo-logout').hidden = s.state === 'logged_out';
    $('zalo-logout').textContent = busy && s.state !== 'connecting' ? 'Hủy' : 'Đăng xuất Zalo';
  }

  $('zalo-login').addEventListener('click', function () { api('POST', '/api/zalo/login').catch(fail); });
  $('zalo-reconnect').addEventListener('click', function () { api('POST', '/api/zalo/reconnect').catch(fail); });
  $('zalo-logout').addEventListener('click', function () {
    if (state.status.state === 'connected' && !confirm('Đăng xuất tài khoản Zalo khỏi hệ thống?')) return;
    api('POST', '/api/zalo/logout').catch(fail);
  });

  // ------------------------------------------------------------ cài đặt
  function renderSettings(force) {
    var s = state.settings;
    ['enabled', 'quote', 'newGroupsEnabled'].forEach(function (k) { $(k).checked = !!s[k]; });
    $('mode-auto').checked = !!s.autoMode;
    $('mode-ask').checked = !s.autoMode;
    // Không ghi đè lên nội dung người dùng đang gõ dở.
    if (force || !keywordsDirty) {
      KEYWORD_FIELDS.forEach(function (k) { $(k).value = s[k]; });
      keywordsDirty = false;
      $('save-note').textContent = '';
    }
    renderStatus();
    renderTest();
  }

  function saveSetting(patch) { return api('PUT', '/api/settings', patch).catch(fail); }

  $('enabled').addEventListener('change', function () { saveSetting({ enabled: this.checked }); });
  $('newGroupsEnabled').addEventListener('change', function () { saveSetting({ newGroupsEnabled: this.checked }); });
  $('quote').addEventListener('change', function () { saveSetting({ quote: this.checked }); });
  $('mode-ask').addEventListener('change', function () { if (this.checked) saveSetting({ autoMode: false }); });
  $('mode-auto').addEventListener('change', function () {
    if (!this.checked) return;
    if (!confirm('Bật tự động nhận? Hệ thống sẽ tự trả lời trong nhóm mỗi khi có tin khớp từ khóa.')) {
      $('mode-ask').checked = true;
      return;
    }
    saveSetting({ autoMode: true });
  });

  KEYWORD_FIELDS.forEach(function (k) {
    $(k).addEventListener('input', function () {
      keywordsDirty = true;
      $('save-note').textContent = 'Có thay đổi chưa lưu';
      renderTest();
    });
  });

  $('save-keywords').addEventListener('click', function () {
    var patch = {};
    KEYWORD_FIELDS.forEach(function (k) { patch[k] = $(k).value; });
    patch.delayMs = Number(patch.delayMs || 0);
    api('PUT', '/api/settings', patch).then(function () {
      keywordsDirty = false;
      $('save-note').textContent = 'Đã lưu';
    }, function (e) { $('save-note').textContent = e.message; });
  });

  // ------------------------------------------------------------ kiểm thử từ khóa
  var VERDICT = {
    ACCEPT: function (r) { return ['accept', 'NHẬN — khớp luật: ' + r.rule]; },
    SCHEDULED: function (r) { return ['accept', 'NHẬN (kèo hẹn giờ) — khớp luật: ' + r.rule]; },
    EXCLUDED: function (r) { return ['excluded', 'BỎ QUA — dính từ loại trừ: ' + r.rule]; },
    NONE: function () { return ['none', 'BỎ QUA — không khớp từ khóa nào']; }
  };

  function renderTest() {
    var box = $('test-results');
    box.textContent = '';
    $('sample').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (line) {
      var r = KeywordEngine.evaluate(line, $('accept').value, $('scheduled').value, $('exclude').value);
      var v = VERDICT[r.kind](r);
      var item = el('div', 'result ' + v[0]);
      item.appendChild(el('p', '', line));
      item.appendChild(el('b', '', v[1]));
      box.appendChild(item);
    });
  }
  $('sample').addEventListener('input', renderTest);

  // ------------------------------------------------------------ nhóm
  function renderGroups() {
    var box = $('groups');
    var q = $('group-search').value.trim().toLowerCase();
    var ids = Object.keys(state.groups).sort(function (a, b) {
      return state.groups[a].name.localeCompare(state.groups[b].name, 'vi');
    });
    var on = ids.filter(function (id) { return state.groups[id].enabled; }).length;
    $('group-summary').textContent = ids.length
      ? 'Đang bật ' + on + '/' + ids.length + ' nhóm.'
      : 'Chưa có nhóm nào. Danh sách sẽ được tải sau khi đăng nhập Zalo.';
    box.textContent = '';
    ids.forEach(function (id) {
      var g = state.groups[id];
      if (q && g.name.toLowerCase().indexOf(q) < 0) return;
      var row = el('label', 'group');
      var cb = el('input');
      cb.type = 'checkbox';
      cb.checked = g.enabled;
      cb.addEventListener('change', function () {
        api('PUT', '/api/groups', { id: id, enabled: cb.checked }).catch(fail);
      });
      row.appendChild(cb);
      row.appendChild(el('span', '', g.name));
      box.appendChild(row);
    });
  }
  $('group-search').addEventListener('input', renderGroups);
  $('groups-on').addEventListener('click', function () { api('PUT', '/api/groups', { enabled: true }).catch(fail); });
  $('groups-off').addEventListener('click', function () { api('PUT', '/api/groups', { enabled: false }).catch(fail); });
  $('groups-refresh').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    api('POST', '/api/groups/refresh').catch(fail).then(function () { btn.disabled = false; });
  });

  // ------------------------------------------------------------ cuốc
  function time(t) {
    return new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit' });
  }

  function renderRides() {
    var box = $('rides');
    box.textContent = '';
    var waiting = 0;
    if (!state.rides.length) box.appendChild(el('p', 'empty', 'Chưa bắt được cuốc nào.'));
    state.rides.forEach(function (r) {
      var card = el('div', 'ride ' + r.status);
      card.appendChild(el('div', 'meta', time(r.time) + ' • ' + r.group + (r.scheduled ? ' • hẹn giờ' : '')));
      card.appendChild(el('div', 'text', (r.sender ? r.sender + ': ' : '') + r.text));
      card.appendChild(el('div', 'rule', 'Luật: ' + r.rule));
      card.appendChild(el('div', 'state', r.statusText));
      if (r.status === 'pending') {
        waiting++;
        var actions = el('div', 'actions');
        var accept = el('button', 'btn big', 'NHẬN CUỐC');
        accept.type = 'button';
        accept.addEventListener('click', function () {
          accept.disabled = true;
          api('POST', '/api/rides/' + r.id + '/accept').catch(fail);
        });
        var skip = el('button', 'btn ghost', 'Không nhận');
        skip.type = 'button';
        skip.addEventListener('click', function () { api('POST', '/api/rides/' + r.id + '/skip').catch(fail); });
        actions.appendChild(accept);
        actions.appendChild(skip);
        card.appendChild(actions);
      }
      box.appendChild(card);
    });
    $('pending-count').textContent = waiting;
    $('pending-count').hidden = !waiting;
    document.title = (waiting ? '(' + waiting + ') ' : '') + 'MT BắtCuốc – Bảng điều khiển';
  }

  $('clear-rides').addEventListener('click', function () {
    if (confirm('Xóa toàn bộ lịch sử cuốc?')) api('DELETE', '/api/rides').catch(fail);
  });

  // ------------------------------------------------------------ hộp hỏi "Nhận cuốc / Không nhận"
  // Hiện khi có cuốc mới đang chờ lúc ứng dụng đang mở, hoặc khi chạm vào thông báo đẩy.
  var askingId = null;
  var askOnLoad = null;
  try {
    askOnLoad = new URLSearchParams(location.search).get('ride');
    if (askOnLoad) history.replaceState(null, '', '/');
  } catch (e) { /* trình duyệt cũ */ }

  function askRide(id) {
    var ride = state.rides.filter(function (r) { return r.id === id; })[0];
    if (!ride || ride.status !== 'pending') return;
    askingId = id;
    $('ride-meta').textContent = 'Cuốc mới • ' + ride.group + (ride.scheduled ? ' • hẹn giờ' : '');
    $('ride-text').textContent = (ride.sender ? ride.sender + ': ' : '') + ride.text;
    $('ride-error').hidden = true;
    $('ride-accept').disabled = false;
    $('ride-skip').disabled = false;
    if (!$('ride-dialog').open) $('ride-dialog').showModal();
  }

  function answerRide(action) {
    $('ride-accept').disabled = true;
    $('ride-skip').disabled = true;
    api('POST', '/api/rides/' + askingId + '/' + action).then(function () {
      $('ride-dialog').close();
    }, function (e) {
      $('ride-error').textContent = e.message;
      $('ride-error').hidden = false;
      $('ride-skip').disabled = false;
    });
  }

  $('ride-accept').addEventListener('click', function () { answerRide('accept'); });
  $('ride-skip').addEventListener('click', function () { answerRide('skip'); });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      if (ev.data && ev.data.type === 'ask-ride') askRide(ev.data.id);
    });
  }

  // ------------------------------------------------------------ chuông, giọng đọc, giữ màn hình sáng (lưu theo trình duyệt)
  // Trình duyệt (nhất là iPhone) chỉ cho phát tiếng SAU một thao tác chạm của người dùng trong lần mở
  // trang đó, nên ta "mở khóa" âm thanh ở lần chạm đầu tiên, và chỉ đọc được khi ứng dụng đang mở.
  var audioCtx = null;
  var audioUnlocked = false;
  var VOICE_HINT = 'Đọc to cuốc mới khi ứng dụng đang mở trên màn hình';

  function pref(key) {
    try { return localStorage.getItem('cuocnhanh.' + key) === '1'; } catch (e) { return false; }
  }

  function voiceNote(text) { $('voice-note').textContent = text || VOICE_HINT; }

  function viVoice() {
    var voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    for (var i = 0; i < voices.length; i++) if (/^vi\b/i.test(voices[i].lang.replace('_', '-'))) return voices[i];
    return null;
  }

  function speak(text, silent) {
    var synth = window.speechSynthesis;
    if (!synth) return false;
    try {
      if (synth.paused) synth.resume();
      var u = new SpeechSynthesisUtterance(text);
      var voice = viVoice();
      if (voice) u.voice = voice;
      u.lang = 'vi-VN';
      u.rate = 1.05;
      if (silent) u.volume = 0;
      synth.speak(u);
      return true;
    } catch (e) { return false; }
  }

  var SOUND_HINT = 'Kêu khi có cuốc mới lúc ứng dụng đang mở';

  function soundNote() {
    var blocked = $('sound').checked && (!audioCtx || audioCtx.state !== 'running');
    $('sound-note').textContent = blocked ? 'Chạm vào màn hình một lần để bật tiếng' : SOUND_HINT;
  }

  /** Tạo/đánh thức bộ phát âm thanh. Trên iPhone chỉ có tác dụng khi gọi từ một thao tác chạm. */
  function ensureAudio() {
    try {
      // iPhone: phát qua kênh "playback" để chuông vẫn kêu khi gạt nút im lặng.
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state !== 'running') audioCtx.resume().then(soundNote, soundNote);
    } catch (e) { /* trình duyệt không hỗ trợ âm thanh */ }
    return audioCtx;
  }

  function beep() {
    var ctx = ensureAudio();
    if (!ctx) return;
    try {
      // Ba nốt đi lên, đủ to và dài để nghe được trong xe.
      [[880, 0], [1175, 0.22], [1568, 0.44]].forEach(function (note) {
        var at = ctx.currentTime + note[1];
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = note[0];
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.9, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.32);
      });
    } catch (e) { /* trình duyệt không hỗ trợ âm thanh */ }
  }

  // Mỗi lần chạm đều thử đánh thức âm thanh: iPhone tạm dừng nó mỗi khi ứng dụng xuống nền,
  // và chỉ tính "thao tác của người dùng" ở lúc nhấc tay (touchend/click), không phải lúc chạm xuống.
  function unlockAudio() {
    ensureAudio();
    if (!audioUnlocked && $('voice').checked) speak(' ', true); // câu rỗng, không tiếng: để trình duyệt cho phép đọc về sau
    audioUnlocked = true;
  }
  ['touchend', 'click', 'keydown'].forEach(function (type) {
    document.addEventListener(type, unlockAudio, { passive: true });
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { if (audioCtx) audioCtx.resume().then(soundNote, soundNote); soundNote(); }
  });

  // --- giữ màn hình sáng: màn hình tắt thì trình duyệt dừng trang, chuông và giọng đọc cũng im
  var wakeLock = null;

  function applyWakeLock() {
    var want = $('awake').checked && document.visibilityState === 'visible';
    if (!want) {
      if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
      return;
    }
    if (wakeLock || !navigator.wakeLock) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      lock.addEventListener('release', function () { if (wakeLock === lock) wakeLock = null; });
    }, function () { /* hệ thống từ chối (pin yếu…) */ });
  }
  document.addEventListener('visibilitychange', applyWakeLock);

  ['sound', 'voice', 'awake'].forEach(function (key) {
    $(key).checked = pref(key);
    $(key).addEventListener('change', function () {
      try { localStorage.setItem('cuocnhanh.' + key, this.checked ? '1' : '0'); } catch (e) { /* chế độ riêng tư */ }
      if (key === 'sound') { if (this.checked) beep(); soundNote(); }
      if (key === 'awake') applyWakeLock();
      if (key === 'voice') {
        if (!this.checked) { voiceNote(); return; }
        if (!window.speechSynthesis) { voiceNote('Trình duyệt này không hỗ trợ đọc bằng giọng nói.'); return; }
        speak('Đã bật đọc cuốc.');
        voiceNote(viVoice() ? '' : 'Thiết bị chưa có giọng tiếng Việt nên có thể đọc sai. Hãy tải giọng tiếng Việt trong cài đặt của máy.');
      }
    });
  });
  if (!navigator.wakeLock) {
    $('awake').disabled = true;
    $('awake-note').textContent = 'Trình duyệt này không hỗ trợ giữ màn hình sáng.';
  }
  applyWakeLock();
  if (window.speechSynthesis) window.speechSynthesis.getVoices(); // một số trình duyệt nạp danh sách giọng chậm

  $('voice-test').addEventListener('click', function () {
    beep();
    if (!speak('Cuốc mới, nhóm thử. Bảy chỗ Hà Nội đi Bắc Giang, đón ngay.')) voiceNote('Trình duyệt này không hỗ trợ đọc bằng giọng nói.');
  });
  soundNote();

  function alertRide(ride) {
    if ($('sound').checked) beep();
    if ($('voice').checked) speak('Cuốc mới, ' + ride.group + '. ' + ride.text);
  }

  // ------------------------------------------------------------ thông báo đẩy (theo từng trình duyệt)
  var PUSH_HINT = 'Báo cuốc mới trên thiết bị này kể cả khi đã đóng trang';
  var pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  var swReady = null;

  function pushNote(text) { $('push-note').textContent = text || PUSH_HINT; }

  function keyBytes(base64url) {
    var b64 = (base64url + '='.repeat((4 - base64url.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(b64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function setPushUi(on) {
    $('push').checked = on;
    $('push-test-row').hidden = !on;
  }

  function initPush() {
    if (!pushSupported) {
      $('push').disabled = true;
      pushNote(window.isSecureContext
        ? 'Trình duyệt này không hỗ trợ thông báo đẩy. Trên iPhone: thêm trang vào Màn hình chính rồi mở từ đó.'
        : 'Cần mở trang qua HTTPS (hoặc localhost) mới bật được thông báo đẩy.');
      return;
    }
    if (swReady) return;
    swReady = navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; });
    swReady.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      setPushUi(!!sub);
      // Đăng ký lại với máy chủ phòng khi máy chủ đã mất danh sách.
      if (sub) api('POST', '/api/push/subscribe', { subscription: sub.toJSON() }).catch(function () {});
    }).catch(function (e) { swReady = null; pushNote('Không khởi tạo được thông báo đẩy: ' + e.message); });
  }

  function enablePush() {
    return Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') throw new Error('Bạn chưa cho phép thông báo. Hãy bật lại trong cài đặt trang của trình duyệt.');
      return Promise.all([swReady, api('GET', '/api/push/key')]);
    }).then(function (r) {
      return r[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(r[1].publicKey) });
    }).then(function (sub) {
      return api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
    });
  }

  function disablePush() {
    return swReady.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      return api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(function () {}).then(function () { return sub.unsubscribe(); });
    });
  }

  $('push').addEventListener('change', function () {
    var want = this.checked;
    var box = this;
    box.disabled = true;
    pushNote(want ? 'Đang bật…' : 'Đang tắt…');
    (want ? enablePush() : disablePush()).then(function () {
      setPushUi(want);
      pushNote();
    }, function (e) {
      setPushUi(!want);
      pushNote(e.message);
    }).then(function () { box.disabled = false; });
  });

  $('push-test').addEventListener('click', function () {
    api('POST', '/api/push/test').then(function (r) {
      pushNote(r.sent < r.total
        ? 'Chỉ gửi được tới ' + r.sent + '/' + r.total + ' thiết bị đã bật thông báo. Nếu thiết bị này không nhận được, hãy tắt rồi bật lại công tắc.'
        : 'Đã gửi thông báo thử tới ' + r.sent + ' thiết bị.');
    }, function (e) { pushNote(e.message); });
  });

  // ------------------------------------------------------------ Telegram
  function renderTelegram() {
    var t = state.telegram || {};
    var text = 'Chưa cài đặt. Cuốc mới sẽ được báo vào Telegram của bạn kể cả khi đã đóng trang này.';
    if (t.configured && !t.linked) text = 'Đã lưu mã bot. Còn một bước: ghép nối với tài khoản Telegram của bạn.';
    if (t.linked) text = 'Đang hoạt động — cuốc mới được báo qua bot @' + t.botName + '.';
    $('tg-text').textContent = text;
    $('tg-setup').hidden = !!t.configured;
    $('tg-pair').hidden = !(t.configured && !t.linked);
    if (t.configured && !t.linked) {
      $('tg-link').textContent = '@' + t.botName;
      $('tg-link').href = 'https://t.me/' + encodeURIComponent(t.botName);
      $('tg-code').textContent = t.pairCode || '';
    }
    $('tg-test').hidden = !t.linked;
    $('tg-remove').hidden = !t.configured;
  }

  $('tg-save').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    $('tg-note').textContent = 'Đang kiểm tra mã bot…';
    api('PUT', '/api/telegram', { token: $('tg-token').value }).then(function () {
      $('tg-token').value = '';
      $('tg-note').textContent = '';
    }, function (e) { $('tg-note').textContent = e.message; }).then(function () { btn.disabled = false; });
  });

  $('tg-test').addEventListener('click', function () {
    api('POST', '/api/telegram/test').then(
      function () { $('tg-note').textContent = 'Đã gửi tin thử, hãy xem Telegram.'; },
      function (e) { $('tg-note').textContent = e.message; }
    );
  });

  $('tg-remove').addEventListener('click', function () {
    if (!confirm('Gỡ Telegram khỏi hệ thống? Mã bot sẽ bị xóa khỏi máy chủ.')) return;
    api('DELETE', '/api/telegram').then(function () { $('tg-note').textContent = ''; }, fail);
  });

  // ------------------------------------------------------------ tài khoản của mình
  var ROLE = { admin: 'Quản trị viên', user: 'Người dùng' };

  function day(ms) { return new Date(ms).toLocaleDateString('vi-VN'); }

  function renderMe() {
    var me = state.me;
    if (!me) return;
    $('me-name').textContent = me.name;
    $('acc-username').textContent = me.username;
    $('acc-name').textContent = me.name;
    $('acc-role').textContent = ROLE[me.role] || me.role;
    $('acc-expiry').textContent = me.expiresAt ? 'Đến hết ngày ' + day(me.expiresAt) : 'Không giới hạn';
    var isAdmin = me.role === 'admin';
    $('tab-btn-admin').hidden = !isAdmin;
    if (!isAdmin && !$('tab-admin').hidden) showTab('rides');
  }

  $('password-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if ($('pw-next').value !== $('pw-again').value) { $('pw-note').textContent = 'Hai lần nhập mật khẩu mới không khớp.'; return; }
    api('POST', '/api/me/password', { current: $('pw-current').value, next: $('pw-next').value }).then(function () {
      $('password-form').reset();
      $('pw-note').textContent = 'Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.';
    }, function (e) { $('pw-note').textContent = e.message; });
  });

  // ------------------------------------------------------------ quản trị
  var adminUsers = [];
  var adminTimer = null;
  var editingId = null; // null = đang tạo mới

  function adminError(text) {
    $('admin-note').textContent = text || '';
    $('admin-note').hidden = !text;
  }

  function loadUsers() {
    return api('GET', '/api/admin/users').then(function (d) {
      adminUsers = d.users;
      adminError('');
      renderUsers();
    }, function (e) { adminError(e.message); });
  }

  function startAdminRefresh() {
    loadUsers();
    stopAdminRefresh();
    adminTimer = setInterval(loadUsers, 15000);
  }

  function stopAdminRefresh() {
    clearInterval(adminTimer);
    adminTimer = null;
  }

  function badge(text, kind) { return el('span', 'badge ' + (kind || ''), text); }

  function cell(row, nodes) {
    var td = el('td');
    [].concat(nodes).forEach(function (n) { td.appendChild(typeof n === 'string' ? document.createTextNode(n) : n); });
    row.appendChild(td);
    return td;
  }

  function button(text, cls, onClick) {
    var b = el('button', 'btn small ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  var ZALO_BADGE = {
    connected: ['Đã kết nối', 'ok'], connecting: ['Đang kết nối', 'warn'], qr: ['Chờ quét QR', 'warn'],
    scanned: ['Chờ xác nhận', 'warn'], disconnected: ['Mất kết nối', 'bad'], logged_out: ['Chưa đăng nhập', '']
  };

  function renderUsers() {
    var box = $('users');
    box.textContent = '';
    var online = adminUsers.filter(function (u) { return u.zalo.state === 'connected'; }).length;
    $('admin-summary').textContent = adminUsers.length + ' tài khoản • ' + online + ' đang kết nối Zalo';

    adminUsers.forEach(function (u) {
      var row = el('tr');
      var mine = state.me && u.id === state.me.id;

      cell(row, [el('b', '', u.username + (mine ? ' (bạn)' : '')), el('small', '', u.name + ' • ' + (ROLE[u.role] || u.role))]);
      cell(row, u.disabled ? badge('Đã khóa', 'bad') : u.expired ? badge('Hết hạn', 'bad') : badge('Hoạt động', 'ok'));
      cell(row, u.expiresAt ? day(u.expiresAt) : 'Không giới hạn');

      var z = ZALO_BADGE[u.zalo.state] || [u.zalo.state, ''];
      cell(row, [badge(z[0], z[1]), el('small', '', u.zalo.account)]);
      cell(row, [
        u.enabled ? badge(u.autoMode ? 'Tự động' : 'Hỏi trước', 'ok') : badge('Tắt'),
        el('small', '', u.groupsOn + ' nhóm đang bật')
      ]);
      cell(row, [String(u.rides), el('small', '', u.lastRide ? 'Gần nhất: ' + time(u.lastRide) : 'Chưa có')]);

      var acts = cell(row, [
        button('Sửa', 'ghost', function () { openUser(u); }),
        button(u.disabled ? 'Mở khóa' : 'Khóa', 'ghost', function () {
          if (!u.disabled && !confirm('Khóa tài khoản "' + u.username + '"? Việc bắt cuốc của tài khoản này sẽ dừng ngay.')) return;
          api('PATCH', '/api/admin/users/' + u.id, { disabled: !u.disabled }).then(loadUsers, function (e) { adminError(e.message); });
        }),
        button('Xóa', 'ghost danger', function () {
          if (!confirm('Xóa hẳn tài khoản "' + u.username + '" cùng toàn bộ dữ liệu (phiên Zalo, từ khóa, lịch sử)? Không khôi phục được.')) return;
          api('DELETE', '/api/admin/users/' + u.id).then(loadUsers, function (e) { adminError(e.message); });
        })
      ]);
      acts.className = 'acts';
      box.appendChild(row);
    });
  }

  function dateValue(ms) {
    var d = new Date(ms);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function openUser(u) {
    editingId = u ? u.id : null;
    $('user-title').textContent = u ? 'Sửa tài khoản ' + u.username : 'Thêm tài khoản';
    $('u-username').value = u ? u.username : '';
    $('u-username').disabled = !!u;
    $('u-name').value = u ? u.name : '';
    $('u-role').value = u ? u.role : 'user';
    $('u-expiry').value = u && u.expiresAt ? dateValue(u.expiresAt) : '';
    $('u-password').value = '';
    $('u-password-hint').textContent = u ? '– để trống nếu không đổi' : '– ít nhất 8 ký tự';
    $('user-error').hidden = true;
    $('user-dialog').showModal();
  }

  $('user-add').addEventListener('click', function () { openUser(null); });
  $('user-cancel').addEventListener('click', function () { $('user-dialog').close(); });

  $('user-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var expiry = $('u-expiry').value;
    var body = {
      name: $('u-name').value,
      role: $('u-role').value,
      // Hạn dùng tính đến hết ngày được chọn (theo giờ của trình duyệt).
      expiresAt: expiry ? new Date(expiry + 'T23:59:59').getTime() : null,
      password: $('u-password').value
    };
    var req;
    if (editingId) {
      req = api('PATCH', '/api/admin/users/' + editingId, body);
    } else {
      body.username = $('u-username').value;
      req = api('POST', '/api/admin/users', body);
    }
    req.then(function () {
      $('user-dialog').close();
      loadUsers();
    }, function (e) {
      $('user-error').textContent = e.message;
      $('user-error').hidden = false;
    });
  });

  // ------------------------------------------------------------ tab
  function showTab(name) {
    Array.prototype.forEach.call($('tabs').querySelectorAll('button[data-tab]'), function (b) {
      b.classList.toggle('active', b.dataset.tab === name);
      $('tab-' + b.dataset.tab).hidden = b.dataset.tab !== name;
    });
    if (name === 'admin') startAdminRefresh(); else stopAdminRefresh();
  }

  $('tabs').addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-tab]');
    if (btn) showTab(btn.dataset.tab);
  });

  // ------------------------------------------------------------ khởi động
  fetch('/api/state', { credentials: 'same-origin' }).then(function (res) {
    if (res.ok) showApp(); else showLogin();
  }, showLogin);
})();

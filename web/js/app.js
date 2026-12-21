// Recharge Connect: the setup wizard. MIT licence.
import { t, setLang, getLang, LANGS } from './i18n.js?v=12';
import { BOARDS, FAMILIES, RECEIVERS, MODES, supports, wiringSvg, maxChannels } from './boards.js?v=12';
import { flashBoard, requestBootPort, touch1200, canWriteDrive, copyToDrive, download } from './flash.js?v=12';
import { Device } from './device.js?v=12';

const FW_VERSION = '1.1.0';
const STEPS = ['start', 'board', 'rx', 'wiring', 'flash', 'test', 'cal', 'done'];
const S = {
  step: 'start',
  board: BOARDS.find((b) => b.id === localStorage.getItem('rc.board')) || null,
  rx: localStorage.getItem('rc.rx') || null,
  device: null,
  flash: { state: 'idle', progress: 0, log: [], error: '', bootAsk: null },
  steer: null, throttle: null,
  chCount: +localStorage.getItem('rc.chcount') || 4, // channels on the user's receiver (PWM wiring)
  detect: { phase: 'steer', lo: [], hi: [] },
  cal: { phase: 0, ch: {}, saved: false },
};
const hasSerial = 'serial' in navigator;
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------------------------------------------------

function canEnter(step) {
  const i = STEPS.indexOf(step);
  if (i >= 1 && !hasSerial) return false;
  if (i >= 2 && !S.board) return false;
  if (i >= 3 && !(S.rx && supports(S.board, S.rx))) return false;
  if (i >= 6 && !(S.device && S.steer !== null && S.throttle !== null)) return false;
  return true;
}

function go(step) {
  if (!canEnter(step)) return;
  const from = STEPS.indexOf(S.step), to = STEPS.indexOf(step);
  S.step = step;
  if (step === 'cal' && from !== to) S.cal = { phase: 0, ch: {}, saved: false };
  render(to >= from ? 1 : -1);
}

function renderStepper() {
  const el = $('#steps');
  el.innerHTML = STEPS.map((s, i) => {
    const cur = s === S.step, done = STEPS.indexOf(S.step) > i, ok = canEnter(s);
    return `<li><button class="stp${cur ? ' cur' : ''}${done ? ' done' : ''}" data-go="${s}" ${ok ? '' : 'disabled'}
      ${cur ? 'aria-current="step"' : ''}><span class="n">${done ? '' : i + 1}</span><span class="l${t('step_' + s).length > 10 ? ' long' : ''}">${t('step_' + s)}</span></button></li>`;
  }).join('');
}

function renderNav() {
  const i = STEPS.indexOf(S.step);
  const next = STEPS[i + 1];
  $('#nav').innerHTML = `
    ${i > 0 ? `<button class="btn ghost" data-go="${STEPS[i - 1]}"><span class="key">ESC</span>${t('back')}</button>` : '<span></span>'}
    ${next && S.step !== 'cal' ? `<button class="btn accent" data-go="${next}" ${canEnter(next) ? '' : 'disabled'}>${t('next')}<span class="key">ENTER</span></button>` : ''}`;
}

function render(dir = 0) {
  document.title = `${t('step_' + S.step)} · Recharge Connect`;
  $('#tagline').textContent = t('tagline');
  const ls = $('#lang');
  if (!ls.options.length) ls.innerHTML = LANGS.map(([c, n]) => `<option value="${c}" lang="${c}">${n}</option>`).join('');
  ls.value = getLang();
  $('#foot').textContent = t('footer');
  renderStepper();
  const main = $('#main');
  main.innerHTML = VIEWS[S.step]();
  main.classList.remove('in-fwd', 'in-back');
  void main.offsetWidth;
  if (dir) main.classList.add(dir > 0 ? 'in-fwd' : 'in-back');
  renderNav();
  AFTER[S.step]?.();
  const focus = main.querySelector('[autofocus]') || main.querySelector('.choice.sel') || main.querySelector('button:not([disabled])');
  if (dir && focus) focus.focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b && !b.disabled) go(b.dataset.go);
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  const i = STEPS.indexOf(S.step);
  if (e.key === 'Escape' && i > 0) { e.preventDefault(); go(STEPS[i - 1]); }
  if (e.key === 'Enter' && !e.target.closest('button') && STEPS[i + 1] && S.step !== 'cal') { e.preventDefault(); go(STEPS[i + 1]); }
  if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
    const items = [...document.querySelectorAll('#main .choice:not([disabled])')];
    const at = items.indexOf(document.activeElement);
    if (at >= 0) {
      e.preventDefault();
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      items[(at + d + items.length) % items.length].focus();
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

const ICON = {
  pwm: '<svg viewBox="0 0 48 48"><g fill="currentColor"><rect x="6" y="10" width="36" height="28" rx="3" opacity=".25"/><rect x="11" y="16" width="5" height="16"/><rect x="21" y="16" width="5" height="16"/><rect x="31" y="16" width="5" height="16"/></g></svg>',
  ppm: '<svg viewBox="0 0 48 48"><path d="M4 30h6v-12h3v12h5v-12h3v12h5v-12h3v12h15" fill="none" stroke="currentColor" stroke-width="3"/></svg>',
  bus: '<svg viewBox="0 0 48 48"><g fill="currentColor"><rect x="4" y="21" width="40" height="6" rx="2"/><circle cx="12" cy="24" r="5"/><circle cx="24" cy="24" r="5"/><circle cx="36" cy="24" r="5"/></g></svg>',
};

function boardPic(b) {
  const sizes = { promicro: [70, 34], leonardo: [120, 70], micro: [92, 30], uno: [120, 70], nano: [96, 30], mega: [170, 70],
    esp32s3: [120, 50], esp32s2: [70, 50], esp32: [120, 50], esp32c3: [56, 40], esp8266: [104, 50], pico: [124, 50], pico2: [124, 50] };
  const [w, h] = sizes[b.id] || [100, 50];
  const x0 = 90 - w / 2, y0 = 45 - h / 2;
  const pins = Math.round(w / 9);
  let s = `<svg viewBox="0 0 180 90" class="pic ${b.family}"><rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="4" class="pcb"/>`;
  for (let i = 0; i < pins; i++) {
    const x = x0 + 6 + i * ((w - 12) / Math.max(1, pins - 1));
    s += `<rect x="${x - 1.5}" y="${y0 + 3}" width="3" height="3" class="pin"/><rect x="${x - 1.5}" y="${y0 + h - 6}" width="3" height="3" class="pin"/>`;
  }
  s += `<rect x="${x0 - 6}" y="${38}" width="10" height="14" rx="1.5" class="usb"/>`;
  if (b.family === 'esp') {
    // metal can with the antenna at the far end
    const cw = Math.min(46, w * 0.5), cx = x0 + w - cw - 6;
    s += `<rect x="${cx}" y="${y0 + 9}" width="${cw}" height="${h - 18}" rx="2" class="can"/>`;
    s += `<path d="M${cx + cw + 1} ${y0 + 10} v${h - 20}" class="ant"/>`;
  } else if (b.family === 'pico') {
    s += `<rect x="${78}" y="${36}" width="18" height="18" rx="1" class="chip"/><circle cx="${x0 + w - 10}" cy="${y0 + 10}" r="3" class="hole"/><circle cx="${x0 + w - 10}" cy="${y0 + h - 10}" r="3" class="hole"/>`;
  } else {
    s += `<rect x="${78}" y="${38}" width="${Math.min(24, w / 3)}" height="14" class="chip"/>`;
  }
  return s + '</svg>';
}

const VIEWS = {
  start: () => `
    <section class="hero">
      <h1>${t('start_title')}</h1>
      <p class="lead">${t('start_body')}</p>
      <div class="cols">
        <div class="panel">
          <h3>${t('need_title')}</h3>
          <ul class="ticks"><li>${t('need_1')}</li><li>${t('need_2')}</li><li>${t('need_3')}</li></ul>
          <p class="tip">${t('need_tip')}</p>
        </div>
        <div class="panel ${hasSerial ? 'good' : 'bad'}">
          <h3>${hasSerial ? '✓' : '✕'} ${hasSerial ? t('browser_ok') : t('browser_bad')}</h3>
          ${/Linux/.test(navigator.userAgent) ? `<p class="tip">${t('linux_tip')}</p>` : ''}
          ${hasSerial && S.board && S.rx ? `<button class="btn" data-go="test">${t('already')}</button>` : ''}
        </div>
      </div>
    </section>`,

  board: () => `
    <h2>${t('board_title')}</h2><p class="lead">${t('board_body')}</p>
    ${FAMILIES.map((f) => `
    <h3 class="family" lang="en">${t('family_' + f)}</h3>
    <div class="grid g4">${BOARDS.filter((b) => b.family === f).map((b) => `
      <button class="choice${S.board === b ? ' sel' : ''}" data-board="${b.id}" aria-pressed="${S.board === b}">
        ${boardPic(b)}
        <span class="name" lang="en">${b.name}</span><span class="sub">${b.chip}</span>
        <span class="tag ${b.hid ? 'hid' : ''}">${b.hid ? t('hid_yes') : t('hid_no')}</span>
        <span class="chmax">${t('ch_max', b.pins.ch.length)}${b.pins.bus ? ' · ' + t('ch_bus') : ''}</span>
        ${b.note ? `<span class="note">${t(b.note)}</span>` : ''}
      </button>`).join('')}</div>`).join('')}
    <p class="tip">${t('board_other')}</p>`,

  rx: () => `
    <h2>${t('rx_title')}</h2><p class="lead">${t('rx_body')}</p>
    <div class="grid g2">${RECEIVERS.map((r) => {
      const ok = supports(S.board, r.id);
      return `<button class="choice row${S.rx === r.id ? ' sel' : ''}" data-rx="${r.id}" ${ok ? '' : 'disabled'} aria-pressed="${S.rx === r.id}">
        <span class="ic">${ICON[r.icon]}</span>
        <span class="txt"><span class="name">${t('rx_' + r.id)}</span><span class="sub">${ok ? t('rx_' + r.id + '_d') : t('rx_needs_uart')}</span>${ok ? `<span class="chmax">${t('ch_upto', maxChannels(S.board, r.id))}</span>` : ''}</span>
      </button>`;
    }).join('')}</div>`,

  wiring: () => `
    <h2>${t('wiring_title')}</h2><p class="lead">${t('wiring_body')}</p>
    ${S.rx === 'pwm' ? `
    <div class="chpick"><span class="q">${t('ch_question')}</span>
      <div class="chips" role="radiogroup">${[...Array(15)].map((_, i) => i + 2).map((n) => `<button class="chip${n === S.chCount ? ' sel' : ''}${n > S.board.pins.ch.length ? ' over' : ''}" data-chcount="${n}" role="radio" aria-checked="${n === S.chCount}">${n}</button>`).join('')}</div>
      ${S.chCount > S.board.pins.ch.length ? `<p class="tip warn">${t('ch_over', S.board.name, S.board.pins.ch.length)}</p>` : `<p class="tip">${t('ch_extra_tip')}</p>`}
    </div>` : `<p class="tip">${t('ch_bus_tip', maxChannels(S.board, S.rx))}</p>`}
    <div class="panel wire-panel">${wiringSvg(S.board, S.rx, t, S.chCount)}</div>
    <div class="cols">
      <ul class="checks">
        <li><label><input type="checkbox"> ${t('check_1')}</label></li>
        <li><label><input type="checkbox"> ${t('check_2', S.board.pins.power)}</label></li>
        <li><label><input type="checkbox"> ${t('check_3')}</label></li>
      </ul>
      <div><p class="tip">${S.rx === 'pwm' ? t('wiring_pin_tip') : ''}</p>${S.rx === 'sbus' ? `<p class="tip ${S.board.method === 'esptool' || S.board.method === 'uf2' ? '' : 'warn'}">${S.board.method === 'esptool' || S.board.method === 'uf2' ? t('sbus_tip_free') : t('sbus_tip')}</p>` : ''}${S.board.logic3v ? `<p class="tip">${t('logic3v_tip', S.board.pins.power)}</p>` : ''}</div>
    </div>`,

  flash: () => {
    const F = S.flash, B = S.board;
    const head = `<div class="flash-head">${boardPic(B)}<div><div class="name" lang="en">${B.name}</div><div class="sub">${B.chip} · RechargeRC ${FW_VERSION}</div></div></div>`;
    const status = F.state === 'done' ? `<b class="ok">✓ ${t(B.method === 'uf2' ? 'uf2_ok' : 'flash_ok')}</b>` : F.state === 'error' ? `<b class="err">✕ ${t('flash_fail')}</b> ${esc(F.error)}` : F.state === 'busy' ? `${Math.round(F.progress * 100)} %` : '';
    if (B.method === 'uf2') return `
    <h2>${t('flash_title')}</h2><p class="lead">${t('uf2_body')}</p>
    <div class="panel flash ${F.state}">
      ${head}
      <ol class="steps-list">
        <li>${t('uf2_1')} <button class="link" id="bootsel">${t('uf2_1b')}</button></li>
        <li>${t('uf2_2')}</li>
        <li>${t('uf2_3', B.file)}</li>
      </ol>
      <div class="flash-state">${status}</div>
      <div class="row-btns">
        ${canWriteDrive() ? `<button class="btn accent big" id="uf2copy" autofocus>${t('uf2_copy')}</button>` : ''}
        <button class="btn ${canWriteDrive() ? '' : 'accent big'}" id="uf2get" ${canWriteDrive() ? '' : 'autofocus'}>${t('uf2_download')}</button>
      </div>
      ${F.state === 'done' ? `<button class="btn" data-go="test">${t('next')}</button>` : ''}
    </div>
    ${F.state !== 'done' ? `<button class="link" data-go="test">${t('flash_skip')}</button>` : ''}`;
    return `
    <h2>${t('flash_title')}</h2><p class="lead">${t('flash_body')}</p>
    ${B.usbOtg ? `<p class="tip warn">${t('esp_otg_tip')}</p>` : B.method === 'esptool' ? `<p class="tip">${t('esp_tip')}</p>` : ''}
    <div class="panel flash ${F.state}">
      ${head}
      <div class="bar big"><i style="width:${(F.progress * 100).toFixed(1)}%"></i></div>
      <div class="flash-state">${status}</div>
      ${F.state === 'done' && B.id === 'esp32s2' ? `<p class="tip">${t('esp_reset_tip')}</p>` : ''}
      ${F.bootAsk ? `<button class="btn accent pulse" id="bootpick" autofocus>${t('flash_pick_boot')}</button>` : ''}
      ${F.state !== 'busy' ? `<button class="btn accent big" id="doflash" ${F.state === 'done' ? '' : 'autofocus'}>${t('flash_btn')}</button>` : ''}
      <details class="log"><summary>log</summary><pre>${esc(F.log.join('\n'))}</pre></details>
    </div>
    ${F.state !== 'done' ? `<button class="link" data-go="test">${t('flash_skip')}</button>` : ''}`;
  },

  test: () => `
    <h2>${t('test_title')}</h2><p class="lead">${t('test_body')}</p>
    <div class="test-top">
      ${S.device ? `<span id="sig" class="sig"></span><button class="btn ghost" id="disc">${t('disconnect_btn')}</button>` : `<button class="btn accent big" id="conn" autofocus>${t('connect_btn')}</button>`}
      <span id="connerr" class="err"></span>
    </div>
    ${S.device ? `
    <div class="cols wide">
      <div class="panel"><div id="bars" class="bars${chShown() > 8 ? ' two' : ''}">${[...Array(chShown())].map((_, i) => `
        <div class="chbar" data-ch="${i}"><span class="lbl">${t('ch', i + 1)}</span><div class="track"><i></i><b></b></div><span class="val">—</span><span class="role"></span></div>`).join('')}</div></div>
      <div class="panel detect">
        <h3>${t('detect_title')}</h3>
        <div class="dstep ${S.steer !== null ? 'done' : S.detect.phase === 'steer' ? 'cur' : ''}"><span class="n">1</span><span>${S.steer !== null ? t('detect_found', S.steer + 1) : t('detect_steer')}</span></div>
        <div class="dstep ${S.throttle !== null ? 'done' : S.detect.phase === 'throttle' ? 'cur' : ''}"><span class="n">2</span><span>${S.throttle !== null ? t('detect_found', S.throttle + 1) : t('detect_throttle')}</span></div>
        <button class="link" id="redetect">${t('detect_again')}</button>
      </div>
    </div>` : ''}`,

  cal: () => {
    const p = S.cal.phase;
    return `
    <h2>${t('cal_title')}</h2><p class="lead">${t('cal_body')}</p>
    <div class="cal">
      <div class="dots">${[0, 1, 2].map((i) => `<i class="${i < p ? 'done' : i === p ? 'cur' : ''}"></i>`).join('')}</div>
      <div class="panel calview">
        <div class="wheel"><svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="80" class="rim"/><g id="wheelrot"><rect x="94" y="22" width="12" height="30" rx="3" class="mark"/><circle cx="100" cy="100" r="16" class="hub"/></g></svg><span>${t('role_steer')}</span></div>
        <div class="trig"><div class="ttrack"><i id="trigfill"></i><b></b></div><span>${t('role_throttle')}</span></div>
      </div>
      <p class="instr">${t('cal_' + (p + 1))}</p>
      ${p === 1 ? `<div class="extras-wrap"><h3>${t('cal_extras')}</h3><div id="extras" class="extras"></div></div>` : ''}
      ${p === 2 ? `
        <div class="revs">
          <label class="switch"><input type="checkbox" id="rev_s" ${S.cal.ch[S.steer]?.rev ? 'checked' : ''}><span></span>${t('role_steer')} · ${t('reverse')}</label>
          <label class="switch"><input type="checkbox" id="rev_t" ${S.cal.ch[S.throttle]?.rev ? 'checked' : ''}><span></span>${t('role_throttle')} · ${t('reverse')}</label>
        </div>
        <button class="btn accent big" id="calsave" autofocus>${t('cal_save')}</button><span id="calmsg"></span>`
      : `<button class="btn accent big" id="calnext" autofocus>${t('next')}<span class="key">ENTER</span></button>`}
    </div>`;
  },

  done: () => `
    <section class="hero donepage">
      <div class="bigtick">✓</div>
      <h1>${t('done_title')}</h1>
      <p class="lead">${S.board.hid ? t('done_hid', S.board.name) : t('done_serial', S.board.name)}</p>
      ${S.board.hid ? `<div class="panel"><h3>${t('hid_test')}</h3><p class="tip">${t('hid_test_body')}</p><div id="pad" class="bars"></div></div>` : ''}
      <button class="btn" data-go="board">${t('done_again')}</button>
    </section>`,
};

// ---------------------------------------------------------------------------------------------------------------------
// Behaviour per step
// ---------------------------------------------------------------------------------------------------------------------

let raf = 0;
function loop(fn) { cancelAnimationFrame(raf); const tick = () => { fn(); raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); }

const AFTER = {
  start() { cancelAnimationFrame(raf); },
  board() {
    document.querySelectorAll('[data-board]').forEach((b) => b.addEventListener('click', () => {
      S.board = BOARDS.find((x) => x.id === b.dataset.board);
      localStorage.setItem('rc.board', S.board.id);
      if (S.rx && !supports(S.board, S.rx)) S.rx = null;
      go('rx');
    }));
  },
  rx() {
    document.querySelectorAll('[data-rx]').forEach((b) => b.addEventListener('click', () => {
      S.rx = b.dataset.rx;
      localStorage.setItem('rc.rx', S.rx);
      go('wiring');
    }));
  },
  flash() {
    $('#doflash')?.addEventListener('click', doFlash);
    $('#bootpick')?.addEventListener('click', async () => {
      const ask = S.flash.bootAsk;
      try { ask.resolve(await requestBootPort(S.board)); } catch (_) { ask.resolve(null); }
    });
    $('#bootsel')?.addEventListener('click', async () => {
      let port;
      try { port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x2e8a }] }); } catch (_) { return; }
      await disconnectQuiet();
      await touch1200(port);
    });
    $('#uf2get')?.addEventListener('click', async () => {
      try { download(S.board.file, await fetchFirmware()); } catch (e) { flashError(e); }
    });
    $('#uf2copy')?.addEventListener('click', async () => {
      const F = S.flash;
      try {
        const bytes = await fetchFirmware();
        await disconnectQuiet();
        if (!(await copyToDrive(S.board.file, bytes))) return;
        Object.assign(F, { state: 'done', progress: 1, error: '' });
        render();
      } catch (e) { flashError(e); }
    });
  },
  wiring() {
    document.querySelectorAll('[data-chcount]').forEach((b) => b.addEventListener('click', () => {
      S.chCount = +b.dataset.chcount;
      localStorage.setItem('rc.chcount', S.chCount);
      render();
      $(`[data-chcount="${S.chCount}"]`)?.focus();
    }));
  },
  test() {
    $('#conn')?.addEventListener('click', () => connect(true));
    $('#disc')?.addEventListener('click', disconnect);
    $('#redetect')?.addEventListener('click', () => { S.steer = S.throttle = null; resetDetect(); render(); });
    if (S.device) loop(updateTest); else cancelAnimationFrame(raf);
  },
  cal() {
    $('#calnext')?.addEventListener('click', calNext);
    $('#calsave')?.addEventListener('click', calSave);
    $('#rev_s')?.addEventListener('change', (e) => { calEntry(S.steer).rev = e.target.checked; });
    $('#rev_t')?.addEventListener('change', (e) => { calEntry(S.throttle).rev = e.target.checked; });
    loop(updateCal);
  },
  done() {
    disconnectQuiet();
    if (S.board.hid) loop(updatePad); else cancelAnimationFrame(raf);
  },
};

// ---- flash ----

function errText(e) {
  const m = e?.message || String(e);
  if (m === 'nosync' || m === 'not in sync' || m === 'timeout') return t('err_nosync');
  if (m === 'noboot') return t('err_noboot');
  if (m === 'verify') return t('err_verify');
  if (m === 'nosync_esp') return t(S.board.usbOtg ? 'err_esp_otg' : 'err_esp');
  if (m.startsWith('wrongchip:')) return t('err_wrongchip', m.slice(10));
  if (m === 'drive') return t('err_drive');
  if (m === 'download') return t('err_download');
  if (/open|Failed to open|already open|InvalidState/i.test(m) || e?.name === 'NetworkError' || e?.name === 'InvalidStateError') return t('err_busy');
  return t('err_generic', m);
}

async function doFlash() {
  const F = S.flash;
  let port;
  try { port = await navigator.serial.requestPort(); } catch (_) { return; }
  await disconnectQuiet();
  Object.assign(F, { state: 'busy', progress: 0, log: [], error: '', bootAsk: null });
  render();
  let last = 0;
  try {
    const data = S.board.method === 'esptool' ? await fetchFirmware() : new TextDecoder().decode(await fetchFirmware());
    await flashBoard(S.board, port, data, {
      onProgress: (p) => { F.progress = p; const now = performance.now(); if (now - last > 80) { last = now; const b = $('.flash .bar i'); if (b) b.style.width = (p * 100).toFixed(1) + '%'; const st = $('.flash-state'); if (st) st.textContent = Math.round(p * 100) + ' %'; } },
      log: (s) => F.log.push(s),
      askBootPort: () => new Promise((resolve) => { F.bootAsk = { resolve: (p) => { F.bootAsk = null; render(); resolve(p); } }; render(); }),
    });
    F.state = 'done'; F.progress = 1;
    F.log.push('ok');
    render();
    // Write the receiver type on the board right away.
    setTimeout(() => connect(false).catch(() => {}), S.board.hid || S.board.method === 'esptool' ? 1800 : 600);
  } catch (e) {
    F.log.push('error: ' + (e?.message || e));
    flashError(e);
  }
}

async function fetchFirmware() {
  const r = await fetch(`firmware/${S.board.file}`);
  if (!r.ok) throw new Error('download');
  return new Uint8Array(await r.arrayBuffer());
}

function flashError(e) {
  Object.assign(S.flash, { state: 'error', error: errText(e) });
  render();
}

// ---- connection ----

const KNOWN_VIDS = [0x2341, 0x2a03, 0x1b4f, 0x1a86, 0x0403, 0x10c4, 0x303a, 0x2e8a]; // Arduino, SparkFun, CH340, FTDI, CP210x, Espressif, Raspberry Pi

async function pickPort(ask) {
  const ports = await navigator.serial.getPorts();
  const known = ports.filter((p) => KNOWN_VIDS.includes(p.getInfo().usbVendorId));
  if (known.length === 1) return known[0];
  if (!ask) return known[0] || null;
  return navigator.serial.requestPort();
}

async function connect(ask) {
  const err = $('#connerr');
  if (err) err.textContent = '';
  let port;
  try { port = await pickPort(ask); } catch (_) { return; }
  if (!port) return;
  const d = new Device(port);
  try {
    await d.open();
  } catch (e) {
    await d.close();
    if ($('#connerr')) $('#connerr').textContent = e.message === 'nofirmware' ? t('no_firmware') : errText(e);
    if (!ask && S.step === 'flash') return;
    return;
  }
  S.device = d;
  d.addEventListener('lost', () => { if (S.device === d) { S.device = null; if (S.step === 'test' || S.step === 'cal') render(); } });
  if (S.rx && d.info.mode !== MODES[S.rx]) { try { await d.setMode(MODES[S.rx]); } catch (_) {} }
  resetDetect();
  if (S.step === 'flash') { go('test'); return; }
  render();
}

async function disconnectQuiet() {
  const d = S.device;
  S.device = null;
  if (d) await d.close();
}
async function disconnect() { await disconnectQuiet(); render(); }

// ---- test ----

function resetDetect() { S.detect = { phase: S.steer === null ? 'steer' : 'throttle', lo: Array(16).fill(9999), hi: Array(16).fill(0) }; }

/** Channel bars to show: what the board reports for its input mode; PWM: the channels the user wired. */
function chShown() {
  const n = S.device?.info?.channels || 8;
  return Math.max(2, Math.min(16, n, S.rx === 'pwm' ? S.chCount : 16));
}

/** Role text of a channel: steering, throttle or the two game controller buttons it gives. */
function roleText(c) {
  return c === S.steer ? t('role_steer') : c === S.throttle ? t('role_throttle') : t('role_buttons', c * 2 + 1, c * 2 + 2);
}

const norm = (us) => Math.max(0, Math.min(1, (us - 900) / 1200));

function updateTest() {
  const d = S.device;
  if (!d) return;
  const sig = $('#sig');
  if (sig) {
    const ok = d.live && d.ok;
    sig.className = 'sig ' + (ok ? 'on' : 'off');
    sig.textContent = d.failsafe ? t('failsafe') : ok ? t('signal_ok') : t('signal_none');
  }
  document.querySelectorAll('.chbar').forEach((el) => {
    const c = +el.dataset.ch, us = d.channels[c];
    el.classList.toggle('dead', !us);
    el.querySelector('i').style.width = (us ? norm(us) * 100 : 0) + '%';
    el.querySelector('.val').textContent = us ? us : '—';
    el.querySelector('.role').textContent = us ? roleText(c) : '';
    el.classList.toggle('active', c === S.steer || c === S.throttle);
  });
  if (!d.ok) return;
  const D = S.detect;
  for (let c = 0; c < 16; c++) {
    const us = d.channels[c];
    if (!us) continue;
    D.lo[c] = Math.min(D.lo[c], us); D.hi[c] = Math.max(D.hi[c], us);
  }
  const taken = [S.steer, S.throttle];
  let best = -1, span = 380;
  for (let c = 0; c < 16; c++) {
    if (taken.includes(c)) continue;
    const s = D.hi[c] - D.lo[c];
    if (s > span) { span = s; best = c; }
  }
  if (best < 0) return;
  if (D.phase === 'steer') { S.steer = best; }
  else if (D.phase === 'throttle') { S.throttle = best; }
  resetDetect();
  if (S.throttle !== null) S.detect.phase = 'done';
  render();
}

// ---- calibration ----

function calEntry(c) { return (S.cal.ch[c] ||= { lo: 9999, mid: 1500, hi: 0, rev: S.device?.cal?.[c]?.rev || false }); }

function calNext() {
  const d = S.device;
  if (!d) return;
  if (S.cal.phase === 0) {
    for (let c = 0; c < 16; c++) {
      if (!d.channels[c]) continue;
      const e = calEntry(c); e.mid = d.channels[c]; e.lo = e.mid; e.hi = e.mid;
    }
  }
  if (S.cal.phase === 1) {
    for (const c of [S.steer, S.throttle]) {
      const e = calEntry(c);
      if (e.hi - e.mid < 80) e.hi = e.mid + 400;
      if (e.mid - e.lo < 80) e.lo = e.mid - 400;
    }
  }
  S.cal.phase++;
  render();
}

function axisValue(c) {
  const d = S.device, e = S.cal.ch[c];
  const us = d?.channels[c] || 1500;
  if (!e || S.cal.phase === 0) return (us - 1500) / 500;
  let v = us >= e.mid ? (us - e.mid) / Math.max(1, e.hi - e.mid) : -(e.mid - us) / Math.max(1, e.mid - e.lo);
  v = Math.max(-1, Math.min(1, v));
  return e.rev ? -v : v;
}

function updateCal() {
  const d = S.device;
  if (!d) return;
  if (S.cal.phase === 1) {
    for (let c = 0; c < 16; c++) {
      const us = d.channels[c];
      if (!us) continue;
      const e = calEntry(c);
      if (e.lo > e.hi) { e.lo = e.hi = e.mid = us; } // channel appeared after the first step
      e.lo = Math.min(e.lo, us); e.hi = Math.max(e.hi, us);
    }
    const x = $('#extras');
    if (x) {
      const found = extrasMoved();
      const html = found.length ? found.map((c) => `<span class="xch">${t('ch', c + 1)} <small>${t('role_buttons', c * 2 + 1, c * 2 + 2)}</small></span>`).join('') : `<span class="tip">${t('cal_extras_none')}</span>`;
      if (x.dataset.n !== String(found.length)) { x.dataset.n = found.length; x.innerHTML = html; }
    }
  }
  const w = $('#wheelrot');
  if (w) w.setAttribute('transform', `rotate(${axisValue(S.steer) * 120} 100 100)`);
  const f = $('#trigfill');
  if (f) {
    const v = axisValue(S.throttle);
    f.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`;
    f.style.width = `${Math.abs(v) * 50}%`;
    f.classList.toggle('brake', v < 0);
  }
}

/** Channels other than steering and throttle that the user moved during calibration (switches, knobs). */
function extrasMoved() {
  const out = [];
  for (let c = 0; c < 16; c++) {
    const e = S.cal.ch[c];
    if (c !== S.steer && c !== S.throttle && e && e.hi - e.lo > 300) out.push(c);
  }
  return out;
}

async function calSave() {
  const d = S.device, msg = $('#calmsg');
  if (!d) return;
  try {
    await d.setCal(S.steer + 1, calEntry(S.steer));
    await d.setCal(S.throttle + 1, calEntry(S.throttle));
    // Switches and knobs: their full travel, centre in the middle (a two-position switch has no rest position).
    const extras = extrasMoved();
    for (const c of extras) {
      const e = S.cal.ch[c];
      await d.setCal(c + 1, { lo: e.lo, mid: (e.lo + e.hi) / 2, hi: e.hi, rev: false });
    }
    // Axes: steering X, throttle Y, then the moved extras (Z, Rx, Ry, Rz, slider, dial). Every extra also gives buttons.
    await d.setAxis(0, S.steer + 1);
    await d.setAxis(1, S.throttle + 1);
    for (let a = 2; a < 8; a++) await d.setAxis(a, extras[a - 2] !== undefined ? extras[a - 2] + 1 : 0);
    S.cal.saved = true;
    if (msg) { msg.className = 'ok'; msg.textContent = '✓ ' + t('cal_saved'); }
    setTimeout(() => go('done'), 1200);
  } catch (e) {
    if (msg) { msg.className = 'err'; msg.textContent = errText(e); }
  }
}

// ---- done: game controller check ----

function updatePad() {
  const el = $('#pad');
  if (!el) return;
  const pads = [...navigator.getGamepads()].filter(Boolean);
  if (!pads.length) { el.innerHTML = `<p class="tip">${t('hid_none')}</p>`; return; }
  const p = pads[0];
  if (el.dataset.id !== p.id) {
    el.dataset.id = p.id;
    el.innerHTML = `<p class="sub">${esc(p.id)}</p>` + p.axes.slice(0, 8).map((_, i) => `<div class="chbar"><span class="lbl">AXIS ${i}</span><div class="track centre"><i></i><b></b></div></div>`).join('')
      + `<div class="btngrid">${p.buttons.slice(0, 32).map((_, i) => `<span data-b="${i}">${i + 1}</span>`).join('')}</div>`;
  }
  el.querySelectorAll('.btngrid span').forEach((b) => b.classList.toggle('on', !!p.buttons[+b.dataset.b]?.pressed));
  el.querySelectorAll('.chbar i').forEach((i, n) => {
    const v = p.axes[n] || 0;
    i.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`;
    i.style.width = `${Math.abs(v) * 50}%`;
  });
}

// Pads also drive the page: A = click, B = back, D-pad = move focus.
let padPrev = {};
function padNav() {
  for (const p of navigator.getGamepads()) {
    if (!p || p.mapping !== 'standard') continue;
    const pressed = (i) => p.buttons[i]?.pressed && !padPrev[p.index + ':' + i];
    if (pressed(0)) document.activeElement?.click?.();
    if (pressed(1)) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const dirs = { 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };
    for (const [i, k] of Object.entries(dirs)) {
      if (pressed(+i)) {
        const all = [...document.querySelectorAll('button:not([disabled]), input, summary')].filter((x) => x.offsetParent);
        const at = all.indexOf(document.activeElement);
        const d = k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1;
        all[(at + d + all.length) % all.length]?.focus();
      }
    }
    p.buttons.forEach((b, i) => { padPrev[p.index + ':' + i] = b.pressed; });
  }
  requestAnimationFrame(padNav);
}

if (hasSerial) {
  navigator.serial.addEventListener('disconnect', (e) => { if (S.device?.port === e.target) { S.device = null; render(); } });
}
$('#lang').addEventListener('change', async (e) => { await setLang(e.target.value); render(); });

// ?demo: a pretend board with a moving transmitter (preview the test and calibration steps without hardware).
// #<step> opens a step directly when its earlier choices are known.
const params = new URLSearchParams(location.search);
if (params.has('shot')) document.documentElement.classList.add('still');
if (params.has('board')) S.board = BOARDS.find((b) => b.id === params.get('board')) || S.board;
if (params.has('rx')) S.rx = params.get('rx');
if (params.has('demo')) {
  S.board ||= BOARDS[0]; S.rx ||= 'pwm';
  const d = new EventTarget();
  Object.assign(d, { info: { version: 'demo', board: '32u4', mode: 0, channels: 12 }, channels: Array(16).fill(0), ok: true, failsafe: false, cal: [], live: true,
    close: async () => {}, setMode: async () => {}, setCal: async () => {}, setAxis: async () => {}, port: null });
  const t0 = performance.now();
  setInterval(() => {
    const x = (performance.now() - t0) / 1000;
    d.channels = [1500 + 430 * Math.sin(x * 1.3), 1500 + 380 * Math.sin(x * 0.7 + 1), 1000 + 1000 * (Math.sin(x * 0.3) > 0), 1500 + 500 * Math.sin(x * 2), 1000, 1500 + 500 * Math.sign(Math.sin(x * 4)), 2000, 1500, 1500, 1000, 0, 0, 0, 0, 0, 0].map(Math.round);
  }, 20);
  S.device = d;
  if (params.has('found')) { S.steer = 0; S.throttle = 1; }
  if (params.has('ch')) S.chCount = +params.get('ch');
}
const want = location.hash.slice(1);
if (STEPS.includes(want) && canEnter(want)) S.step = want;
if (params.has('cal')) S.cal.phase = +params.get('cal');
render();
requestAnimationFrame(padNav);

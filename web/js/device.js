// Live connection to a board running the Recharge RC firmware (text protocol, see firmware/RechargeRC/RechargeRC.ino).
// MIT licence.

export class Device extends EventTarget {
  constructor(port) {
    super();
    this.port = port;
    this.info = null;      // { version, board, mode, channels }
    this.channels = new Array(16).fill(0);
    this.ok = false;
    this.failsafe = false;
    this.cal = [];
    this.lastFrame = 0;
    this._pending = [];
    this._text = '';
  }

  async open() {
    await this.port.open({ baudRate: 115200 });
    try { await this.port.setSignals({ dataTerminalReady: true, requestToSend: true }); } catch (_) {}
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this._loop();
    // Uno / Nano restart when the port opens: give the board time to boot, then ask who it is.
    for (let i = 0; i < 12 && !this.info; i++) {
      await this.send('?').catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!this.info) throw new Error('nofirmware');
    return this.info;
  }

  async close() {
    this.closed = true;
    try { await this.reader?.cancel(); } catch (_) {}
    try { this.reader?.releaseLock(); } catch (_) {}
    try { this.writer?.releaseLock(); } catch (_) {}
    try { await this.port.close(); } catch (_) {}
  }

  async _loop() {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this._text += dec.decode(value, { stream: true });
        let i;
        while ((i = this._text.indexOf('\n')) >= 0) {
          const line = this._text.slice(0, i).trim();
          this._text = this._text.slice(i + 1);
          if (line) this._line(line);
        }
      }
    } catch (_) { /* unplugged */ }
    if (!this.closed) this.dispatchEvent(new Event('lost'));
  }

  _line(line) {
    const f = line.split(',');
    switch (f[0]) {
      case 'I':
        if (f[1] !== 'RechargeRC') return;
        this.info = { version: f[2], board: f[3], mode: +f[4], channels: +f[5] };
        this.dispatchEvent(new Event('info'));
        return;
      case 'C': {
        const flags = +f[1];
        this.ok = (flags & 1) !== 0;
        this.failsafe = (flags & 2) !== 0;
        for (let c = 0; c < 16; c++) this.channels[c] = +f[2 + c] || 0;
        this.lastFrame = performance.now();
        this.dispatchEvent(new Event('frame'));
        return;
      }
      case 'X': this.axes = f.slice(1).map(Number); return;
      case 'K': this.cal[+f[1] - 1] = { lo: +f[2], mid: +f[3], hi: +f[4], rev: +f[5] === 1 }; return;
      case 'OK': case 'ERR': {
        const p = this._pending.shift();
        if (p) (f[0] === 'OK' ? p.resolve() : p.reject(new Error(f[1] || 'error')));
        return;
      }
    }
  }

  async send(text) { await this.writer.write(new TextEncoder().encode(text + '\n')); }

  /** A command answered with OK / ERR. */
  command(text) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { const i = this._pending.indexOf(entry); if (i >= 0) this._pending.splice(i, 1); reject(new Error('timeout')); }, 2000);
      const entry = { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
      this._pending.push(entry);
      this.send(text).catch(entry.reject);
    });
  }

  setMode(mode) { return this.command(`M,${mode}`).then(() => { if (this.info) this.info.mode = mode; }); }
  setCal(ch, c) { return this.command(`K,${ch},${Math.round(c.lo)},${Math.round(c.mid)},${Math.round(c.hi)},${c.rev ? 1 : 0}`); }
  setAxis(axis, ch) { return this.command(`A,${axis},${ch}`); }
  async readCal() { this.cal = []; await this.send('k'); await new Promise((r) => setTimeout(r, 300)); return this.cal; }
  get live() { return performance.now() - this.lastFrame < 500; }
}

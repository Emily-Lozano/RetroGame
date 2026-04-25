// =============================================================
// Micro:bit bridge — Web Serial API.
// Wire protocol (newline-delimited ASCII):
//
//   PC -> micro:bit:
//     R\n  → row-clear beep
//     W\n  → win jingle
//     L\n  → lose jingle
//     T\n  → theme-change chime
//
//   micro:bit -> PC:
//     P\n  → pause toggle (sent on shake)
//
// Web Serial works in Chromium-based browsers (Chrome, Edge, Brave, Opera)
// and requires HTTPS or localhost. The user must click "Connect Micro:bit"
// from a user gesture so the OS chooser appears.
// =============================================================

class MicrobitBridge {
  constructor({ onShake, onConnect, onDisconnect, onLog }) {
    this.onShake = onShake || (() => {});
    this.onConnect = onConnect || (() => {});
    this.onDisconnect = onDisconnect || (() => {});
    this.onLog = onLog || (() => {});
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.connected = false;
  }

  isSupported() {
    return 'serial' in navigator;
  }

  async connect() {
    if (!this.isSupported()) {
      this.onLog('Web Serial not supported in this browser. Use Chrome/Edge.');
      return false;
    }
    try {
      // micro:bit USB-CDC IDs (mbed DAPLink): 0x0d28 / 0x0204
      this.port = await navigator.serial.requestPort({
        filters: [{ usbVendorId: 0x0d28 }],
      });
      await this.port.open({ baudRate: 115200 });
      this.connected = true;

      const textEncoder = new TextEncoderStream();
      textEncoder.readable.pipeTo(this.port.writable);
      this.writer = textEncoder.writable.getWriter();

      const textDecoder = new TextDecoderStream();
      this.port.readable.pipeTo(textDecoder.writable);
      this.reader = textDecoder.readable.getReader();

      this.onConnect();
      this.onLog('micro:bit connected');
      this.readLoop();
      return true;
    } catch (e) {
      this.onLog('Connect failed: ' + e.message);
      return false;
    }
  }

  async readLoop() {
    let buf = '';
    try {
      while (this.connected) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (!value) continue;
        buf += value;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          this.handleLine(line);
        }
      }
    } catch (e) {
      this.onLog('Read loop error: ' + e.message);
    } finally {
      this.connected = false;
      this.onDisconnect();
    }
  }

  handleLine(line) {
    // Be tolerant of MicroPython REPL noise — only react to known tokens.
    if (line === 'P' || line.endsWith(' P') || line === 'PAUSE') {
      this.onShake();
    }
  }

  async send(cmd) {
    if (!this.connected || !this.writer) return;
    try { await this.writer.write(cmd + '\n'); }
    catch (e) { this.onLog('send err: ' + e.message); }
  }

  // High-level audio cue helpers
  beepRowClear()  { this.send('R'); }
  beepWin()       { this.send('W'); }
  beepLose()      { this.send('L'); }
  beepTheme()     { this.send('T'); }

  async disconnect() {
    this.connected = false;
    try { if (this.reader) await this.reader.cancel(); } catch {}
    try { if (this.writer) await this.writer.close(); } catch {}
    try { if (this.port) await this.port.close(); } catch {}
    this.port = null;
    this.onDisconnect();
  }
}

window.MicrobitBridge = MicrobitBridge;

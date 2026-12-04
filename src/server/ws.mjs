// 原生 RFC 6455 WebSocket 服务端实现（零外部依赖，挂载于 node:http Server upgrade 事件）。
import { createHash } from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 256 * 1024;
const LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

function computeAcceptKey(key) {
  return createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64');
}

export function encodeFrame(opcode, payloadBuf = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function rejectUpgrade(socket, statusCode, reason) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${reason}`);
  } catch { /* 忽略 */ }
  socket.destroy();
}

export class WsConnection {
  constructor(socket) {
    this.socket = socket;
    this.open = true;
    this._buffer = Buffer.alloc(0);
    this._fragOpcode = 0;
    this._fragChunks = [];
    this._listeners = { message: [], close: [], error: [] };
    this._pingTimer = setInterval(() => {
      if (this.open) this.ping();
    }, 25000);
    this._pingTimer.unref?.();

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => {
      for (const fn of this._listeners.error) fn(err);
      this._finish(1006, 'socket error');
    });
    socket.on('close', () => this._finish(1000, 'closed'));
  }

  on(event, fn) {
    if (this._listeners[event]) this._listeners[event].push(fn);
    return this;
  }

  sendText(text) {
    if (!this.open || this.socket.destroyed) return false;
    try {
      this.socket.write(encodeFrame(0x1, Buffer.from(String(text), 'utf8')));
      return true;
    } catch {
      this._finish(1006, 'write failed');
      return false;
    }
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  ping() {
    if (!this.open || this.socket.destroyed) return;
    try {
      this.socket.write(encodeFrame(0x9, Buffer.alloc(0)));
    } catch { /* 忽略 */ }
  }

  close(code = 1000, reason = '') {
    if (!this.open) return;
    const reasonBuf = Buffer.from(String(reason).slice(0, 100), 'utf8');
    const body = Buffer.allocUnsafe(2 + reasonBuf.length);
    body.writeUInt16BE(code, 0);
    reasonBuf.copy(body, 2);
    try {
      if (!this.socket.destroyed) {
        this.socket.write(encodeFrame(0x8, body));
        this.socket.end();
      }
    } catch { /* 忽略 */ }
    this._finish(code, reason);
  }

  _finish(code, reason) {
    if (!this.open) return;
    this.open = false;
    clearInterval(this._pingTimer);
    for (const fn of this._listeners.close) {
      try { fn(code, reason); } catch { /* 忽略 */ }
    }
  }

  _emitMessage(text) {
    for (const fn of this._listeners.message) {
      try { fn(text); } catch { /* 忽略 */ }
    }
  }

  _onData(chunk) {
    if (!this.open) return;
    this._buffer = this._buffer.length ? Buffer.concat([this._buffer, chunk]) : chunk;
    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, 'frame too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, 'frame too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this._buffer.length < totalLen) return;

      const maskKey = masked ? this._buffer.subarray(offset, offset + 4) : null;
      const dataStart = offset + maskLen;
      const payload = Buffer.allocUnsafe(payloadLen);
      this._buffer.copy(payload, 0, dataStart, totalLen);
      this._buffer = this._buffer.subarray(totalLen);

      if (masked && maskKey) {
        for (let i = 0; i < payloadLen; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        this.close(code, reason);
        return;
      }
      if (opcode === 0x9) {
        try { this.socket.write(encodeFrame(0xa, payload)); } catch { /* 忽略 */ }
        continue;
      }
      if (opcode === 0xa) continue;

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._emitMessage(payload.toString('utf8'));
        } else {
          this._fragOpcode = opcode;
          this._fragChunks = [payload];
        }
      } else if (opcode === 0x0 && this._fragOpcode) {
        this._fragChunks.push(payload);
        const sum = this._fragChunks.reduce((acc, b) => acc + b.length, 0);
        if (sum > MAX_FRAME_BYTES) {
          this.close(1009, 'message too large');
          return;
        }
        if (fin) {
          const full = Buffer.concat(this._fragChunks);
          this._fragOpcode = 0;
          this._fragChunks = [];
          this._emitMessage(full.toString('utf8'));
        }
      }
    }
  }
}

export function attachWebSocketServer(httpServer, { onUpgrade }) {
  const connections = new Set();

  const handler = (req, socket, head) => {
    const host = req.headers.host;
    if (!host || !LOCAL_HOST_RE.test(host)) {
      return rejectUpgrade(socket, 403, 'Forbidden Host');
    }
    const origin = req.headers.origin;
    if (origin && origin !== `http://${host}` && origin !== `https://${host}`) {
      return rejectUpgrade(socket, 403, 'Forbidden Origin');
    }
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    const wsKey = req.headers['sec-websocket-key'];
    if (upgrade !== 'websocket' || !wsKey) {
      return rejectUpgrade(socket, 400, 'Bad Request');
    }

    const url = new URL(req.url, `http://${host}`);
    const verdict = onUpgrade ? onUpgrade({ req, url }) : { ok: true };
    if (!verdict || !verdict.ok) {
      return rejectUpgrade(socket, verdict?.status || 404, verdict?.reason || 'Not Found');
    }

    const accept = computeAcceptKey(wsKey);
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n');

    socket.setNoDelay?.(true);
    socket.write(headers);

    const conn = new WsConnection(socket);
    connections.add(conn);
    conn.on('close', () => connections.delete(conn));
    if (head && head.length) conn._onData(head);
    if (typeof verdict.onConnect === 'function') {
      verdict.onConnect(conn);
    }
  };

  httpServer.on('upgrade', handler);

  return {
    connections,
    closeAll() {
      for (const c of [...connections]) c.close(1001, 'server closing');
      httpServer.off('upgrade', handler);
    },
  };
}

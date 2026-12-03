/**
 * The least of MQTT 3.1.1 a call display needs, over a stream the caller
 * opens (TCP to 1883, TLS to 8883): connect, with a user and password if
 * the broker asks, subscribe to one topic, keep the connection alive and
 * hand on every message that arrives. QoS 0 only. No dependency: the
 * protocol's packets are a few bytes each.
 *
 * Taken from kiosko-plugin-3d-printer (same author, MIT), where it talks to
 * Bambu Lab printers' brokers.
 */
import { EventEmitter } from 'node:events';
import type { Duplex } from 'node:stream';

/** Packet types (the high four bits of the first byte). */
export const MqttType = { CONNECT: 1, CONNACK: 2, PUBLISH: 3, SUBSCRIBE: 8, SUBACK: 9, PINGREQ: 12, PINGRESP: 13, DISCONNECT: 14 } as const;
const Type = MqttType;

/** MQTT's "remaining length": 7 bits a byte, the high bit saying another follows. */
export function encodeLength(n: number): Buffer {
  const out: number[] = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return Buffer.from(out);
}

const str = (s: string) => {
  const b = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length);
  return Buffer.concat([len, b]);
};

const packet = (first: number, body: Buffer) => Buffer.concat([Buffer.from([first]), encodeLength(body.length), body]);

export function connectPacket(o: { clientId: string; username?: string; password?: string; keepAliveS: number }): Buffer {
  let flags = 0x02; // clean session
  if (o.username !== undefined) flags |= 0x80;
  if (o.password !== undefined) flags |= 0x40;
  const keep = Buffer.alloc(2);
  keep.writeUInt16BE(o.keepAliveS);
  const body = Buffer.concat([str('MQTT'), Buffer.from([4, flags]), keep, str(o.clientId), ...(o.username !== undefined ? [str(o.username)] : []), ...(o.password !== undefined ? [str(o.password)] : [])]);
  return packet(Type.CONNECT << 4, body);
}

export function subscribePacket(id: number, topic: string): Buffer {
  const pid = Buffer.alloc(2);
  pid.writeUInt16BE(id);
  return packet((Type.SUBSCRIBE << 4) | 0x02, Buffer.concat([pid, str(topic), Buffer.from([0])]));
}

export function publishPacket(topic: string, payload: string | Buffer): Buffer {
  return packet(Type.PUBLISH << 4, Buffer.concat([str(topic), typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload]));
}

export const pingPacket = () => Buffer.from([Type.PINGREQ << 4, 0]);
export const disconnectPacket = () => Buffer.from([Type.DISCONNECT << 4, 0]);

export interface Packet {
  type: number;
  flags: number;
  body: Buffer;
}

/** Splits a byte stream into packets: whole ones out, the rest kept for the next chunk. */
export class PacketReader {
  private buf: Buffer = Buffer.alloc(0);
  private readonly max: number;
  /** `max`: largest packet accepted. A call is a few hundred bytes; anything near this is not one. */
  constructor(max = 256 * 1024) {
    this.max = max;
  }

  push(chunk: Buffer): Packet[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: Packet[] = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let len = 0;
      let mul = 1;
      let i = 1;
      let complete = false;
      for (; i < Math.min(this.buf.length, 5); i++) {
        const byte = this.buf[i]!;
        len += (byte & 0x7f) * mul;
        mul *= 128;
        if (!(byte & 0x80)) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        if (this.buf.length >= 5) throw new Error('MQTT: malformed length');
        break;
      }
      if (len > this.max) throw new Error(`MQTT: a packet of ${len} bytes`);
      const start = i + 1;
      if (this.buf.length < start + len) break;
      const first = this.buf[0]!;
      out.push({ type: first >> 4, flags: first & 0x0f, body: this.buf.subarray(start, start + len) });
      this.buf = this.buf.subarray(start + len);
    }
    return out;
  }
}

/** A PUBLISH's topic and payload (QoS 0: no packet id). */
/** A PUBLISH's topic, payload and retain flag (a message the broker kept and replays on subscribing). */
export function readPublish(p: Packet): { topic: string; payload: Buffer; retained: boolean } {
  const n = p.body.readUInt16BE(0);
  const topic = p.body.subarray(2, 2 + n).toString('utf8');
  const qos = (p.flags >> 1) & 0x03;
  return { topic, payload: p.body.subarray(2 + n + (qos > 0 ? 2 : 0)), retained: (p.flags & 0x01) === 1 };
}

export interface ClientEvents {
  message: [topic: string, payload: Buffer, retained: boolean];
  close: [error?: Error];
}

/**
 * One MQTT session on an open stream. `connect` resolves once the broker
 * accepts (or rejects with its reason); messages arrive as `message`; any
 * failure or the stream ending is `close`, once.
 */
export class MqttClient extends EventEmitter<ClientEvents> {
  private readonly reader = new PacketReader();
  private ping: NodeJS.Timeout | undefined;
  private closed = false;
  private nextId = 1;
  private readonly stream: Duplex;

  constructor(stream: Duplex) {
    super();
    this.stream = stream;
    stream.on('data', (chunk: Buffer) => {
      try {
        for (const p of this.reader.push(chunk)) this.handle(p);
      } catch (err) {
        this.close(err as Error);
      }
    });
    stream.on('error', (err) => this.close(err));
    stream.on('close', () => this.close());
  }

  private acked?: { ok: () => void; fail: (e: Error) => void };

  connect(o: { clientId: string; username?: string; password?: string; keepAliveS?: number; timeoutMs?: number }): Promise<void> {
    const keepAliveS = o.keepAliveS ?? 60;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('MQTT: no answer to connect')), o.timeoutMs ?? 10_000);
      timer.unref?.();
      this.acked = {
        ok: () => {
          clearTimeout(timer);
          this.ping = setInterval(() => this.write(pingPacket()), (keepAliveS * 1000) / 2);
          this.ping.unref?.();
          ok();
        },
        fail: (e) => {
          clearTimeout(timer);
          fail(e);
        },
      };
      this.once('close', (e) => this.acked?.fail(e ?? new Error('MQTT: connection closed')));
      this.write(connectPacket({ clientId: o.clientId, keepAliveS, ...(o.username !== undefined ? { username: o.username } : {}), ...(o.password !== undefined ? { password: o.password } : {}) }));
    });
  }

  subscribe(topic: string): void {
    this.write(subscribePacket(this.nextId++, topic));
  }

  publish(topic: string, payload: string): void {
    this.write(publishPacket(topic, payload));
  }

  end(): void {
    if (this.closed) return;
    this.write(disconnectPacket());
    this.stream.end();
    this.close();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private write(b: Buffer): void {
    if (!this.closed) this.stream.write(b);
  }

  private handle(p: Packet): void {
    switch (p.type) {
      case Type.CONNACK: {
        const code = p.body[1] ?? 0;
        const why = ['', 'unacceptable protocol', 'client id refused', 'server unavailable', 'bad user name or password', 'not authorised'][code] ?? `code ${code}`;
        if (code === 0) this.acked?.ok();
        else {
          this.acked?.fail(Object.assign(new Error(`MQTT: ${why}`), { refused: code === 4 || code === 5 }));
          this.close();
        }
        this.acked = undefined;
        break;
      }
      case Type.PUBLISH: {
        const { topic, payload, retained } = readPublish(p);
        this.emit('message', topic, payload, retained);
        break;
      }
      default:
        // SUBACK, PINGRESP: nothing to do.
        break;
    }
  }

  private close(err?: Error): void {
    if (this.closed) return;
    this.closed = true;
    if (this.ping) clearInterval(this.ping);
    this.stream.destroy();
    this.emit('close', err);
  }
}


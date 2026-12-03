import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { test } from 'node:test';
import { encodeLength, MqttType, PacketReader, publishPacket } from './mqtt.ts';
import { at, bounded, brokerOf, callsOf, forgetMqtt, forgetQueue, KEEP, payloadOf, queueSource, timeOf, watchBroker, type MqttData } from './sources.ts';

// ---------- A broker of a few lines, speaking MQTT 3.1.1 as the standard says ----------

interface Broker {
  port: number;
  connections: number;
  close: () => Promise<void>;
}

/** `onSubscribed(socket, n)`: what the broker does once the n-th client (from 1) has subscribed. `code`: its CONNACK return code. */
async function broker(o: { code?: number; onSubscribed?: (s: Socket, n: number) => void; user?: { name: string; password: string } }): Promise<Broker> {
  const sockets = new Set<Socket>();
  const b = { connections: 0 } as Broker;
  const server: Server = createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => undefined);
    const n = ++b.connections;
    const reader = new PacketReader();
    s.on('data', (chunk) => {
      for (const p of reader.push(chunk)) {
        if (p.type === MqttType.CONNECT) {
          let code = o.code ?? 0;
          if (o.user) {
            const text = p.body.toString('latin1');
            if (!text.includes(o.user.name) || !text.includes(o.user.password)) code = 5;
          }
          s.write(Buffer.from([MqttType.CONNACK << 4, 2, 0, code]));
          if (code) s.end();
        } else if (p.type === MqttType.SUBSCRIBE) {
          s.write(Buffer.from([MqttType.SUBACK << 4, 3, p.body[0]!, p.body[1]!, 0]));
          o.onSubscribed?.(s, n);
        }
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  b.port = (server.address() as AddressInfo).port;
  b.close = () =>
    new Promise((ok) => {
      for (const s of sockets) s.destroy();
      server.close(() => ok());
    });
  return b;
}

/** A PUBLISH, retained or not. */
const publish = (topic: string, payload: unknown, retained = false) => {
  const p = publishPacket(topic, JSON.stringify(payload));
  if (retained) p[0] = p[0]! | 0x01;
  return p;
};

const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const open = ({ host, port }: { host: string; port: number }) => connect({ host, port });

test('brokerOf, payloadOf, bounded', () => {
  assert.deepEqual(brokerOf('mqtt://192.168.1.10'), { host: '192.168.1.10', port: 1883, tls: false });
  assert.deepEqual(brokerOf('mqtts://broker.lan:8884/'), { host: 'broker.lan', port: 8884, tls: true });
  assert.deepEqual(brokerOf('tcp://[fd00::5]:1883'), { host: 'fd00::5', port: 1883, tls: false });
  assert.equal(brokerOf('http://broker.lan'), null);
  assert.equal(brokerOf('mqtt://h:99999'), null);
  assert.deepEqual(payloadOf(Buffer.from(' {"id":"A","to":"x"} ')), { id: 'A', to: 'x' });
  assert.equal(payloadOf(Buffer.from('A-042 to room 3')), undefined, 'plain text is not a call');
  assert.equal(payloadOf(Buffer.from('{broken')), undefined);
  const many = Array.from({ length: KEEP.events + 10 }, (_, i) => ({ at: i, payload: { id: String(i), to: 'x' } }));
  const kept = bounded(many);
  assert.equal(kept.length, KEEP.events);
  assert.equal(kept.at(-1)!.at, KEEP.events + 9, 'the newest are kept');
});

test('MQTT: subscribes, takes calls as they come, a retained one as quiet', async () => {
  forgetMqtt();
  const b = await broker({ onSubscribed: (s) => {
    s.write(publish('clinic/calls', { id: 'A-040', to: 'Box 1' }, true));
    setTimeout(() => s.write(publish('clinic/calls', { id: 'A-041', to: 'Consulta 3' })), 50);
    setTimeout(() => s.write(publish('clinic/calls', 'not json')), 80);
  } });
  const seen: MqttData[] = [];
  const stop = watchBroker({ broker: { host: '127.0.0.1', port: b.port, tls: false }, topic: 'clinic/calls', insecure: false, key: 'one', log: () => undefined, open }, (d) => seen.push(d));
  try {
    await until(() => (seen.at(-1)?.events.length ?? 0) >= 2);
    const last = seen.at(-1)!;
    assert.equal(last.state, 'ok');
    assert.deepEqual(last.events.map((e) => [(e.payload as { id: string }).id, !!e.quiet]), [
      ['A-040', true],
      ['A-041', false],
    ]);
    assert.equal(seen[0]!.state, 'connecting');
  } finally {
    stop();
    await b.close();
  }
});

test('MQTT: a refused login is said once, and not retried in a hurry', async () => {
  forgetMqtt();
  const b = await broker({ user: { name: 'kiosko', password: 'right' } });
  const seen: MqttData[] = [];
  const logs: string[] = [];
  const stop = watchBroker({ broker: { host: '127.0.0.1', port: b.port, tls: false }, topic: 't', username: 'kiosko', password: 'wrong', insecure: false, key: 'refused', log: (m) => logs.push(m), open }, (d) => seen.push(d));
  try {
    await until(() => seen.some((d) => d.state === 'error'));
    await new Promise((r) => setTimeout(r, 1500));
    assert.match(seen.find((d) => d.state === 'error')!.error!, /not authorised/);
    assert.equal(b.connections, 1, 'waits minutes before trying a refused password again');
    assert.equal(logs.length, 1);
    assert.ok(!logs[0]!.includes('wrong'), 'the password is never in the log');
  } finally {
    stop();
    await b.close();
  }
});

test('MQTT: when the broker drops the connection, it comes back and keeps what it had', async () => {
  forgetMqtt();
  const b = await broker({ onSubscribed: (s, n) => {
    if (n === 1) {
      s.write(publish('t', { id: 'A', to: 'x' }));
      setTimeout(() => s.destroy(), 50);
    } else s.write(publish('t', { id: 'B', to: 'y' }));
  } });
  const seen: MqttData[] = [];
  const stop = watchBroker({ broker: { host: '127.0.0.1', port: b.port, tls: false }, topic: 't', insecure: false, key: 'again', log: () => undefined, open }, (d) => seen.push(d));
  try {
    await until(() => (seen.at(-1)?.events.length ?? 0) >= 2, 6000);
    assert.equal(b.connections, 2);
    assert.ok(seen.some((d) => d.state === 'error'), 'the drop is said');
    assert.equal(seen.at(-1)!.state, 'ok');
    assert.deepEqual(seen.at(-1)!.events.map((e) => (e.payload as { id: string }).id), ['A', 'B']);
  } finally {
    stop();
    await b.close();
  }
});

test('at and timeOf: the small paths and times a queue system gives', () => {
  const doc = { data: { calls: [{ ticket: 'A', room: { name: 'Box 2' } }] } };
  assert.equal(at(doc, '$.data.calls[0].ticket'), 'A');
  assert.equal(at(doc, 'data.calls[0].room.name'), 'Box 2');
  assert.equal(at(doc, 'data.missing.x'), undefined);
  const list = [1, 2];
  assert.equal(at(list, ''), list);
  assert.equal(at(list, '$'), list);
  assert.equal(timeOf(1_762_336_800), 1_762_336_800_000, 'seconds');
  assert.equal(timeOf(1_762_336_800_000), 1_762_336_800_000);
  assert.equal(timeOf('2026-11-05T10:00:00Z'), Date.parse('2026-11-05T10:00:00Z'));
  assert.equal(timeOf('1762336800'), 1_762_336_800_000);
  assert.equal(timeOf('soon'), undefined);
});

test('callsOf: fields by the options, times or first sight, and a missing list said', () => {
  const answer = { data: { calls: [{ ticket: 'A-1', room: 'Box 2', at: '2026-11-05T10:00:00Z' }, { ticket: 'B-2', room: 'Desk 1' }, { ticket: 'no room' }] } };
  const calls = callsOf(answer, { list: 'data.calls', idField: 'ticket', toField: 'room', timeField: 'at' }, () => 42);
  assert.deepEqual(calls, [
    { id: 'A-1', to: 'Box 2', at: Date.parse('2026-11-05T10:00:00Z') },
    { id: 'B-2', to: 'Desk 1', at: 42 },
  ]);
  assert.throws(() => callsOf({ items: [] }, { list: 'calls' }, () => 0), /no list at "calls"/);
});

test('queue source: reads the list with its token; when it fails, keeps the last calls; without an address, off', async () => {
  forgetQueue();
  let fail = false;
  let auth = '';
  const server = createHttpServer((req, res) => {
    auth = req.headers.authorization ?? '';
    if (fail) {
      res.writeHead(500);
      return res.end('down');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ calls: [{ id: 'A-042', to: 'Consulta 3', service: 'Análisis' }] }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/calls`;
  const logs: string[] = [];
  const ctx = (options: Record<string, unknown>) => ({ options: { list: 'calls', idField: 'id', toField: 'to', serviceField: 'service', noteField: 'note', timeField: 'at', ...options }, signal: new AbortController().signal, intervalMs: 5000, timeoutMs: 10_000, log: (m: string) => logs.push(m) }) as never;
  try {
    const off = await queueSource.read!(ctx({ url: '' }));
    assert.deepEqual(off, { state: 'off', calls: [] });
    const ok = await queueSource.read!(ctx({ url, token: 'secret-token' }));
    assert.equal(ok.state, 'ok');
    assert.deepEqual(ok.calls.map((c) => [c.id, c.to, c.service]), [['A-042', 'Consulta 3', 'Análisis']]);
    assert.equal(auth, 'Bearer secret-token');
    const firstAt = ok.calls[0]!.at;
    fail = true;
    const down = await queueSource.read!(ctx({ url, token: 'secret-token' }));
    const downAgain = await queueSource.read!(ctx({ url, token: 'secret-token' }));
    assert.equal(down.state, 'error');
    assert.deepEqual(down.calls.map((c) => c.id), ['A-042'], 'the last calls stay on screen');
    assert.equal(downAgain.calls[0]!.at, firstAt, 'and keep when they were first seen');
    assert.equal(logs.length, 1, 'the failure is said once, not every few seconds');
    assert.ok(!logs.join(' ').includes('secret-token'));
  } finally {
    server.close();
  }
});

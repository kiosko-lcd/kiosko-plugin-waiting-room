/**
 * Where calls come from, besides Kiosko's own pushes (`core/push`, read by
 * the widgets directly): an MQTT topic, for queue systems, Node-RED or Home
 * Assistant on another machine; and a queue system's JSON list of the calls
 * standing, asked every few seconds. Both reach out from Kiosko, so they work
 * from anywhere on the network, where pushes only take this computer.
 *
 * Neither ever fails: a broker or a queue system that is down is said in the
 * data (`state: 'error'`), and the calls known so far stay. A source that
 * failed would take every call display that reads it off the screen.
 */
import { connect as tcpConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { Duplex } from 'node:stream';
import * as sdk from '@kiosko/sdk';
import { createHttp, defineSource, t } from '@kiosko/sdk';
import { clean, LIMITS, type CallEvent } from './calls.ts';
import { L } from './i18n.ts';
import { MqttClient } from './mqtt.ts';
import { VERSION } from './version.ts';

export const PUSH_SOURCE = 'core/push';
export const MQTT_SOURCE = 'waiting-room/mqtt';
export const QUEUE_SOURCE = 'waiting-room/queue';

const can = (c: string) => !!(sdk as { hasCapability?: (c: string) => boolean }).hasCapability?.(c);

/** How many events an MQTT topic keeps, and how many bytes they may take (as Kiosko's pushes). */
export const KEEP = { events: 240, bytes: 64 * 1024 };

export interface MqttData {
  state: 'off' | 'connecting' | 'ok' | 'error';
  error?: string;
  events: CallEvent[];
}

export interface QueueCall {
  id: string;
  to: string;
  service?: string;
  note?: string;
  at: number;
}

export interface QueueData {
  state: 'off' | 'ok' | 'error';
  error?: string;
  /** When the list was last read. */
  at?: number;
  calls: QueueCall[];
}

const sizeOf = (v: unknown) => {
  try {
    return JSON.stringify(v)?.length ?? 0;
  } catch {
    return Infinity;
  }
};

/** Keeps the newest events within `KEEP`. */
export function bounded(events: CallEvent[]): CallEvent[] {
  const out = events.slice(-KEEP.events);
  let bytes = out.reduce((s, e) => s + sizeOf(e.payload), 0);
  while (out.length > 1 && bytes > KEEP.bytes) bytes -= sizeOf(out.shift()!.payload);
  return out;
}

/** A message's payload as a call payload: JSON, or nothing (plain text is not a call). */
export function payloadOf(buf: Buffer): unknown {
  const text = buf.toString('utf8').trim();
  if (!text || (text[0] !== '{' && text[0] !== '[')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `mqtt://host[:port]` or `mqtts://host[:port]` (also `tcp://`, `ssl://`, `tls://`). */
export function brokerOf(url: string): { host: string; port: number; tls: boolean } | null {
  const m = /^(mqtts?|tcp|ssl|tls):\/\/(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?\/?$/i.exec(url.trim());
  if (!m) return null;
  const tls = /^(mqtts|ssl|tls)$/i.test(m[1]!);
  const port = m[3] ? Number(m[3]) : tls ? 8883 : 1883;
  if (!(port > 0 && port < 65536)) return null;
  return { host: m[2]!.replace(/^\[|\]$/g, ''), port, tls };
}

export type Opener = (o: { host: string; port: number; tls: boolean; insecure: boolean }) => Duplex;
export const openBroker: Opener = ({ host, port, tls, insecure }) =>
  tls ? tlsConnect({ host, port, rejectUnauthorized: !insecure, ...(/^[\d.]+$|:/.test(host) ? {} : { servername: host }) }) : tcpConnect({ host, port });

/** What each topic has received, across reconnections and reloads of the source. */
const kept = new Map<string, CallEvent[]>();
/** For tests. */
export const forgetMqtt = () => kept.clear();

const sleep = (ms: number, signal: { stopped: boolean }) =>
  new Promise<void>((ok) => {
    const timer = setTimeout(ok, ms);
    timer.unref?.();
    const check = setInterval(() => {
      if (signal.stopped) {
        clearTimeout(timer);
        clearInterval(check);
        ok();
      }
    }, 200);
    check.unref?.();
    setTimeout(() => clearInterval(check), ms + 50).unref?.();
  });

const mqttOptions = t.object({
  url: t.string({
    format: 'url',
    placeholder: 'mqtt://192.168.1.10:1883',
    risk: 'network',
    label: L('Broker', 'Bróker', 'Broker', '代理服务器', '代理伺服器'),
    help: L(
      'mqtt://host:1883, or mqtts://host:8883 for TLS. Empty: no MQTT.',
      'mqtt://equipo:1883, o mqtts://equipo:8883 con TLS. Vacío: sin MQTT.',
      'mqtt://host:1883 oder mqtts://host:8883 für TLS. Leer: kein MQTT.',
      'mqtt://主机:1883，或使用 TLS 的 mqtts://主机:8883。留空表示不用 MQTT。',
      'mqtt://主機:1883，或使用 TLS 的 mqtts://主機:8883。留空表示不用 MQTT。',
    ),
  }),
  topic: t.string({
    default: 'waiting-room/calls',
    label: L('Topic', 'Tema', 'Topic', '主题', '主題'),
    help: L(
      'Where calls are published, as JSON. + and # wildcards work (clinic/+/calls).',
      'Dónde se publican las llamadas, en JSON. Valen los comodines + y # (clinica/+/llamadas).',
      'Wo Aufrufe als JSON veröffentlicht werden. Platzhalter + und # gehen (praxis/+/aufrufe).',
      '叫号以 JSON 发布的位置。可使用 + 和 # 通配符（clinic/+/calls）。',
      '叫號以 JSON 發布的位置。可使用 + 和 # 萬用字元（clinic/+/calls）。',
    ),
  }),
  username: t.string({ label: L('User', 'Usuario', 'Benutzer', '用户名', '使用者名稱') }),
  password: t.string({ secret: true, label: L('Password', 'Contraseña', 'Passwort', '密码', '密碼') }),
  insecureTls: t.boolean({
    advanced: true,
    label: L('Accept a self-signed certificate', 'Aceptar un certificado autofirmado', 'Selbstsigniertes Zertifikat akzeptieren', '接受自签名证书', '接受自簽憑證'),
    help: L(
      'With mqtts only, for a broker on your own network whose certificate no one signed.',
      'Solo con mqtts, para un bróker de tu red cuyo certificado no firmó nadie.',
      'Nur mit mqtts, für einen Broker im eigenen Netz, dessen Zertifikat niemand signiert hat.',
      '仅限 mqtts，用于本地网络中证书未经签发的代理服务器。',
      '僅限 mqtts，用於本地網路中憑證未經簽發的代理伺服器。',
    ),
  }),
});

export const mqttSource = defineSource<typeof mqttOptions, MqttData>({
  id: 'mqtt',
  name: L('Calls by MQTT', 'Llamadas por MQTT', 'Aufrufe per MQTT', '通过 MQTT 叫号', '透過 MQTT 叫號'),
  description: L(
    'Calls published as JSON to an MQTT topic, by a queue system, Node-RED or Home Assistant on any machine of the network.',
    'Llamadas publicadas en JSON en un tema MQTT, desde un sistema de turnos, Node-RED o Home Assistant en cualquier equipo de la red.',
    'Aufrufe als JSON in einem MQTT-Topic, von einem Aufrufsystem, Node-RED oder Home Assistant auf einem beliebigen Rechner im Netz.',
    '由叫号系统、Node-RED 或 Home Assistant 在网络中任何设备上以 JSON 发布到 MQTT 主题的叫号。',
    '由叫號系統、Node-RED 或 Home Assistant 在網路中任何裝置上以 JSON 發布到 MQTT 主題的叫號。',
  ),
  profiles: can('profiles'),
  options: mqttOptions,
  watch(ctx, emit) {
    const o = ctx.options;
    const url = o.url?.trim();
    if (!url) {
      emit({ state: 'off', events: [] });
      return () => undefined;
    }
    const broker = brokerOf(url);
    if (!broker) {
      emit({ state: 'error', error: `not an MQTT address: ${url}`, events: [] });
      return () => undefined;
    }
    return watchBroker({ broker, topic: o.topic?.trim() || 'waiting-room/calls', ...(o.username ? { username: o.username } : {}), ...(o.password ? { password: o.password } : {}), insecure: !!o.insecureTls, key: `${ctx.profile ?? ''}|${url}|${o.topic}`, log: (m) => ctx.log(m) }, emit);
  },
  demo: () => ({ state: 'off', events: [] }),
});

/** Keeps a subscription open, reconnecting with growing pauses (1 s to 1 min; 5 min after a refused login). */
export function watchBroker(
  o: { broker: { host: string; port: number; tls: boolean }; topic: string; username?: string; password?: string; insecure: boolean; key: string; log: (m: string) => void; open?: Opener; now?: () => number },
  emit: (d: MqttData) => void,
): () => void {
  const now = o.now ?? Date.now;
  const stop = { stopped: false };
  let client: MqttClient | null = null;
  let events = kept.get(o.key) ?? [];
  let said = '';
  const say = (state: MqttData['state'], error?: string) => {
    emit({ state, ...(error ? { error } : {}), events });
    // The log hears of a problem once, and of it going away.
    const next = state === 'error' ? `error: ${error}` : state === 'ok' ? 'ok' : said;
    if (next !== said) {
      if (state === 'error') o.log(`MQTT ${o.broker.host}:${o.broker.port}: ${error}`);
      else if (said.startsWith('error')) o.log(`MQTT ${o.broker.host}:${o.broker.port}: connected again`);
      said = next;
    }
  };
  const loop = async () => {
    let pause = 1000;
    while (!stop.stopped) {
      say(said.startsWith('error') ? 'error' : 'connecting', said.startsWith('error') ? said.slice(7) : undefined);
      let refused = false;
      try {
        const stream = (o.open ?? openBroker)({ host: o.broker.host, port: o.broker.port, tls: o.broker.tls, insecure: o.insecure });
        const c = new MqttClient(stream);
        client = c;
        const closed = new Promise<Error | undefined>((done) => c.once('close', done));
        c.on('message', (_topic, payload, retained) => {
          const p = payloadOf(payload);
          if (p === undefined) return;
          events = bounded([...events, { at: now(), payload: p, ...(retained ? { quiet: true } : {}) }]);
          kept.set(o.key, events);
          say('ok');
        });
        await c.connect({ clientId: `kiosko-waiting-room-${Math.random().toString(36).slice(2, 10)}`, ...(o.username ? { username: o.username } : {}), ...(o.password ? { password: o.password } : {}), keepAliveS: 60, timeoutMs: 10_000 });
        c.subscribe(o.topic);
        pause = 1000;
        say('ok');
        const err = await closed;
        if (stop.stopped) break;
        say('error', err?.message ?? 'connection closed');
      } catch (err) {
        if (stop.stopped) break;
        refused = !!(err as { refused?: boolean }).refused;
        say('error', err instanceof Error ? err.message : String(err));
      }
      client?.end();
      client = null;
      await sleep(refused ? 5 * 60_000 : pause, stop);
      pause = Math.min(60_000, pause * 2);
    }
  };
  void loop();
  return () => {
    stop.stopped = true;
    client?.end();
  };
}

// ---------- A queue system's list of calls, as JSON ----------

/** Reads a value at a simple path: `calls`, `$.data.calls`, `items[0].ticket`. */
export function at(obj: unknown, path: string): unknown {
  const p = path.trim().replace(/^\$\.?/, '');
  if (!p) return obj;
  let cur: unknown = obj;
  for (const part of p.split('.')) {
    const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(part);
    if (!m) return undefined;
    if (m[1]) cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[m[1]] : undefined;
    for (const i of m[2]!.matchAll(/\[(\d+)\]/g)) cur = Array.isArray(cur) ? cur[Number(i[1])] : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** A time from a queue system: epoch milliseconds or seconds, or an ISO date. */
export function timeOf(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    if (/^\d+$/.test(v.trim())) return timeOf(Number(v.trim()));
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : undefined;
  }
  return undefined;
}

const queueOptions = t.object({
  url: t.string({
    format: 'url',
    risk: 'network',
    placeholder: 'http://192.168.1.20/api/calls',
    label: L('Address of the list', 'Dirección de la lista', 'Adresse der Liste', '列表地址', '列表網址'),
    help: L(
      'Where your queue system says, as JSON, which calls stand now. Empty: not used.',
      'Donde tu sistema de turnos dice, en JSON, qué llamadas hay ahora. Vacío: no se usa.',
      'Wo dein Aufrufsystem als JSON sagt, welche Aufrufe gerade gelten. Leer: nicht genutzt.',
      '叫号系统以 JSON 提供当前叫号的地址。留空表示不用。',
      '叫號系統以 JSON 提供目前叫號的網址。留空表示不用。',
    ),
  }),
  token: t.string({ secret: true, label: L('Token', 'Token', 'Token', '令牌', '權杖'), help: L('Sent as Authorization: Bearer, if the list asks for one.', 'Se envía como Authorization: Bearer, si la lista lo pide.', 'Wird als Authorization: Bearer gesendet, falls die Liste eines verlangt.', '如列表需要，以 Authorization: Bearer 发送。', '如列表需要，以 Authorization: Bearer 傳送。') }),
  list: t.string({ default: 'calls', label: L('Path to the list', 'Ruta de la lista', 'Pfad zur Liste', '列表路径', '列表路徑'), help: L('In the answer: calls, $.data.calls… Empty: the answer is the list.', 'En la respuesta: calls, $.data.calls… Vacío: la respuesta es la lista.', 'In der Antwort: calls, $.data.calls … Leer: die Antwort ist die Liste.', '在回应中：calls、$.data.calls…… 留空表示回应本身就是列表。', '在回應中：calls、$.data.calls…… 留空表示回應本身就是列表。') }),
  idField: t.string({ default: 'id', label: L('Identifier field', 'Campo del identificador', 'Feld der Kennung', '号码字段', '號碼欄位') }),
  toField: t.string({ default: 'to', label: L('Destination field', 'Campo del destino', 'Feld des Ziels', '去向字段', '去向欄位') }),
  serviceField: t.string({ default: 'service', advanced: true, label: L('Service field', 'Campo del servicio', 'Feld des Dienstes', '科室字段', '科別欄位') }),
  noteField: t.string({ default: 'note', advanced: true, label: L('Note field', 'Campo de la nota', 'Feld der Notiz', '备注字段', '備註欄位') }),
  timeField: t.string({ default: 'at', advanced: true, label: L('Time field', 'Campo de la hora', 'Feld der Zeit', '时间字段', '時間欄位'), help: L('When it was called: epoch ms or s, or ISO. Missing: when Kiosko first saw it.', 'Cuándo se llamó: época en ms o s, o ISO. Si falta: cuando Kiosko la vio por primera vez.', 'Wann aufgerufen: Epoche in ms oder s, oder ISO. Fehlt sie: als Kiosko ihn zuerst sah.', '叫号时间：毫秒或秒级时间戳，或 ISO 格式。缺少时：Kiosko 第一次看到的时间。', '叫號時間：毫秒或秒級時間戳記，或 ISO 格式。缺少時：Kiosko 第一次看到的時間。') }),
});

const http = createHttp({ agent: `kiosko-plugin-waiting-room/${VERSION}` });
/** When each call of a list was first seen (lists that don't say when), and the last good list of each address. */
const firstSeen = new Map<string, number>();
const lastGood = new Map<string, QueueCall[]>();
const lastError = new Map<string, string>();
export const forgetQueue = () => {
  firstSeen.clear();
  lastGood.clear();
  lastError.clear();
};

/** The calls in a queue system's answer, with the fields the options name. */
export function callsOf(answer: unknown, o: { list?: string; idField?: string; toField?: string; serviceField?: string; noteField?: string; timeField?: string }, seen: (id: string) => number): QueueCall[] {
  const list = at(answer, o.list ?? 'calls');
  if (!Array.isArray(list)) throw new Error(`no list at "${o.list ?? 'calls'}" in the answer`);
  const out: QueueCall[] = [];
  for (const item of list.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const id = clean(at(item, o.idField || 'id'), LIMITS.id);
    const to = clean(at(item, o.toField || 'to'), LIMITS.to);
    if (!id || !to) continue;
    const service = o.serviceField ? clean(at(item, o.serviceField), LIMITS.service) : undefined;
    const note = o.noteField ? clean(at(item, o.noteField), LIMITS.note) : undefined;
    const when = o.timeField ? timeOf(at(item, o.timeField)) : undefined;
    out.push({ id, to, ...(service ? { service } : {}), ...(note ? { note } : {}), at: when ?? seen(`${service ?? ''}|${id}`) });
  }
  return out;
}

export const queueSource = defineSource<typeof queueOptions, QueueData>({
  id: 'queue',
  name: L('Calls from a queue system', 'Llamadas de un sistema de turnos', 'Aufrufe aus einem Aufrufsystem', '叫号系统的叫号', '叫號系統的叫號'),
  description: L(
    'The calls a queue system lists as JSON at an address on your network, asked every few seconds.',
    'Las llamadas que un sistema de turnos lista en JSON en una dirección de tu red, preguntadas cada pocos segundos.',
    'Die Aufrufe, die ein Aufrufsystem als JSON unter einer Adresse im Netz auflistet, alle paar Sekunden abgefragt.',
    '叫号系统在网络中某个地址以 JSON 列出的叫号，每隔几秒读取一次。',
    '叫號系統在網路中某個網址以 JSON 列出的叫號，每隔幾秒讀取一次。',
  ),
  profiles: can('profiles'),
  options: queueOptions,
  intervalMs: 5_000,
  minIntervalMs: 2_000,
  timeoutMs: 10_000,
  async read(ctx) {
    const o = ctx.options;
    const url = o.url?.trim();
    if (!url) return { state: 'off', calls: [] };
    const now = Date.now();
    const seen = (k: string) => {
      const key = `${ctx.profile ?? ''}|${url}|${k}`;
      if (!firstSeen.has(key)) firstSeen.set(key, now);
      return firstSeen.get(key)!;
    };
    try {
      const { data } = await http.json(url, { signal: ctx.signal, ...(o.token ? { headers: { Authorization: `Bearer ${o.token}` } } : {}) });
      const calls = callsOf(data, o, seen);
      lastGood.set(url, calls);
      if (lastError.delete(url)) ctx.log(`queue list ${url}: reachable again`);
      // Forget first sightings of calls long gone.
      for (const [k, t0] of firstSeen) if (now - t0 > 24 * 3600_000) firstSeen.delete(k);
      return { state: 'ok', at: now, calls };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Once, not every few seconds.
      if (lastError.get(url) !== error) ctx.log(`queue list ${url}: ${error}`);
      lastError.set(url, error);
      return { state: 'error', error, calls: lastGood.get(url) ?? [] };
    }
  },
  demo: () => ({ state: 'off', calls: [] }),
});

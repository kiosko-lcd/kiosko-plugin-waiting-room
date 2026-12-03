/**
 * Calls: who is called and where to go. Plain data and pure functions: what
 * arrives (a push, an MQTT message, a queue system's list of calls) becomes
 * one board, the calls still standing, newest first.
 *
 * A call is a payload such as
 *
 *   { "id": "A-042", "to": "Consulta 3", "service": "Análisis" }
 *
 * with a few other spellings accepted (`ticket`, `number`, `zone`, `room`,
 * `desk`…), an `action` (`call`, the default; `recall`; `cancel`; `clear`),
 * an optional `note`, and `ttlMs` for one that should stand less or longer
 * than the screen's usual time. Several at once: `{ "calls": [...] }` or an
 * array. A name is read only so that it can be left out: it is kept with the
 * call, and shown only where the widget's option allows it.
 */

export type Action = 'call' | 'recall' | 'cancel' | 'clear';

/** One instruction read from a payload. */
export interface Instruction {
  action: Action;
  id?: string;
  to?: string;
  service?: string;
  note?: string;
  name?: string;
  ttlMs?: number;
}

/** Something that arrived, when it arrived. `quiet`: replayed (an MQTT retained message), not a new call. */
export interface CallEvent {
  at: number;
  payload: unknown;
  quiet?: boolean;
}

export interface Call {
  /** The service and the identifier, normalised: a second call to the same key is a recall. */
  key: string;
  /** The ticket or code as sent (`A-042`). */
  id: string;
  /** Where to go (`Consulta 3`). */
  to: string;
  service?: string;
  note?: string;
  /** Only shown where the widget allows names. */
  name?: string;
  /** When it was last called. */
  at: number;
  /** 1 for the first call, 2 for the second… */
  count: number;
  /** When it stops standing, if the payload said (`ttlMs`). */
  until?: number;
  /** Replayed rather than called now: no highlight, no alert. */
  quiet?: boolean;
}

/** The longest identifier, destination, service, note and name kept: anything longer is not a call. */
export const LIMITS = { id: 24, to: 48, service: 40, note: 120, name: 60 } as const;
/** The longest `ttlMs` honoured. */
export const MAX_TTL_MS = 24 * 3600_000;

const FIELDS = {
  id: ['id', 'ticket', 'turn', 'number', 'code', 'call'],
  to: ['to', 'zone', 'room', 'desk', 'window', 'box', 'destination', 'where', 'place'],
  service: ['service', 'queue', 'department'],
  note: ['note', 'text', 'message'],
  name: ['name', 'patient', 'person'],
} as const;

/** Text from a payload's field: strings and numbers, without control characters, trimmed, at most `max` characters. */
export function clean(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) return undefined;
  const s = String(v)
    // Control characters, zero-width ones and bidirectional overrides (which would show A-042 reversed).
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return undefined;
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : s;
}

const pick = (o: Record<string, unknown>, names: readonly string[], max: number) => {
  for (const n of names) {
    const v = clean(o[n], max);
    if (v !== undefined) return v;
  }
  return undefined;
};

const ACTIONS: Record<string, Action> = { call: 'call', recall: 'recall', 'call-again': 'recall', again: 'recall', cancel: 'cancel', cancelled: 'cancel', canceled: 'cancel', remove: 'cancel', done: 'cancel', clear: 'clear', reset: 'clear' };

function instruction(o: Record<string, unknown>): Instruction | null {
  const raw = typeof o.action === 'string' ? o.action.trim().toLowerCase() : undefined;
  let action: Action = raw ? (ACTIONS[raw] ?? 'call') : 'call';
  if (raw && !ACTIONS[raw]) return null;
  if (o.cancel === true || o.cancelled === true || o.canceled === true) action = 'cancel';
  if (o.recall === true) action = 'recall';
  const id = pick(o, FIELDS.id, LIMITS.id);
  const to = pick(o, FIELDS.to, LIMITS.to);
  const service = pick(o, FIELDS.service, LIMITS.service);
  const note = pick(o, FIELDS.note, LIMITS.note);
  const name = pick(o, FIELDS.name, LIMITS.name);
  const ttl = typeof o.ttlMs === 'number' && Number.isFinite(o.ttlMs) && o.ttlMs > 0 ? Math.min(o.ttlMs, MAX_TTL_MS) : undefined;
  if (action !== 'clear' && !id) return null;
  return { action, ...(id ? { id } : {}), ...(to ? { to } : {}), ...(service ? { service } : {}), ...(note ? { note } : {}), ...(name ? { name } : {}), ...(ttl ? { ttlMs: ttl } : {}) };
}

/** What a payload asks for: one instruction, several (`calls` or an array), or none if it isn't about calls. */
export function instructions(payload: unknown): Instruction[] {
  const list = Array.isArray(payload) ? payload : payload && typeof payload === 'object' && Array.isArray((payload as { calls?: unknown }).calls) ? (payload as { calls: unknown[] }).calls : [payload];
  const out: Instruction[] = [];
  for (const item of list.slice(0, 50)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const i = instruction(item as Record<string, unknown>);
    if (i) out.push(i);
  }
  return out;
}

const norm = (s: string | undefined) => (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const keyOf = (id: string, service?: string) => `${norm(service)}\u0000${norm(id)}`;

/**
 * Applies the events, oldest first, and keeps the calls standing at `now`:
 * called within `maxAgeMs` (or their own `ttlMs`), not cancelled, not
 * cleared. Newest first.
 */
export function fold(events: readonly CallEvent[], now: number, maxAgeMs: number): Call[] {
  const calls = new Map<string, Call>();
  const sorted = [...events].sort((a, b) => a.at - b.at);
  for (const ev of sorted) {
    for (const ins of instructions(ev.payload)) {
      if (ins.action === 'clear') {
        for (const [k, c] of calls) if (!ins.service || norm(c.service) === norm(ins.service)) calls.delete(k);
        continue;
      }
      if (ins.action === 'cancel') {
        for (const [k, c] of calls) if (norm(c.id) === norm(ins.id) && (!ins.service || norm(c.service) === norm(ins.service))) calls.delete(k);
        continue;
      }
      // A call or a recall. Without a service, a recall finds the call by its identifier alone.
      let key = keyOf(ins.id!, ins.service);
      let prev = calls.get(key);
      if (!prev && !ins.service) {
        const same = [...calls.values()].filter((c) => norm(c.id) === norm(ins.id));
        if (same.length === 1) {
          prev = same[0];
          key = prev!.key;
        }
      }
      const to = ins.to ?? prev?.to;
      if (!to) continue;
      const standing = prev && ev.at - prev.at <= maxAgeMs && (!prev.until || ev.at < prev.until);
      calls.delete(key);
      const service = ins.service ?? prev?.service;
      const note = ins.note ?? (ins.action === 'recall' ? prev?.note : undefined);
      const name = ins.name ?? prev?.name;
      calls.set(key, {
        key,
        id: ins.id!,
        to,
        ...(service ? { service } : {}),
        ...(note ? { note } : {}),
        ...(name ? { name } : {}),
        at: ev.at,
        count: standing ? prev!.count + 1 : 1,
        ...(ins.ttlMs ? { until: ev.at + ins.ttlMs } : {}),
        ...(ev.quiet ? { quiet: true } : {}),
      });
    }
  }
  return [...calls.values()].filter((c) => now - c.at < maxAgeMs && (!c.until || now < c.until) && c.at <= now + 60_000).sort((a, b) => b.at - a.at);
}

/** A call shows on a screen whose filters (destinations, services) let it through: `match` is Kiosko's `matchFilter`. */
export function shown(calls: readonly Call[], match: (value: string, filter: unknown) => boolean, zones: unknown, services: unknown): Call[] {
  return calls.filter((c) => match(c.to, zones) && match(c.service ?? '', services));
}

/** Fresh: called within `highlightMs`, and not a replay. */
export const isFresh = (c: Call | undefined, now: number, highlightMs: number) => !!c && !c.quiet && now - c.at >= -1000 && now - c.at < highlightMs;

/**
 * The identifier with all but its last `keep` letters and digits hidden, for
 * codes that say more than a ticket number: `12345678Z` → `•••••678Z`.
 * Separators stay, so `A-042` keeps its shape.
 */
export function maskId(id: string, keep: number): string {
  const chars = [...id];
  let seen = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (!/[\p{L}\p{N}]/u.test(chars[i]!)) continue;
    seen++;
    if (seen > keep) chars[i] = '•';
  }
  return chars.join('');
}

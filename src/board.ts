/**
 * The board a screen shows: the events of every way calls come in (Kiosko's
 * pushes, the MQTT topic, the queue system's list), folded into the calls
 * standing now, through the screen's filters (its destinations and
 * services). Pure: the widgets call it from `render` and their state hooks.
 */
import { matchFilter } from '@kiosko/sdk';
import { fold, shown, type Call, type CallEvent } from './calls.ts';
import { MQTT_SOURCE, PUSH_SOURCE, QUEUE_SOURCE, type MqttData, type QueueData } from './sources.ts';

/** `core/push`'s data, as far as calls go (see Kiosko's plugins/core/src/push-store.ts). */
interface PushRecord {
  at: number;
  payload: unknown;
}
interface PushData {
  hooks?: Record<string, (PushRecord & { history?: PushRecord[] }) | null>;
}

export interface BoardOptions {
  pushName: string;
  zones?: unknown;
  services?: unknown;
  maxAgeMs: number;
}

/** Everything that arrived, from the three ways in. */
export function eventsOf(sources: Record<string, unknown>, pushName: string): CallEvent[] {
  const out: CallEvent[] = [];
  const hook = (sources[PUSH_SOURCE] as PushData | undefined)?.hooks?.[pushName.trim()];
  if (hook) for (const r of hook.history?.length ? hook.history : [hook]) out.push({ at: r.at, payload: r.payload });
  const mqtt = sources[MQTT_SOURCE] as MqttData | undefined;
  if (Array.isArray(mqtt?.events)) out.push(...mqtt.events);
  const queue = sources[QUEUE_SOURCE] as QueueData | undefined;
  if (Array.isArray(queue?.calls)) for (const c of queue.calls) out.push({ at: c.at, payload: { id: c.id, to: c.to, ...(c.service ? { service: c.service } : {}), ...(c.note ? { note: c.note } : {}) } });
  return out;
}

/** The calls this screen shows now, newest first. */
export function boardOf(sources: Record<string, unknown>, o: BoardOptions, now: number): Call[] {
  return shown(fold(eventsOf(sources, o.pushName || 'waiting-room'), now, o.maxAgeMs), matchFilter as (v: string, f: unknown) => boolean, o.zones, o.services);
}

/** Whether any way in is set up: the push name exists in Kiosko, or a broker or a list is configured. */
export function isSetUp(sources: Record<string, unknown>, pushName: string): boolean {
  const push = sources[PUSH_SOURCE] as PushData | undefined;
  const mqtt = sources[MQTT_SOURCE] as MqttData | undefined;
  const queue = sources[QUEUE_SOURCE] as QueueData | undefined;
  return !!push?.hooks && (pushName || 'waiting-room').trim() in push.hooks ? true : (!!mqtt && mqtt.state !== 'off') || (!!queue && queue.state !== 'off');
}

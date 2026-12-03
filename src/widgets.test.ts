import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validate } from '@kiosko/sdk';
import { renderWidget, widgetAlerts, widgetState } from '@kiosko/sdk/testing';
import { LANGUAGES } from './i18n.ts';
import { MQTT_SOURCE, PUSH_SOURCE, QUEUE_SOURCE } from './sources.ts';
import { now as nowWidget, recent } from './widgets.ts';

const NOW = Date.parse('2026-11-05T10:42:00Z');
const S = 1000;

/** The sources with these payloads pushed to `waiting-room`, `ago` seconds before NOW each. */
function sources(calls: [number, Record<string, unknown>][], extra: Record<string, unknown> = {}) {
  const history = calls.map(([ago, payload]) => ({ at: NOW - ago * S, payload }));
  return {
    [PUSH_SOURCE]: { hooks: { 'waiting-room': history.length ? { ...history.at(-1)!, history } : null } },
    [MQTT_SOURCE]: { state: 'off', events: [] },
    [QUEUE_SOURCE]: { state: 'off', calls: [] },
    ...extra,
  };
}

const squash = (s: string) => s.replace(/\s+/g, '');
const joined = (texts: string[]) => squash(texts.join(' '));

const LONG: [number, Record<string, unknown>][] = [
  [300, { id: 'B-113', to: 'Ventanilla 2', service: 'Admisión' }],
  [120, { id: 'A-041', to: '放射科超声检查室 2 号', service: '放射科' }],
  [5, { id: 'PED-2026-0042', to: 'Radiología, sala de ecografías 2', service: 'Radiología pediátrica y ecografías', note: 'Traiga el volante de su médico y la tarjeta sanitaria' }],
];
const SIZES = [
  { w: 200, h: 100 },
  { w: 240, h: 120 },
  { w: 320, h: 240 },
  { w: 300, h: 420 },
  { w: 480, h: 480 },
  { w: 960, h: 440 },
  { w: 1280, h: 720 },
  { w: 1880, h: 440 },
  { w: 200, h: 880 },
];

test('now: the identifier and the destination are never cut, at any size, in every language', () => {
  for (const locale of LANGUAGES) {
    for (const size of SIZES) {
      const r = renderWidget(nowWidget, { size, locale, now: NOW, sources: sources(LONG) });
      const where = `${locale} ${size.w}×${size.h}`;
      assert.equal(r.error, undefined, where);
      assert.equal(r.outside, 0, `${where}: painted outside its box`);
      assert.ok(r.texts.includes('PED-2026-0042'), `${where}: the identifier whole (${r.texts.join(' | ')})`);
      assert.ok(joined(r.texts).includes(squash('Radiología, sala de ecografías 2')), `${where}: the destination whole (${r.texts.join(' | ')})`);
      assert.ok(!r.texts.some((t) => /^PED.*…|^Radiolog[^ ]*…$/.test(t)), where);
    }
  }
});

test('recent: every row shown has its identifier and destination whole', () => {
  for (const locale of LANGUAGES) {
    for (const size of SIZES) {
      const r = renderWidget(recent, { size, locale, now: NOW, sources: sources(LONG) });
      const where = `${locale} ${size.w}×${size.h}`;
      assert.equal(r.error, undefined, where);
      assert.equal(r.outside, 0, `${where}: painted outside its box`);
      for (const [, call] of LONG) {
        const id = call.id as string;
        if (!r.texts.includes(id)) continue;
        assert.ok(r.texts.includes(call.to as string), `${where}: ${id}'s destination whole (${r.texts.join(' | ')})`);
      }
      assert.ok(r.texts.includes('PED-2026-0042'), `${where}: the newest at least`);
      assert.ok(!r.texts.some((t) => /^(PED|A-0|B-1).*…/.test(t)), where);
    }
  }
});

test('now: new calls stand out for a while, then rest; no calls, empty and a calm word', () => {
  const fresh = sources([[5, { id: 'A-042', to: 'Consulta 3' }]]);
  const later = sources([[60, { id: 'A-042', to: 'Consulta 3' }]]);
  assert.equal(widgetState(nowWidget, 'urgent', { now: NOW, sources: fresh }), true);
  assert.equal(widgetState(nowWidget, 'idle', { now: NOW, sources: fresh }), false);
  assert.equal(widgetState(nowWidget, 'urgent', { now: NOW, sources: later }), false);
  assert.equal(widgetState(nowWidget, 'idle', { now: NOW, sources: later }), true);
  assert.equal(widgetState(nowWidget, 'empty', { now: NOW, sources: later }), false);
  const none = sources([]);
  assert.equal(widgetState(nowWidget, 'empty', { now: NOW, sources: none }), true);
  const r = renderWidget(nowWidget, { size: { w: 960, h: 440 }, locale: 'es', now: NOW, sources: none });
  assert.ok(joined(r.texts).includes(squash('Espere, por favor: le llamaremos')), r.texts.join(' | '));
  assert.ok(!r.texts.some((t) => t.includes('Ajustes')), 'set up: no hint');
  const nothing = renderWidget(nowWidget, { size: { w: 960, h: 440 }, locale: 'es', now: NOW, sources: { [PUSH_SOURCE]: { hooks: {} }, [MQTT_SOURCE]: { state: 'off', events: [] }, [QUEUE_SOURCE]: { state: 'off', calls: [] } } });
  assert.ok(nothing.texts.some((t) => t.includes('waiting-room')), `not set up: says how (${nothing.texts.join(' | ')})`);
});

test('now: a second call says so; names never by default; identifiers masked if asked; a second language', () => {
  const recall = sources([
    [120, { id: 'A-042', to: 'Consulta 3', name: 'Juan Pérez García' }],
    [4, { id: 'A-042', action: 'recall' }],
  ]);
  const r = renderWidget(nowWidget, { size: { w: 960, h: 440 }, locale: 'es', now: NOW, sources: recall });
  assert.ok(r.texts.includes('2.ª llamada'), r.texts.join(' | '));
  assert.ok(!joined(r.texts).includes('Juan'), 'no name unless allowed');
  const named = renderWidget(nowWidget, { size: { w: 960, h: 440 }, locale: 'es', now: NOW, sources: recall, options: { showNames: true } });
  assert.ok(joined(named.texts).includes(squash('Juan Pérez García')), named.texts.join(' | '));
  const masked = renderWidget(nowWidget, { size: { w: 960, h: 440 }, locale: 'en', now: NOW, sources: sources([[5, { id: '12345678Z', to: 'Box 2' }]]), options: { maskIds: true, idChars: 4 } });
  assert.ok(masked.texts.includes('•••••678Z'), masked.texts.join(' | '));
  assert.ok(!joined(masked.texts).includes('12345'));
  const crowded = renderWidget(nowWidget, { size: { w: 640, h: 360 }, locale: 'es', now: NOW, sources: recall, options: { secondLanguage: 'en' } });
  assert.ok(crowded.texts.includes('LLAMANDO'), `the second language steps aside for the badge, never half of it (${crowded.texts.join(' | ')})`);
  assert.ok(!crowded.texts.some((t) => t.endsWith('…') && t.startsWith('LLAMANDO')));
  const both = renderWidget(nowWidget, { size: { w: 1280, h: 720 }, locale: 'en', now: NOW, sources: sources([[5, { id: 'A-042', to: 'Room 3' }]]), options: { secondLanguage: 'es' } });
  assert.ok(both.texts.some((t) => t.includes('NOW CALLING') && t.includes('LLAMANDO')), both.texts.join(' | '));
  assert.ok(both.texts.some((t) => t.includes('Please go to') && t.includes('Pase a')), both.texts.join(' | '));
});

test('filters: a screen by one corridor shows only its destinations or services', () => {
  const src = sources([
    [60, { id: 'A-041', to: 'Consulta 3', service: 'Medicina general' }],
    [30, { id: 'C-007', to: 'Radiología, sala 2', service: 'Radiología' }],
    [5, { id: 'B-113', to: 'Ventanilla 2', service: 'Admisión' }],
  ]);
  const corridor = renderWidget(nowWidget, { size: { w: 960, h: 440 }, now: NOW, sources: src, options: { zones: ['Consulta*'] } });
  assert.ok(corridor.texts.includes('A-041') && !corridor.texts.includes('B-113'), corridor.texts.join(' | '));
  const xray = renderWidget(recent, { size: { w: 600, h: 440 }, now: NOW, sources: src, options: { services: ['Radiología'] } });
  assert.deepEqual(['A-041', 'C-007', 'B-113'].filter((id) => xray.texts.includes(id)), ['C-007']);
  const rest = renderWidget(recent, { size: { w: 600, h: 440 }, now: NOW, sources: src, options: { hideLatest: true } });
  assert.deepEqual(['A-041', 'C-007', 'B-113'].filter((id) => rest.texts.includes(id)), ['A-041', 'C-007']);
  assert.equal(widgetState(recent, 'empty', { now: NOW, sources: sources([[5, { id: 'A', to: 'x' }]]), options: { hideLatest: true } }), true);
});

test('alerts: none unless asked; then the new call, while it stands out', () => {
  const src = sources([[5, { id: 'A-042', to: 'Consulta 3', service: 'Análisis' }]]);
  assert.deepEqual(widgetAlerts(nowWidget, { now: NOW, sources: src }), []);
  const [a, ...more] = widgetAlerts(nowWidget, { now: NOW, sources: src, options: { alertOnCall: true } });
  assert.equal(more.length, 0);
  assert.equal(a!.level, 'info');
  assert.equal(a!.title, 'A-042 → Consulta 3');
  assert.equal(a!.text, 'Análisis');
  assert.match(a!.id, /^[\w.-]+$/);
  assert.deepEqual(widgetAlerts(nowWidget, { now: NOW + 60 * S, sources: src, options: { alertOnCall: true } }), [], 'not once it rests');
});

test('animation: three calm pulses for a new call only, the same on every screen', () => {
  const opts = validate(nowWidget.options!, {}).value;
  const ask = (trigger: 'idle' | 'data', src: Record<string, unknown>, prev?: Record<string, unknown>) =>
    nowWidget.animation!({ trigger, options: opts, data: undefined, sources: src, now: NOW, working: true, workday: undefined as never, box: { x: 0, y: 0, w: 960, h: 440 }, rnd: Math.random, ...(prev ? { prev: { data: undefined, sources: prev } } : {}) } as never);
  const before = sources([[60, { id: 'A-041', to: 'Consulta 3' }]]);
  const after = sources([
    [60, { id: 'A-041', to: 'Consulta 3' }],
    [2, { id: 'A-042', to: 'Consulta 3' }],
  ]);
  const plan = ask('data', after, before);
  assert.equal(plan?.id, 'call');
  assert.ok(plan!.frames / plan!.fps <= 3.5, 'brief');
  assert.equal(ask('data', after, after), null, 'nothing new');
  assert.equal(ask('idle', after, before), null);
  assert.equal(ask('data', before, sources([])), null, 'an old call is not new');
  assert.equal(nowWidget.animationSync, true);
  // The first and last frames are the still picture.
  const still = renderWidget(nowWidget, { size: { w: 960, h: 440 }, now: NOW, sources: after });
  assert.deepEqual(still.texts.slice(0, 4), ['NOW CALLING', 'A-042', 'Please go to', 'Consulta 3']);
});

test('calls from MQTT and from a queue list join the pushes on one board', () => {
  const src = sources([[30, { id: 'A-041', to: 'Consulta 3' }]], {
    [MQTT_SOURCE]: { state: 'ok', events: [{ at: NOW - 10 * S, payload: { id: 'M-1', to: 'Box 1' } }] },
    [QUEUE_SOURCE]: { state: 'ok', calls: [{ id: 'Q-9', to: 'Ventanilla 4', at: NOW - 3 * S }] },
  });
  const r = renderWidget(recent, { size: { w: 600, h: 440 }, now: NOW, sources: src });
  assert.deepEqual(['Q-9', 'M-1', 'A-041'].map((id) => r.texts.indexOf(id) >= 0), [true, true, true]);
  assert.ok(r.texts.indexOf('Q-9') < r.texts.indexOf('M-1') && r.texts.indexOf('M-1') < r.texts.indexOf('A-041'), 'newest first');
});

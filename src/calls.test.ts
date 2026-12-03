import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchFilter } from '@kiosko/sdk';
import { clean, fold, instructions, isFresh, LIMITS, maskId, MAX_TTL_MS, shown, type CallEvent } from './calls.ts';

const MIN = 60_000;
const T0 = Date.parse('2026-11-05T10:00:00Z');
const ev = (min: number, payload: unknown, quiet = false): CallEvent => ({ at: T0 + min * MIN, payload, ...(quiet ? { quiet } : {}) });
const ids = (calls: { id: string }[]) => calls.map((c) => c.id);

test('instructions: the usual payload, other spellings, several at once, and what is not a call', () => {
  assert.deepEqual(instructions({ id: 'A-042', to: 'Consulta 3', service: 'Análisis' }), [{ action: 'call', id: 'A-042', to: 'Consulta 3', service: 'Análisis' }]);
  assert.deepEqual(instructions({ ticket: 17, room: 'Box 2', queue: 'Enfermería' }), [{ action: 'call', id: '17', to: 'Box 2', service: 'Enfermería' }]);
  assert.deepEqual(instructions({ number: 'B-1', desk: 'Ventanilla 1', message: 'Traiga la tarjeta' }), [{ action: 'call', id: 'B-1', to: 'Ventanilla 1', note: 'Traiga la tarjeta' }]);
  assert.deepEqual(ids(instructions({ calls: [{ id: 'A' , to: 'x' }, { id: 'B', to: 'y' }] }) as never), ['A', 'B']);
  assert.deepEqual(ids(instructions([{ id: 'A', to: 'x' }, 'nope', { to: 'no id' }, { id: 'C', to: 'z' }]) as never), ['A', 'C']);
  assert.deepEqual(instructions({ text: 'Backup finished' }), [], 'a push meant for something else');
  assert.deepEqual(instructions('A-042'), []);
  assert.deepEqual(instructions(null), []);
  assert.deepEqual(instructions({ id: 'A', to: 'x', action: 'teleport' }), [], 'an unknown action is not a call');
});

test('instructions: recalls, cancellations and clearing, by action or flag', () => {
  assert.equal(instructions({ id: 'A', action: 'recall' })[0]!.action, 'recall');
  assert.equal(instructions({ id: 'A', recall: true })[0]!.action, 'recall');
  assert.equal(instructions({ id: 'A', action: 'Cancel' })[0]!.action, 'cancel');
  assert.equal(instructions({ id: 'A', cancelled: true })[0]!.action, 'cancel');
  assert.deepEqual(instructions({ action: 'clear' }), [{ action: 'clear' }]);
  assert.deepEqual(instructions({ action: 'reset', service: 'Radiología' }), [{ action: 'clear', service: 'Radiología' }]);
});

test('instructions: text is cleaned and bounded, a name is read (to leave it out), ttlMs capped', () => {
  assert.equal(clean('  A-\u0007042\n ', 24), 'A- 042');
  assert.equal(clean('\u202eA-042\u2066', 24), 'A-042', 'no bidirectional override: A-042 would show reversed');
  assert.equal(clean('A\u200b-042\ufeff', 24), 'A -042');
  assert.equal(clean(12.5, 24), '12.5');
  assert.equal(clean({}, 24), undefined);
  assert.equal(clean(NaN, 24), undefined);
  assert.equal([...clean('x'.repeat(100), LIMITS.id)!].length, LIMITS.id);
  const [i] = instructions({ id: 'A', to: 'B', patient: 'Juan Pérez', ttlMs: 10 * MAX_TTL_MS });
  assert.equal(i!.name, 'Juan Pérez');
  assert.equal(i!.ttlMs, MAX_TTL_MS);
  assert.equal(instructions({ id: 'A', to: 'B', ttlMs: -5 })[0]!.ttlMs, undefined);
});

test('fold: newest first, a call again is a second call, and recalls may change the destination', () => {
  const calls = fold([ev(0, { id: 'A-041', to: 'Consulta 3' }), ev(2, { id: 'B-112', to: 'Ventanilla 1' }), ev(5, { id: 'A-041', action: 'recall' }), ev(6, { id: 'C-7', to: 'Box 2' }), ev(7, { id: 'C-7', to: 'Box 4' })], T0 + 8 * MIN, 30 * MIN);
  assert.deepEqual(calls.map((c) => [c.id, c.to, c.count]), [
    ['C-7', 'Box 4', 2],
    ['A-041', 'Consulta 3', 2],
    ['B-112', 'Ventanilla 1', 1],
  ]);
});

test('fold: the same number in two services is two calls; a recall without the service finds the only one', () => {
  const calls = fold([ev(0, { id: '17', to: 'Consulta 1', service: 'Pediatría' }), ev(1, { id: '17', to: 'Ventanilla 2', service: 'Admisión' }), ev(2, { id: '17', action: 'recall' })], T0 + 3 * MIN, 30 * MIN);
  assert.equal(calls.length, 2);
  // Two calls with that number: which one a bare recall means is not guessed, so it is a new call without a destination: skipped.
  assert.deepEqual(calls.map((c) => c.count), [1, 1]);
  const one = fold([ev(0, { id: '17', to: 'Consulta 1', service: 'Pediatría' }), ev(1, { id: '17', action: 'recall' })], T0 + 2 * MIN, 30 * MIN);
  assert.deepEqual(one.map((c) => [c.to, c.service, c.count]), [['Consulta 1', 'Pediatría', 2]]);
});

test('fold: cancellations and clearing', () => {
  const events = [ev(0, { id: 'A', to: 'x', service: 'S1' }), ev(1, { id: 'B', to: 'y', service: 'S2' }), ev(2, { id: 'C', to: 'z', service: 'S2' })];
  assert.deepEqual(ids(fold([...events, ev(3, { id: 'b', action: 'cancel' })], T0 + 4 * MIN, 30 * MIN)), ['C', 'A'], 'by identifier, in any service, without case');
  assert.deepEqual(ids(fold([...events, ev(3, { id: 'B', service: 'S1', action: 'cancel' })], T0 + 4 * MIN, 30 * MIN)), ['C', 'B', 'A'], 'not in another service');
  assert.deepEqual(ids(fold([...events, ev(3, { action: 'clear', service: 's2' })], T0 + 4 * MIN, 30 * MIN)), ['A']);
  assert.deepEqual(ids(fold([...events, ev(3, { action: 'clear' }), ev(4, { id: 'D', to: 'w' })], T0 + 5 * MIN, 30 * MIN)), ['D'], 'a call after the clearing stays');
});

test('fold: calls leave after the screen’s time or their own; a second call after that is a first one', () => {
  const events = [ev(0, { id: 'A', to: 'x' }), ev(10, { id: 'B', to: 'y', ttlMs: 2 * MIN })];
  assert.deepEqual(ids(fold(events, T0 + 11 * MIN, 30 * MIN)), ['B', 'A']);
  assert.deepEqual(ids(fold(events, T0 + 13 * MIN, 30 * MIN)), ['A'], 'its own ttlMs');
  assert.deepEqual(ids(fold(events, T0 + 31 * MIN, 30 * MIN)), [], 'the screen’s maxAgeMs');
  assert.equal(fold([ev(0, { id: 'A', to: 'x' }), ev(45, { id: 'A', to: 'x' })], T0 + 46 * MIN, 30 * MIN)[0]!.count, 1);
  assert.deepEqual(ids(fold([ev(30, { id: 'Z', to: 'x' })], T0, 30 * MIN)), [], 'a call from the future (a clock far off) waits');
});

test('fold: events in any order, replays marked quiet, a recall keeps its note only as a recall', () => {
  const calls = fold([ev(3, { id: 'A', to: 'x', note: 'n2' }), ev(1, { id: 'A', to: 'x', note: 'n1' }), ev(2, { id: 'Q', to: 'q' }, true)], T0 + 4 * MIN, 30 * MIN);
  assert.deepEqual(calls.map((c) => [c.id, c.count, c.note, !!c.quiet]), [
    ['A', 2, 'n2', false],
    ['Q', 1, undefined, true],
  ]);
  assert.equal(fold([ev(1, { id: 'A', to: 'x', note: 'n1' }), ev(2, { id: 'A', to: 'x' })], T0 + 3 * MIN, 30 * MIN)[0]!.note, undefined, 'a new call says its own note, or none');
  assert.equal(fold([ev(1, { id: 'A', to: 'x', note: 'n1' }), ev(2, { id: 'A', action: 'recall' })], T0 + 3 * MIN, 30 * MIN)[0]!.note, 'n1');
});

test('shown: by destination and by service, with Kiosko’s filters', () => {
  const calls = fold([ev(0, { id: 'A', to: 'Consulta 3', service: 'Medicina general' }), ev(1, { id: 'B', to: 'Ventanilla 1', service: 'Admisión' }), ev(2, { id: 'C', to: 'Radiología, sala 2', service: 'Radiología' })], T0 + 3 * MIN, 30 * MIN);
  const m = matchFilter as (v: string, f: unknown) => boolean;
  assert.deepEqual(ids(shown(calls, m, ['Consulta*', 'Ventanilla*'], [])), ['B', 'A']);
  assert.deepEqual(ids(shown(calls, m, [], 'Radiología')), ['C']);
  assert.deepEqual(ids(shown(calls, m, '!Ventanilla*', [])), ['C', 'A']);
  assert.deepEqual(ids(shown(calls, m, [], [])), ['C', 'B', 'A']);
});

test('isFresh and maskId', () => {
  const [c] = fold([ev(0, { id: 'A', to: 'x' })], T0 + 10_000, 30 * MIN);
  assert.equal(isFresh(c, T0 + 10_000, 20_000), true);
  assert.equal(isFresh(c, T0 + 25_000, 20_000), false);
  assert.equal(isFresh({ ...c!, quiet: true }, T0 + 10_000, 20_000), false);
  assert.equal(isFresh(undefined, T0, 20_000), false);
  assert.equal(maskId('12345678Z', 4), '•••••678Z');
  assert.equal(maskId('A-042', 3), '•-042');
  assert.equal(maskId('PED-2026-0042', 4), '•••-••••-0042');
  assert.equal(maskId('AB', 4), 'AB');
});

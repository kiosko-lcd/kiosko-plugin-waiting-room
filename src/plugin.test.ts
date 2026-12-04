import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import plugin from './index.ts';
import { VERSION } from './version.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string; kiosko: { id: string } };

test('the plugin: its id, version and package agree; it contacts only what the user types', () => {
  assert.equal(plugin.id, 'waiting-room');
  assert.equal(pkg.kiosko.id, plugin.id);
  assert.equal(pkg.name, `kiosko-plugin-${plugin.id}`);
  assert.equal(VERSION, pkg.version);
  assert.equal(plugin.version, pkg.version);
  assert.deepEqual(plugin.permissions, { network: ['user'] });
  assert.deepEqual(plugin.widgets?.map((w) => w.id), ['now', 'recent']);
  assert.deepEqual(plugin.sources?.map((s) => s.id), ['mqtt', 'queue']);
});

test('secrets are secret and the options that reach out are marked', () => {
  const fields = Object.fromEntries((plugin.sources ?? []).flatMap((s) => Object.entries((s.options as { props: Record<string, { secret?: boolean; risk?: unknown }> }).props).map(([k, f]) => [`${s.id}.${k}`, f])));
  assert.equal(fields['mqtt.password']!.secret, true);
  assert.equal(fields['queue.token']!.secret, true);
  assert.equal(fields['mqtt.url']!.risk, 'network');
  assert.equal(fields['queue.url']!.risk, 'network');
});

test('the template uses the plugin’s own widgets, the list leaving out what the big one shows, under a heading', () => {
  const [tpl] = plugin.templates ?? [];
  assert.equal(tpl?.id, 'waiting-room');
  for (const layout of [tpl!.wide, tpl!.square!, tpl!.tall!]) {
    assert.deepEqual(layout.map((tile) => (typeof tile.widgets[0] === 'string' ? tile.widgets[0] : tile.widgets[0]![0])), ['now', 'recent']);
    assert.deepEqual(layout[1]!.widgets[0], ['recent', { hideLatest: true, showHeading: true, rows: 5 }]);
    assert.ok(Math.abs(layout.reduce((s, t) => s + t.w * t.h, 0) - 1) < 1e-9, 'the page is filled');
  }
});

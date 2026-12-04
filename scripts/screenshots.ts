/**
 * The pictures of the README and the store (docs/*.png), painted by Kiosko's
 * own compositor with the sample data, at the sizes screens have: a USB bar,
 * a TV, a square panel, a small one.
 *
 *   node --conditions=source scripts/screenshots.ts [out-dir] [locale]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry, composeWidget, normalize } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import { demoSources } from '../src/demo.ts';
import plugin from '../src/index.ts';

const out = process.argv[2] ?? new URL('../docs', import.meta.url).pathname;
const locale = process.argv[3] ?? 'en';
mkdirSync(out, { recursive: true });
const registry = new Registry();
registry.add(core);
registry.add(plugin);
const cfg = normalize({ locale, theme: 'midnight', location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
const theme = themeById('midnight');
const now = Date.parse('2026-11-05T10:42:00');
const sources = demoSources(now, locale);
/** The same morning a minute later: nothing new, the latest call no longer stands out. */
const later = demoSources(now + 60_000, locale);
/** A second call of the latest ticket, with a note. */
const recall = (() => {
  const s = demoSources(now, locale) as { 'core/push': { hooks: Record<string, { history: { at: number; payload: Record<string, unknown> }[] }> } };
  const h = s['core/push'].hooks['waiting-room']!.history;
  h.push({ at: now - 3000, payload: { ...h.at(-1)!.payload, action: 'recall', note: locale.startsWith('es') ? 'Traiga su tarjeta sanitaria' : 'Please bring your health card' } });
  return s;
})();
const empty = { ...demoSources(now, locale), 'core/push': { hooks: { 'waiting-room': null } } };

const shots: [string, string, number, number, Record<string, unknown>, Record<string, unknown>?][] = [
  ['now.png', 'now', 960, 440, sources],
  ['now-tv.png', 'now', 1280, 720, sources],
  ['now-bar.png', 'now', 1880, 440, sources],
  ['now-square.png', 'now', 480, 480, sources],
  ['now-small.png', 'now', 320, 240, sources],
  ['now-recall.png', 'now', 960, 440, recall],
  ['now-settled.png', 'now', 960, 440, later],
  ['now-waiting.png', 'now', 960, 440, empty],
  ['now-bilingual.png', 'now', 1280, 720, sources, { secondLanguage: locale.startsWith('en') ? 'es' : 'en' }],
  ['recent.png', 'recent', 600, 440, sources],
  ['recent-bar.png', 'recent', 700, 440, sources, { hideLatest: true, showHeading: true, rows: 5 }],
  ['recent-small.png', 'recent', 320, 240, sources],
];
for (const [file, w, width, height, src, options] of shots) {
  const r = composeWidget({ cfg, registry, theme, type: `waiting-room/${w}`, width, height, now, sources: src, data: {}, ...(options ? { options } : {}) });
  writeFileSync(join(out, file), r.canvas.toBuffer('image/png'));
  console.log(join(out, file));
}

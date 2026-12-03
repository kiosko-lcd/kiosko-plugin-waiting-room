/**
 * The sample a gallery, the editor and the README show: a morning at a
 * health centre, tickets and rooms in the viewer's language, no names.
 */
import { localize, type Localized } from '@kiosko/sdk';
import { L } from './i18n.ts';
import { MQTT_SOURCE, PUSH_SOURCE, QUEUE_SOURCE } from './sources.ts';

export const DEMO_PUSH = 'waiting-room';

const ROOM3 = L('Room 3', 'Consulta 3', 'Sprechzimmer 3', '3号诊室', '3號診間');
const BAY2 = L('Bay 2', 'Box 2', 'Kabine 2', '2号治疗位', '2號治療位');
const DESK1 = L('Desk 1', 'Ventanilla 1', 'Schalter 1', '1号窗口', '1號窗口');
const DESK2 = L('Desk 2', 'Ventanilla 2', 'Schalter 2', '2号窗口', '2號窗口');
const XRAY = L('X-ray, room 2', 'Radiología, sala 2', 'Röntgen, Raum 2', '放射科 2 号室', '放射科 2 號室');
const GP = L('General practice', 'Medicina general', 'Allgemeinmedizin', '全科', '家醫科');
const NURSING = L('Nursing', 'Enfermería', 'Pflege', '护理', '護理');
const ADMISSIONS = L('Admissions', 'Admisión', 'Anmeldung', '挂号处', '掛號處');
const RADIOLOGY = L('Radiology', 'Radiología', 'Radiologie', '放射科', '放射科');

/** Who was called, where, and how long ago, oldest first; the last one seconds ago. */
const MORNING: [string, Localized, Localized, number][] = [
  ['A-038', BAY2, NURSING, 14 * 60],
  ['B-112', DESK1, ADMISSIONS, 9 * 60],
  ['A-041', ROOM3, GP, 6 * 60],
  ['C-007', XRAY, RADIOLOGY, 4 * 60],
  ['B-113', DESK2, ADMISSIONS, 2 * 60],
  ['A-042', ROOM3, GP, 8],
];

/** `core/push` as Kiosko would hand it over, with the push name `waiting-room` and the morning in its history. */
export function demoPush(now: number, locale: string) {
  const history = MORNING.map(([id, to, service, ago]) => ({ at: now - ago * 1000, payload: { id, to: localize(to, locale), service: localize(service, locale) } }));
  return { hooks: { [DEMO_PUSH]: { ...history.at(-1)!, history } } };
}

/** Every source the widgets read, for their `demo`. */
export function demoSources(now: number, locale: string): Record<string, unknown> {
  return { [PUSH_SOURCE]: demoPush(now, locale), [MQTT_SOURCE]: { state: 'off', events: [] }, [QUEUE_SOURCE]: { state: 'off', calls: [] } };
}

/**
 * A call display for waiting rooms: the ticket or code called and where to
 * go, huge, with the last calls under it. Calls come from a queue system, a
 * receptionist's script, Home Assistant or Node-RED: by Kiosko's push API on
 * this computer, an MQTT topic or a queue system's JSON list from anywhere on
 * the network. Identifiers only, never names unless allowed; calls expire.
 */
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { mqttSource, queueSource } from './sources.ts';
import { VERSION } from './version.ts';
import { now, recent } from './widgets.ts';

export { fold, instructions, maskId, type Call } from './calls.ts';
export { mqttSource, queueSource } from './sources.ts';
export { now, recent } from './widgets.ts';

export default definePlugin({
  id: 'waiting-room',
  name: L('Waiting room', 'Sala de espera', 'Wartezimmer', '候诊室', '候診室'),
  version: VERSION,
  description: L(
    'A call display for waiting rooms: the ticket or patient code called and where to go (a room, a desk, a box), huge and readable from across the room, with the last calls under it. Calls come from a queue system, a receptionist’s script or Home Assistant, through Kiosko’s push API, an MQTT topic or a JSON list. Identifiers only, never names unless you allow it; calls leave the screen on their own. No sound: screens have none.',
    'Un llamador para salas de espera: el turno o el código de paciente llamado y adónde ir (una consulta, una ventanilla, un box), enorme y legible desde el otro lado de la sala, con las últimas llamadas debajo. Las llamadas llegan de un sistema de turnos, un script de recepción o Home Assistant, por la API de push de Kiosko, un tema MQTT o una lista JSON. Solo identificadores, nunca nombres salvo que lo permitas; las llamadas se van solas de la pantalla. Sin sonido: las pantallas no tienen.',
    'Eine Aufrufanzeige für Wartezimmer: die aufgerufene Nummer oder Patientenkennung und wohin (ein Sprechzimmer, ein Schalter, eine Kabine), groß und quer durch den Raum lesbar, darunter die letzten Aufrufe. Aufrufe kommen von einem Aufrufsystem, einem Skript am Empfang oder Home Assistant, über Kioskos Push-API, ein MQTT-Topic oder eine JSON-Liste. Nur Kennungen, nie Namen, außer du erlaubst es; Aufrufe verschwinden von selbst. Ohne Ton: Bildschirme haben keinen.',
    '候诊室叫号屏：显示被叫到的排队号或患者编码以及要去的地方（诊室、窗口、治疗位），字体巨大，在候诊室另一端也能看清，下方列出最近的叫号。叫号来自叫号系统、前台脚本或 Home Assistant，通过 Kiosko 的推送 API、MQTT 主题或 JSON 列表传入。只显示编号，除非您允许，否则绝不显示姓名；叫号会自动从屏幕上消失。没有声音：屏幕没有扬声器。',
    '候診室叫號螢幕：顯示被叫到的排隊號或病患編碼以及要去的地方（診間、窗口、治療位），字體巨大，在候診室另一端也能看清，下方列出最近的叫號。叫號來自叫號系統、櫃台腳本或 Home Assistant，透過 Kiosko 的推送 API、MQTT 主題或 JSON 列表傳入。只顯示編號，除非您允許，否則絕不顯示姓名；叫號會自動從螢幕上消失。沒有聲音：螢幕沒有喇叭。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-waiting-room#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-waiting-room',
  icon: 'megaphone',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  // The broker and the queue list are what the user types; pushes come from Kiosko itself.
  permissions: { network: ['user'] },
  optional: ['core/push'],
  resources: { memoryMb: 20, cpu: 'low' },
  widgets: [now, recent],
  sources: [mqttSource, queueSource],
  templates: [
    {
      id: 'waiting-room',
      name: L('Waiting room', 'Sala de espera', 'Wartezimmer', '候诊室', '候診室'),
      icon: 'armchair',
      wide: [
        { x: 0, y: 0, w: 0.66, h: 1, widgets: ['now'], chrome: 'bare' },
        { x: 0.66, y: 0, w: 0.34, h: 1, widgets: [['recent', { hideLatest: true, showHeading: true, rows: 5 }]] },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 0.58, widgets: ['now'], chrome: 'bare' },
        { x: 0, y: 0.58, w: 1, h: 0.42, widgets: [['recent', { hideLatest: true, showHeading: true, rows: 5 }]] },
      ],
      tall: [
        { x: 0, y: 0, w: 1, h: 0.5, widgets: ['now'], chrome: 'bare' },
        { x: 0, y: 0.5, w: 1, h: 0.5, widgets: [['recent', { hideLatest: true, showHeading: true, rows: 5 }]] },
      ],
    },
  ],
});

/**
 * The two widgets: **Now calling** (the latest call, huge) and **Recent
 * calls** (the last few, a row each). Both read every way calls come in and
 * the same options, so a page with both, or two screens in two corridors,
 * agree on what stands.
 */
import { defineWidget, listOptions, t, type Alert, type Infer } from '@kiosko/sdk';
import { boardOf, isSetUp } from './board.ts';
import { isFresh, type Call } from './calls.ts';
import { demoSources } from './demo.ts';
import { paintNow, paintRecent, paintWaiting, idShown, type Look } from './draw.ts';
import { L, SECOND } from './i18n.ts';
import { MQTT_SOURCE, PUSH_SOURCE, QUEUE_SOURCE } from './sources.ts';

const SOURCES = [PUSH_SOURCE, MQTT_SOURCE, QUEUE_SOURCE];
const NO_CALLS = L('No calls yet', 'Aún no hay llamadas', 'Noch keine Aufrufe', '暂无叫号', '暫無叫號');

const common = {
  pushName: t.string({
    default: 'waiting-room',
    label: L('Push name', 'Nombre de push', 'Push-Name', '推送名称', '推送名稱'),
    help: L(
      'Made in Settings → Push. Calls are sent to POST /api/push/<name> on this computer; MQTT and a queue list, in Settings → Data sources, also work from other machines.',
      'Se crea en Ajustes → Push. Las llamadas se envían a POST /api/push/<nombre> en este ordenador; MQTT y una lista de turnos, en Ajustes → Fuentes de datos, sirven también desde otros equipos.',
      'Wird unter Einstellungen → Push angelegt. Aufrufe gehen an POST /api/push/<name> auf diesem Rechner; MQTT und eine Aufrufliste unter Einstellungen → Datenquellen gehen auch von anderen Rechnern.',
      '在 设置 → 推送 中创建。叫号发送到本机的 POST /api/push/<名称>；在 设置 → 数据源 中设置的 MQTT 和叫号列表也可从其他设备使用。',
      '在 設定 → 推送 中建立。叫號傳送到本機的 POST /api/push/<名稱>；在 設定 → 資料來源 中設定的 MQTT 和叫號列表也可從其他裝置使用。',
    ),
    choices: { source: PUSH_SOURCE, list: 'names' },
  }),
  zones: t.filter({
    label: L('Destinations', 'Destinos', 'Ziele', '去向', '去向'),
    help: L(
      'Only calls to these, for a screen by one corridor: Room*, Desk 1, !Bay*. Empty: all.',
      'Solo las llamadas a estos, para una pantalla de un pasillo: Consulta*, Ventanilla 1, !Box*. Vacío: todas.',
      'Nur Aufrufe dorthin, für einen Bildschirm in einem Gang: Sprechzimmer*, Schalter 1, !Kabine*. Leer: alle.',
      '只显示前往这些地方的叫号，用于某条走廊的屏幕：*诊室、1号窗口、!*治疗位。留空：全部。',
      '只顯示前往這些地方的叫號，用於某條走廊的螢幕：*診間、1號窗口、!*治療位。留空：全部。',
    ),
  }),
  services: t.filter({
    label: L('Services', 'Servicios', 'Dienste', '科室', '科別'),
    help: L('Only calls of these services (Radiology, Lab*). Empty: all.', 'Solo las llamadas de estos servicios (Radiología, Análisis*). Vacío: todas.', 'Nur Aufrufe dieser Dienste (Radiologie, Labor*). Leer: alle.', '只显示这些科室的叫号（放射科、检验*）。留空：全部。', '只顯示這些科別的叫號（放射科、檢驗*）。留空：全部。'),
  }),
  maxAgeMs: t.duration({
    default: 30 * 60_000,
    label: L('A call stays for', 'Una llamada se queda', 'Ein Aufruf bleibt', '叫号保留', '叫號保留'),
    help: L('Then it leaves the screen. A call can say its own (ttlMs).', 'Después sale de la pantalla. Una llamada puede traer la suya (ttlMs).', 'Danach verschwindet er. Ein Aufruf kann seine eigene Dauer mitbringen (ttlMs).', '之后从屏幕上消失。叫号可自带时长（ttlMs）。', '之後從螢幕上消失。叫號可自帶時長（ttlMs）。'),
  }),
  highlightMs: t.duration({
    default: 20_000,
    label: L('A new call stands out for', 'Una llamada nueva destaca durante', 'Ein neuer Aufruf hebt sich ab für', '新叫号突出显示', '新叫號突出顯示'),
    help: L('Framed and lit, after a short, calm pulse (no sound: screens have none).', 'Enmarcada e iluminada, tras un pulso corto y suave (sin sonido: las pantallas no tienen).', 'Gerahmt und hervorgehoben, nach einem kurzen, ruhigen Pulsieren (ohne Ton: Bildschirme haben keinen).', '短暂柔和地闪动后，以边框和底色突出（无声音：屏幕没有声音）。', '短暫柔和地閃動後，以邊框和底色突出（無聲音：螢幕沒有聲音）。'),
  }),
  showService: t.boolean({ default: true, label: L('Show the service', 'Mostrar el servicio', 'Dienst zeigen', '显示科室', '顯示科別') }),
  showNotes: t.boolean({ default: true, label: L('Show notes', 'Mostrar notas', 'Notizen zeigen', '显示备注', '顯示備註') }),
  showNames: t.boolean({
    default: false,
    label: L('Show names', 'Mostrar nombres', 'Namen zeigen', '显示姓名', '顯示姓名'),
    help: L(
      'Health data: only where the waiting room’s rules allow it. Off, a name sent with a call is never shown.',
      'Datos de salud: solo donde las normas de la sala de espera lo permitan. Apagado, un nombre que venga con una llamada nunca se muestra.',
      'Gesundheitsdaten: nur wo die Regeln des Wartezimmers es erlauben. Aus: Ein mitgeschickter Name wird nie gezeigt.',
      '健康数据：仅在候诊室规定允许时开启。关闭时，随叫号发送的姓名永远不会显示。',
      '健康資料：僅在候診室規定允許時開啟。關閉時，隨叫號傳送的姓名永遠不會顯示。',
    ),
  }),
  maskIds: t.boolean({
    default: false,
    label: L('Hide most of the identifier', 'Ocultar casi todo el identificador', 'Kennung größtenteils verbergen', '隐藏大部分号码', '隱藏大部分號碼'),
    help: L('For codes that say more than a ticket: 12345678Z → •••••678Z.', 'Para códigos que dicen más que un turno: 12345678Z → •••••678Z.', 'Für Codes, die mehr verraten als eine Nummer: 12345678Z → •••••678Z.', '适用于比排队号透露更多信息的编码：12345678Z → •••••678Z。', '適用於比排隊號透露更多資訊的編碼：12345678Z → •••••678Z。'),
  }),
  idChars: t.integer({ default: 3, min: 1, max: 12, advanced: true, label: L('Characters left visible', 'Caracteres que quedan a la vista', 'Sichtbare Zeichen', '保留可见的字符数', '保留可見的字元數') }),
  secondLanguage: t.enum(SECOND, {
    default: 'none',
    label: L('Second language', 'Segundo idioma', 'Zweite Sprache', '第二语言', '第二語言'),
    help: L('The fixed words (Now calling, Please go to…) also in this one. Destinations stay as sent.', 'Las palabras fijas (Llamando, Pase a…) también en este. Los destinos, como llegan.', 'Die festen Wörter (Aufruf, Bitte zu …) auch in dieser. Ziele bleiben, wie gesendet.', '固定用语（正在叫号、请前往……）同时以此语言显示。去向按发送内容显示。', '固定用語（正在叫號、請前往……）同時以此語言顯示。去向按傳送內容顯示。'),
    labels: { none: L('None', 'Ninguno', 'Keine', '无', '無'), en: 'English', es: 'Español', de: 'Deutsch', 'zh-Hant': '繁體中文', 'zh-Hans': '简体中文' },
  }),
};

type Common = { [K in keyof typeof common]: Infer<(typeof common)[K]> };

const lookOf = (o: Common): Look => ({ highlightMs: o.highlightMs, showService: o.showService, showNotes: o.showNotes, showNames: o.showNames, maskIds: o.maskIds, idChars: o.idChars, secondLanguage: o.secondLanguage });
const board = (o: Common, sources: Record<string, unknown>, now: number) => boardOf(sources, { pushName: o.pushName, zones: o.zones, services: o.services, maxAgeMs: o.maxAgeMs }, now);
const latest = (o: Common, sources: Record<string, unknown>, now: number): Call | undefined => board(o, sources, now)[0];

const nowOptions = t.object({
  ...common,
  alertOnCall: t.boolean({
    default: false,
    label: L('Each new call full screen', 'Cada llamada nueva a pantalla completa', 'Jeder neue Aufruf im Vollbild', '每个新叫号全屏显示', '每個新叫號全螢幕顯示'),
    help: L(
      'As one of Kiosko’s alerts, over everything on the screen while it stands out. Screens decide which alerts they let through.',
      'Como una alerta de Kiosko, por encima de todo mientras destaca. Cada pantalla decide qué alertas deja pasar.',
      'Als Kiosko-Alarm über allem, solange er hervorgehoben ist. Jeder Bildschirm entscheidet, welche Alarme er durchlässt.',
      '作为 Kiosko 的警报，在突出显示期间覆盖屏幕上的所有内容。每个屏幕自行决定允许哪些警报。',
      '作為 Kiosko 的警報，在突出顯示期間覆蓋螢幕上的所有內容。每個螢幕自行決定允許哪些警報。',
    ),
  }),
});

/** A safe alert id for a call: letters, digits, dots, dashes. */
const alertId = (c: Call) => `call-${c.at}-${c.id}`.replace(/[^\w.-]/g, '_');

export const now = defineWidget({
  id: 'now',
  name: L('Now calling', 'Llamada actual', 'Aktueller Aufruf', '当前叫号', '目前叫號'),
  description: L(
    'The latest call, huge and readable from across the room: the ticket or code, an arrow, and where to go. A new call pulses calmly and stays framed for a while; a second call says so. With no calls, a calm word to whoever waits.',
    'La última llamada, enorme y legible desde el otro lado de la sala: el turno o el código, una flecha y adónde ir. Una llamada nueva late suavemente y se queda enmarcada un rato; una segunda llamada lo dice. Sin llamadas, unas palabras tranquilas para quien espera.',
    'Der letzte Aufruf, groß und quer durch den Raum lesbar: Nummer oder Code, ein Pfeil und wohin. Ein neuer Aufruf pulsiert ruhig und bleibt eine Weile gerahmt; ein zweiter Aufruf sagt es. Ohne Aufrufe ein ruhiges Wort an die Wartenden.',
    '最新的叫号，字体巨大，在候诊室另一端也能看清：号码或编码、箭头和要去的地方。新叫号会柔和地闪动，并保持边框突出一段时间；再次叫号会标明。没有叫号时，向等候的人显示一句安心的话。',
    '最新的叫號，字體巨大，在候診室另一端也能看清：號碼或編碼、箭頭和要去的地方。新叫號會柔和地閃動，並保持邊框突出一段時間；再次叫號會標明。沒有叫號時，向等候的人顯示一句安心的話。',
  ),
  icon: 'megaphone',
  category: 'info',
  tags: ['waiting room', 'queue', 'ticket', 'call', 'clinic', 'reception'],
  chrome: 'bare',
  size: { min: { w: 200, h: 100 }, preferred: { w: 960, h: 440 } },
  sources: SOURCES,
  options: nowOptions,
  render(g, ctx) {
    const call = latest(ctx.options, ctx.sources, ctx.now);
    const look = lookOf(ctx.options);
    if (!call) return paintWaiting(g, ctx as never, look, { ok: isSetUp(ctx.sources, ctx.options.pushName), pushName: ctx.options.pushName || 'waiting-room' });
    paintNow(g, ctx as never, call, look);
  },
  // Every second while a call stands out (its frame goes away on time), every minute after (calls expire).
  redraw: ({ options, sources, now }) => (isFresh(latest(options, sources, now), now, options.highlightMs) ? 'second' : 'minute'),
  urgent: ({ options, sources, now }) => isFresh(latest(options, sources, now), now, options.highlightMs),
  idle: ({ options, sources, now }) => !isFresh(latest(options, sources, now), now, options.highlightMs),
  empty: ({ options, sources, now }) => !latest(options, sources, now),
  alerts: ({ options, sources, now }): Alert[] => {
    if (!options.alertOnCall) return [];
    const c = latest(options, sources, now);
    if (!c || !isFresh(c, now, options.highlightMs)) return [];
    const look = lookOf(options);
    return [{ id: alertId(c), level: 'info', title: `${idShown(c, look)} → ${c.to}`, ...(options.showService && c.service ? { text: c.service } : {}), icon: 'bell-ring', ttlMs: Math.max(5_000, options.highlightMs - (now - c.at)) }];
  },
  // A new call: three calm pulses over three seconds, on every screen at the same moment.
  animationSync: true,
  animationCooldownMs: 0,
  animation: ({ trigger, options, sources, prev, now }) => {
    if (trigger !== 'data') return null;
    const cur = latest(options, sources, now);
    if (!cur || !isFresh(cur, now, options.highlightMs)) return null;
    const before = prev ? latest(options, prev.sources, now) : undefined;
    if (before && before.key === cur.key && before.at === cur.at) return null;
    return { id: 'call', frames: 19, fps: 6, params: { key: cur.key, at: cur.at } };
  },
  demo: ({ now, locale }) => ({ sources: demoSources(now, locale) }),
});

const recentOptions = t.object({
  ...common,
  ...listOptions({ layouts: ['one-line', 'detailed'] }),
  showHeading: t.boolean({
    default: false,
    label: L('Show the heading', 'Mostrar el encabezado', 'Überschrift zeigen', '显示标题', '顯示標題'),
    help: L('"Recent calls" over the list, in the second language too if one is set.', '«Últimas llamadas» encima de la lista, también en el segundo idioma si hay uno.', '„Letzte Aufrufe“ über der Liste, auch in der zweiten Sprache, wenn eine gewählt ist.', '在列表上方显示「最近叫号」，如设置了第二语言也一并显示。', '在清單上方顯示「最近叫號」，如設定了第二語言也一併顯示。'),
  }),
  hideLatest: t.boolean({
    default: false,
    label: L('Leave out the latest call', 'Dejar fuera la última llamada', 'Letzten Aufruf auslassen', '不列出最新叫号', '不列出最新叫號'),
    help: L('When a Now calling tile beside it already shows it.', 'Cuando ya la muestra un «Llamada actual» al lado.', 'Wenn eine Kachel «Aktueller Aufruf» daneben ihn schon zeigt.', '当旁边的「当前叫号」已经显示时。', '當旁邊的「目前叫號」已經顯示時。'),
  }),
});

const listed = (o: Infer<typeof recentOptions>, sources: Record<string, unknown>, now: number) => {
  const calls = board(o, sources, now);
  return o.hideLatest ? calls.slice(1) : calls;
};

export const recent = defineWidget({
  id: 'recent',
  name: L('Recent calls', 'Últimas llamadas', 'Letzte Aufrufe', '最近叫号', '最近叫號'),
  description: L(
    'The last calls, one a row: the ticket or code, where to go and when, the newest marked. A screen can show only its corridor’s destinations or one service.',
    'Las últimas llamadas, una por fila: el turno o el código, adónde ir y cuándo, con la más reciente marcada. Una pantalla puede mostrar solo los destinos de su pasillo o un servicio.',
    'Die letzten Aufrufe, einer pro Zeile: Nummer oder Code, wohin und wann, der neueste markiert. Ein Bildschirm kann nur die Ziele seines Gangs oder einen Dienst zeigen.',
    '最近的叫号，每行一个：号码或编码、去向和时间，最新的一个有标记。屏幕可以只显示所在走廊的去向或某个科室。',
    '最近的叫號，每行一個：號碼或編碼、去向和時間，最新的一個有標記。螢幕可以只顯示所在走廊的去向或某個科別。',
  ),
  icon: 'list-ordered',
  category: 'info',
  tags: ['waiting room', 'queue', 'ticket', 'call', 'clinic', 'reception'],
  size: { min: { w: 200, h: 90 }, preferred: { w: 600, h: 440 } },
  sources: SOURCES,
  options: recentOptions,
  render(g, ctx) {
    paintRecent(g, ctx as never, listed(ctx.options, ctx.sources, ctx.now), lookOf(ctx.options), ctx.t(NO_CALLS));
  },
  redraw: ({ options, sources, now }) => (isFresh(board(options, sources, now)[0], now, options.highlightMs) ? 'second' : 'minute'),
  idle: ({ options, sources, now }) => !isFresh(board(options, sources, now)[0], now, options.highlightMs),
  empty: ({ options, sources, now }) => !listed(options, sources, now).length,
  demo: ({ now, locale }) => ({ sources: demoSources(now, locale) }),
});

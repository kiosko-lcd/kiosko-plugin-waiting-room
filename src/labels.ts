/** The fixed words of the call display, in the five languages. */
import { L } from './i18n.ts';

export const NOW_CALLING = L('Now calling', 'Llamando', 'Aufruf', '正在叫号', '正在叫號');
export const RECENT_CALLS = L('Recent calls', 'Últimas llamadas', 'Letzte Aufrufe', '最近叫号', '最近叫號');
export const GO_TO = L('Please go to', 'Pase a', 'Bitte zu', '请前往', '請前往');
export const RECENT = L('Recent calls', 'Últimas llamadas', 'Letzte Aufrufe', '最近叫号', '最近叫號');
export const WAIT = L('Please wait, you will be called', 'Espere, por favor: le llamaremos', 'Bitte warten Sie, Sie werden aufgerufen', '请稍候，叫到您时会显示在这里', '請稍候，叫到您時會顯示在這裡');
export const NOT_SET_UP = L(
  'No calls can arrive yet: add the push name «{name}» in Settings → Push, or a broker or a queue list in Settings → Data sources',
  'Aún no pueden llegar llamadas: añade el nombre de push «{name}» en Ajustes → Push, o un bróker o una lista de turnos en Ajustes → Fuentes de datos',
  'Noch können keine Aufrufe ankommen: Push-Namen «{name}» unter Einstellungen → Push anlegen, oder einen Broker oder eine Aufrufliste unter Einstellungen → Datenquellen',
  '目前还无法接收叫号：请在 设置 → 推送 中添加推送名称「{name}」，或在 设置 → 数据源 中添加代理服务器或叫号列表',
  '目前還無法接收叫號：請在 設定 → 推送 中新增推送名稱「{name}」，或在 設定 → 資料來源 中新增代理伺服器或叫號列表',
);

/** "2nd call", "3rd call"… in each language. */
export function nthCall(n: number, locale: string): string {
  const lang = locale.toLowerCase();
  if (lang.startsWith('es')) return `${n}.ª llamada`;
  if (lang.startsWith('de')) return `${n}. Aufruf`;
  if (lang.startsWith('zh')) return lang.includes('hant') || /-(tw|hk|mo)\b/.test(lang) ? `第 ${n} 次叫號` : `第 ${n} 次叫号`;
  const rule = new Intl.PluralRules('en', { type: 'ordinal' }).select(n);
  const suffix = { one: 'st', two: 'nd', few: 'rd', other: 'th' }[rule as 'one' | 'two' | 'few' | 'other'] ?? 'th';
  return `${n}${suffix} call`;
}

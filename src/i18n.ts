import { localize, type Localized } from '@kiosko/sdk';

/** A text in the plugin's five languages: English, Spanish, German, Simplified and Traditional Chinese. */
export const L = (en: string, es: string, de: string, hans: string, hant: string): Localized => ({ en, es, de, 'zh-Hans': hans, 'zh-Hant': hant });

export const LANGUAGES = ['en', 'es', 'de', 'zh-Hant', 'zh-Hans'];

/** The second language a screen may add to its fixed labels (bilingual waiting rooms), or none. */
export const SECOND = ['none', ...LANGUAGES] as const;
export type Second = (typeof SECOND)[number];

/** A label in the screen's language, and in the second one when there is one and it is another. */
export function both(text: Localized, t: (x: Localized) => string, locale: string, second: Second | undefined): { first: string; second?: string } {
  const first = t(text);
  if (!second || second === 'none') return { first };
  const other = localize(text, second);
  return other && other !== first && !locale.toLowerCase().startsWith(second.toLowerCase()) ? { first, second: other } : { first };
}

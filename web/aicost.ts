// Numbers on the AI cost page (Usage.tsx): in English as they always were, else in the app's language, like the
// page's dates and counts (the `uiLocale()` rule, web/i18n.ts).
import { getLang, langLocale } from './i18n.ts';

export const loc = () => (getLang() === 'en' ? 'en' : langLocale());

/** Dollars in the app's language ($12.50, German 12,50 $): whole dollars from $1,000 and for a whole amount, else cents. */
export function money(x: number): string {
  const digits = Number.isInteger(x) || Math.abs(x) >= 999.995 ? 0 : 2;
  return new Intl.NumberFormat(loc(), { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(x);
}

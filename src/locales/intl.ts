// Numbers, plurals and relative times the way each language writes them, through the runtime's Intl.
// The panel's frame and the worker both carry full ICU, so every language Orca ships is known here.

export type Unit = 'year' | 'month' | 'week' | 'day' | 'hour' | 'minute'

const cache = new Map<string, unknown>()
function cached<T>(key: string, make: () => T): T {
  let value = cache.get(key) as T | undefined
  if (value === undefined) cache.set(key, (value = make()))
  return value
}

/** A count written with the locale's digits and grouping: 1,234 in English, 1.234 in German. */
export const num = (locale: string, n: number): string =>
  cached(`n:${locale}`, () => new Intl.NumberFormat(locale)).format(n)

/** The plural form `n` takes in the locale, with `#` standing for the number itself. */
export function plural(
  locale: string,
  n: number,
  forms: { [rule in Intl.LDMLPluralRule]?: string } & { other: string }
) {
  const rule = cached(`p:${locale}`, () => new Intl.PluralRules(locale)).select(n)
  return (forms[rule] ?? forms.other).replace('#', num(locale, n))
}

/** "3 hours ago" as the locale says it. */
export const ago = (locale: string, n: number, unit: Unit): string =>
  cached(`r:${locale}`, () => new Intl.RelativeTimeFormat(locale, { numeric: 'always' })).format(-n, unit)

/** The same in little room, as a list row has: "2 min ago", "2 dk önce". */
export const agoShort = (locale: string, n: number, unit: Unit): string =>
  cached(`rs:${locale}`, () => new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'short' }))
    .format(-n, unit)
    .replace(/\./g, '')

/** A day and time of day, such as when a file was written. */
export const moment = (locale: string, at: number): string =>
  cached(`m:${locale}`, () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })).format(at)

/** 42% in English, %42 in Turkish, 42 % in French and German. */
export const percent = (locale: string, value: number): string =>
  cached(`%:${locale}`, () => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 })).format(
    value / 100
  )

/** A time of day, such as when a rate limit lifts: 14:05, 2:05 PM, 下午2:05. */
export const clock = (locale: string, at: number): string =>
  cached(`t:${locale}`, () => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })).format(at)

/** Names as one phrase: "a, b and c", "a、b、c", "a 和 b". */
export const list = (locale: string, items: readonly string[]): string =>
  cached(`l:${locale}`, () => new Intl.ListFormat(locale, { type: 'conjunction' })).format(items)

// What the plugin writes itself, in every UI language Orca ships. The panel reads Orca's UI language from
// `orca.locale` and tells the worker, so the worker's notices and errors follow it too. GitHub's and
// Git's own words (titles, comments, a refusal's reason) stay as they come.
import { de } from './locales/de.ts'
import { en, type Messages } from './locales/en.ts'
import { es } from './locales/es.ts'
import { fr } from './locales/fr.ts'
import { clock, list, moment } from './locales/intl.ts'
import { ja } from './locales/ja.ts'
import { ko } from './locales/ko.ts'
import { pt } from './locales/pt.ts'
import { ru } from './locales/ru.ts'
import { tr } from './locales/tr.ts'
import { zh } from './locales/zh.ts'
import { zhHant } from './locales/zh-Hant.ts'

export type { Messages }

/** Orca's own UI languages (its i18next catalogs), by the code Orca gives each. */
export const MESSAGES = { en, de, es, fr, ja, ko, pt, ru, tr, zh, 'zh-Hant': zhHant } satisfies Record<string, Messages>

export type Lang = keyof typeof MESSAGES

/**
 * Orca's BCP-47 tag as one of the plugin's languages, the way Orca itself matches a system locale:
 * by language, with Chinese split by script (or by region when no script is named: Taiwan, Hong Kong
 * and Macau read Traditional). Any language Orca does not ship is English.
 */
export function langOf(tag: string | null | undefined): Lang {
  const parts = (tag ?? '').trim().replace(/_/g, '-').toLowerCase().split('-')
  const base = parts[0] ?? ''
  if (base === 'zh') {
    if (parts.includes('hant')) return 'zh-Hant'
    if (parts.includes('hans')) return 'zh'
    return parts.some((part) => part === 'tw' || part === 'hk' || part === 'mo') ? 'zh-Hant' : 'zh'
  }
  return Object.hasOwn(MESSAGES, base) ? (base as Lang) : 'en'
}

let lang: Lang = 'en'

export const currentLang = (): Lang => lang

/** Switches the language; answers whether it changed. */
export function setLang(tag: string | null | undefined): boolean {
  const next = langOf(tag)
  if (next === lang) return false
  lang = next
  return true
}

type Args<K extends keyof Messages> = Messages[K] extends (...args: infer A) => string ? A : []

/** A message in the current language, or in English when that language has none for the key. */
export function t<K extends keyof Messages>(key: K, ...args: Args<K>): string {
  const own = (MESSAGES[lang] as Partial<Messages>)[key]
  const message = (own === undefined || own === '' ? en[key] : own) as string | ((...args: unknown[]) => string)
  return typeof message === 'function' ? message(...args) : message
}

/** A message around an element, such as a branch name drawn as a chip: the text before and after `{ref}`. */
export function around<K extends keyof Messages>(key: K): [string, string] {
  const [before = '', after = ''] = t(key, ...([] as unknown as Args<K>)).split('{ref}')
  return [before, after]
}

/** A time of day in the current language, such as when GitHub's rate limit lifts. */
export const timeOfDay = (at: number): string => clock(lang, at)

/** A day and time in the current language. */
export const dateTime = (at: number): string => moment(lang, at)

/** People named together, such as reviewers or assignees, joined the way the current language joins them. */
export const names = (items: readonly string[]): string => list(lang, items)

/** Parts of a row or detail line joined with the current language's separator. */
export const parts = (items: readonly (string | null | undefined | false)[]): string =>
  items.filter(Boolean).join(t('common.separator'))

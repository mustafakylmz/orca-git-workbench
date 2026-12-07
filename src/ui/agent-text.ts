// What the panel drafts for an agent about changed files. A file's name is anyone's text, and the
// message is typed into a terminal: should the agent have left it, what is there is a shell. So a name
// goes in as plain words that neither a terminal nor a shell can act on, and the draft is one line.
import { t } from '../i18n.ts'

/** Names a question spells out before it says how many more there are. */
export const ASKED_FILES = 20
/** Characters of one name at most. */
const NAME_CHARS = 300

/**
 * Characters that can end a line, steer a terminal, hide or reorder text, or mean something to a shell:
 * quotes, expansions, separators, redirections. Brackets, spaces and letters of any script are harmless.
 */
const ACTIVE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}"'`$\\;&|<>!%^*?]/gu

const spelled = (char: string) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`

/** A file's path in quotes, each active character spelled by its number: `a[U+0024](x).ts`. */
export function nameForAgent(path: string): string {
  const name = [...path].slice(0, NAME_CHARS).join('')
  return `"${name.replace(ACTIVE, spelled)}${name.length < path.length ? '…' : ''}"`
}

/** Asks why these files changed, in the panel's language, so the answer comes in it too. */
export function questionAbout(paths: readonly string[]): string {
  const files = [...new Set(paths)]
  if (files.length === 1) return t('ask.one', nameForAgent(files[0]!))
  const named = files.slice(0, ASKED_FILES).map(nameForAgent).join(', ')
  return files.length > ASKED_FILES ? t('ask.manyMore', named, files.length - ASKED_FILES) : t('ask.many', named)
}

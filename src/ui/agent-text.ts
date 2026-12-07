// What the panel types to an agent. A name in it is anyone's text, and it is typed into a terminal: should
// the agent have left, what is there is a shell. So a name goes in as plain words that neither a terminal
// nor a shell can act on, and what is typed is one line: a question as drafted here, or where to read
// the message (see server/message-file.ts).
import { t } from '../i18n.ts'

/** Names a question spells out before it says how many more there are. */
export const ASKED_FILES = 20
/** Characters of one name at most. */
const NAME_CHARS = 300

/**
 * All but letters and digits of any script and the marks that mean nothing between quotes. What is left
 * out can end a line, steer a terminal, hide or reorder text, or mean something to a shell; curly quotes
 * too, which PowerShell takes for straight ones. So can the accents on their own (U+02B0 to U+036F) that
 * Windows turns into quotes for a program that does not read Unicode.
 */
const ACTIVE = /[^\p{L}\p{M}\p{N} /._\-+=,:@#~()[\]{}]|[\u02b0-\u036f]/gu

const spelled = (char: string) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`

/** A path, branch or title in quotes, each active character spelled by its number: `a[U+0024](x).ts`. */
export function nameForAgent(path: string): string {
  const chars = [...path.normalize('NFC')]
  const name = chars.slice(0, NAME_CHARS).join('')
  return `"${name.replace(ACTIVE, spelled)}${chars.length > NAME_CHARS ? '…' : ''}"`
}

/** Where the agent reads a message kept in a file. Its first word is no command anywhere. */
export const pointerTo = (file: string): string =>
  `My message for you is in the file "${file}". Read it, do what it says, and answer in its language.`

/** Asks why these files changed, in the panel's language, so the answer comes in it too. */
export function questionAbout(paths: readonly string[]): string {
  const files = [...new Set(paths)]
  if (files.length === 1) return t('ask.one', nameForAgent(files[0]!))
  const named = files.slice(0, ASKED_FILES).map(nameForAgent).join(', ')
  return files.length > ASKED_FILES ? t('ask.manyMore', named, files.length - ASKED_FILES) : t('ask.many', named)
}

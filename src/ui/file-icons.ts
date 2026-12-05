// File-type icons for the Changes tab's rows. Orca does not tell plugins which icon theme is active
// (no host method or event names it), so the panel draws its own small set: a badge in each
// language's own color with a short label, legible on Orca's light and dark themes alike.

export type FileBadge = {
  /** One to three characters drawn on the badge. */
  label: string
  /** The badge's fill. */
  bg: string
  /** The label's color on that fill. */
  fg: string
}

const WHITE = '#ffffff'
const INK = '#1f2328'

const badge = (label: string, bg: string, fg = WHITE): FileBadge => ({ label, bg, fg })

const TS = badge('TS', '#3178c6')
const JS = badge('JS', '#e8c600', INK)
const JSON_ = badge('{}', '#b7861b')
const MD = badge('MD', '#4a8bb5')
const CSS = badge('#', '#663399')
const HTML = badge('<>', '#e34c26')
const PY = badge('PY', '#3572a5')
const GO = badge('GO', '#00a7cf')
const RS = badge('RS', '#c96f3b')
const JAVA = badge('JV', '#b07219')
const KT = badge('KT', '#7f52ff')
const SWIFT = badge('SW', '#f05138')
const RB = badge('RB', '#cc342d')
const PHP = badge('PHP', '#777bb4')
const C = badge('C', '#5c6bc0')
const CPP = badge('C++', '#d14d8a')
const CS = badge('C#', '#368832')
const SH = badge('$', '#3d8b40')
const YAML = badge('YML', '#c0392b')
const CONF = badge('CFG', '#6e7781')
const SQL = badge('SQL', '#d68000')
const XML = badge('XML', '#e37933')
const SVG = badge('SVG', '#d99300', INK)
const IMG = badge('IMG', '#8e5cc2')
const LOCK = badge('LCK', '#6e7781')
const TXT = badge('TXT', '#6e7781')
const VUE = badge('VUE', '#2f9e6e')
const SVELTE = badge('SV', '#ff3e00')
const DOCKER = badge('DK', '#1d8ae0')
const GIT = badge('GIT', '#e44d30')
const NPM = badge('NPM', '#cb3837')
const PRISMA = badge('PR', '#2d3748')
const DART = badge('DT', '#0175c2')
const LUA = badge('LUA', '#000080')
const PDF = badge('PDF', '#d32f2f')
const FONT = badge('Aa', '#6e7781')
const CSV = badge('CSV', '#217346')
const GRAPHQL = badge('GQL', '#e10098')

const BY_EXTENSION: Record<string, FileBadge> = {
  ts: TS,
  tsx: TS,
  mts: TS,
  cts: TS,
  js: JS,
  jsx: JS,
  mjs: JS,
  cjs: JS,
  json: JSON_,
  jsonc: JSON_,
  json5: JSON_,
  jsonl: JSON_,
  ndjson: JSON_,
  md: MD,
  mdx: MD,
  markdown: MD,
  css: CSS,
  scss: CSS,
  sass: CSS,
  less: CSS,
  html: HTML,
  htm: HTML,
  py: PY,
  pyi: PY,
  go: GO,
  rs: RS,
  java: JAVA,
  kt: KT,
  kts: KT,
  swift: SWIFT,
  rb: RB,
  php: PHP,
  c: C,
  h: C,
  cc: CPP,
  cpp: CPP,
  cxx: CPP,
  hpp: CPP,
  cs: CS,
  sh: SH,
  bash: SH,
  zsh: SH,
  fish: SH,
  ps1: SH,
  bat: SH,
  cmd: SH,
  yml: YAML,
  yaml: YAML,
  toml: CONF,
  ini: CONF,
  conf: CONF,
  cfg: CONF,
  env: CONF,
  properties: CONF,
  sql: SQL,
  xml: XML,
  plist: XML,
  svg: SVG,
  png: IMG,
  jpg: IMG,
  jpeg: IMG,
  gif: IMG,
  webp: IMG,
  ico: IMG,
  bmp: IMG,
  avif: IMG,
  lock: LOCK,
  txt: TXT,
  log: TXT,
  vue: VUE,
  svelte: SVELTE,
  prisma: PRISMA,
  dart: DART,
  lua: LUA,
  pdf: PDF,
  woff: FONT,
  woff2: FONT,
  ttf: FONT,
  otf: FONT,
  csv: CSV,
  tsv: CSV,
  graphql: GRAPHQL,
  gql: GRAPHQL
}

const BY_NAME: Record<string, FileBadge> = {
  dockerfile: DOCKER,
  '.dockerignore': DOCKER,
  '.gitignore': GIT,
  '.gitattributes': GIT,
  '.gitmodules': GIT,
  'package.json': NPM,
  'package-lock.json': LOCK,
  'pnpm-lock.yaml': LOCK,
  'yarn.lock': LOCK,
  '.npmrc': NPM,
  makefile: CONF,
  '.editorconfig': CONF,
  '.prettierrc': CONF,
  license: TXT
}

/** The badge a file's name calls for, or null for a type the set does not know (drawn as a plain file). */
export function fileBadge(path: string): FileBadge | null {
  const name = (path.split('/').pop() ?? path).toLowerCase()
  const named = BY_NAME[name]
  if (named) return named
  if (name.startsWith('.env')) return CONF
  if (name.startsWith('dockerfile')) return DOCKER
  const dot = name.lastIndexOf('.')
  if (dot <= 0 && !name.startsWith('.')) return null
  return BY_EXTENSION[name.slice(dot + 1)] ?? null
}

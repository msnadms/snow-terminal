export type FileIcon = { glyph: string; color?: string }

const icon = (code: number, color?: string): FileIcon => ({
  glyph: String.fromCodePoint(code),
  color
})

const typescript = icon(0xe628, '#3178c6')
const react = icon(0xe7ba, '#61dafb')
const javascript = icon(0xe60c, '#e8d44d')
const json = icon(0xe60b, '#cbcb41')
const markdown = icon(0xe609, '#519aba')
const css = icon(0xe614, '#42a5f5')
const sass = icon(0xe603, '#f55385')
const html = icon(0xe60e, '#e44d26')
const python = icon(0xe606, '#ffbc03')
const rust = icon(0xe7a8, '#dea584')
const go = icon(0xe627, '#00add8')
const yaml = icon(0xe6a8, '#a074c4')
const config = icon(0xe615, '#6d8086')
const xml = icon(0xe619, '#e37933')
const svg = icon(0xe698, '#ffb13b')
const image = icon(0xe60d, '#a074c4')
const shell = icon(0xe691, '#89e051')
const powershell = icon(0xe683, '#4273ca')
const c = icon(0xe649, '#599eff')
const cpp = icon(0xe646, '#f34b7d')
const csharp = icon(0xe648, '#68217a')
const java = icon(0xe66d, '#cc3e44')
const ruby = icon(0xe605, '#cc3e44')
const php = icon(0xe608, '#a074c4')
const lua = icon(0xe620, '#51a0cf')
const kotlin = icon(0xe634, '#7f52ff')
const swift = icon(0xe699, '#e37933')
const dart = icon(0xe64c, '#03589c')
const haskell = icon(0xe61f, '#a074c4')
const elixir = icon(0xe62d, '#a074c4')
const zig = icon(0xe6a9, '#f69a1b')
const graphql = icon(0xe662, '#e535ab')
const sql = icon(0xe64d, '#dad8d8')
const text = icon(0xe64e, '#89e051')
const csv = icon(0xe64a, '#89e051')
const pdf = icon(0xe67d, '#b30b00')
const archive = icon(0xe6aa, '#eca517')
const font = icon(0xe659, '#ececec')
const video = icon(0xe69f, '#fd971f')
const audio = icon(0xe638, '#00afff')
const lock = icon(0xe672, '#bbbbbb')
const git = icon(0xe65d, '#f14c28')
const npm = icon(0xe616, '#cb3837')
const docker = icon(0xe650, '#458ee6')
const license = icon(0xe60a, '#d0bf41')
const makefile = icon(0xe673, '#6d8086')
const eslint = icon(0xe655, '#4b32c3')
const vite = icon(0xe8d7, '#9f64ff')
const tsconfig = icon(0xe69d, '#3178c6')
const editorconfig = icon(0xe652, '#fff2f2')
const vue = icon(0xe6a0, '#41b883')
const svelte = icon(0xe697, '#ff3e00')
const notebook = icon(0xe678, '#f57d01')
const wasm = icon(0xe6a1, '#654ff0')
const tex = icon(0xe69b, '#3d6117')

export const defaultFileIcon = icon(0xf15b)

const byName: Record<string, FileIcon> = {
  'package.json': npm,
  'package-lock.json': npm,
  '.npmrc': npm,
  '.gitignore': git,
  '.gitattributes': git,
  '.gitmodules': git,
  '.gitkeep': git,
  dockerfile: docker,
  '.dockerignore': docker,
  'docker-compose.yml': docker,
  'docker-compose.yaml': docker,
  makefile: makefile,
  license: license,
  'license.md': license,
  'license.txt': license,
  '.editorconfig': editorconfig,
  '.env': config,
  'yarn.lock': lock,
  'pnpm-lock.yaml': lock,
  'cargo.lock': lock,
  'cargo.toml': rust,
  'go.mod': go,
  'go.sum': go
}

const byPrefix: [string, FileIcon][] = [
  ['tsconfig', tsconfig],
  ['vite.config.', vite],
  ['vitest.config.', vite],
  ['electron.vite.config.', vite],
  ['eslint.config.', eslint],
  ['.eslintrc', eslint],
  ['.env.', config]
]

const byExtension: Record<string, FileIcon> = {
  ts: typescript,
  mts: typescript,
  cts: typescript,
  tsx: react,
  jsx: react,
  js: javascript,
  mjs: javascript,
  cjs: javascript,
  json: json,
  jsonc: json,
  json5: json,
  md: markdown,
  mdx: markdown,
  css: css,
  scss: sass,
  sass: sass,
  html: html,
  htm: html,
  py: python,
  rs: rust,
  go: go,
  yml: yaml,
  yaml: yaml,
  toml: config,
  ini: config,
  conf: config,
  cfg: config,
  xml: xml,
  svg: svg,
  png: image,
  jpg: image,
  jpeg: image,
  gif: image,
  webp: image,
  bmp: image,
  ico: image,
  avif: image,
  sh: shell,
  bash: shell,
  zsh: shell,
  fish: shell,
  ps1: powershell,
  psm1: powershell,
  psd1: powershell,
  c: c,
  h: c,
  cpp: cpp,
  cc: cpp,
  cxx: cpp,
  hpp: cpp,
  cs: csharp,
  java: java,
  rb: ruby,
  php: php,
  lua: lua,
  kt: kotlin,
  kts: kotlin,
  swift: swift,
  dart: dart,
  hs: haskell,
  ex: elixir,
  exs: elixir,
  zig: zig,
  graphql: graphql,
  gql: graphql,
  sql: sql,
  db: sql,
  sqlite: sql,
  txt: text,
  log: text,
  csv: csv,
  tsv: csv,
  pdf: pdf,
  zip: archive,
  gz: archive,
  tgz: archive,
  tar: archive,
  '7z': archive,
  rar: archive,
  ttf: font,
  otf: font,
  woff: font,
  woff2: font,
  mp4: video,
  mov: video,
  webm: video,
  mkv: video,
  mp3: audio,
  wav: audio,
  ogg: audio,
  flac: audio,
  lock: lock,
  vue: vue,
  svelte: svelte,
  ipynb: notebook,
  wasm: wasm,
  tex: tex
}

export function fileIcon(name: string): FileIcon {
  const lower = name.toLowerCase()
  const named = byName[lower] ?? byPrefix.find(([prefix]) => lower.startsWith(prefix))?.[1]
  if (named) return named
  const dot = lower.lastIndexOf('.')
  return (dot > 0 && byExtension[lower.slice(dot + 1)]) || defaultFileIcon
}

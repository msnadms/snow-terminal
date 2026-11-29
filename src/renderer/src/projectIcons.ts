import type { FileIcon } from './fileIcons'

export type ProjectShape = Awaited<ReturnType<typeof window.api.project.describe>>
export type ProjectRepo = ProjectShape['children'][number]
export type ProjectKind = NonNullable<ProjectShape['kind']>

const icon = (code: number, color?: string): FileIcon => ({
  glyph: String.fromCodePoint(code),
  color
})

const kindIcons: Record<ProjectKind, FileIcon> = {
  react: icon(0xe7ba, '#61dafb'),
  angular: icon(0xe753, '#dd0031'),
  vue: icon(0xe6a0, '#41b883'),
  svelte: icon(0xe697, '#ff3e00'),
  typescript: icon(0xe628, '#3178c6'),
  node: icon(0xe718, '#8cc84b'),
  dotnet: icon(0xf0aae, '#8a6cf0'),
  rust: icon(0xe7a8, '#dea584'),
  go: icon(0xe627, '#00add8'),
  python: icon(0xe606, '#ffbc03'),
  java: icon(0xe738, '#cc3e44'),
  kotlin: icon(0xe634, '#7f52ff'),
  ruby: icon(0xe605, '#cc3e44'),
  php: icon(0xe608, '#a074c4'),
  swift: icon(0xe699, '#e37933'),
  dart: icon(0xe64c, '#03589c'),
  elixir: icon(0xe62d, '#a074c4'),
  zig: icon(0xe6a9, '#f69a1b'),
  haskell: icon(0xe61f, '#a074c4'),
  cpp: icon(0xe646, '#f34b7d'),
  docker: icon(0xe650, '#458ee6')
}

const kindLabels: Record<ProjectKind, string> = {
  react: 'React',
  angular: 'Angular',
  vue: 'Vue',
  svelte: 'Svelte',
  typescript: 'TypeScript',
  node: 'Node.js',
  dotnet: '.NET',
  rust: 'Rust',
  go: 'Go',
  python: 'Python',
  java: 'Java',
  kotlin: 'Kotlin',
  ruby: 'Ruby',
  php: 'PHP',
  swift: 'Swift',
  dart: 'Dart',
  elixir: 'Elixir',
  zig: 'Zig',
  haskell: 'Haskell',
  cpp: 'C/C++',
  docker: 'Docker'
}

export const repoIcon = icon(0xf1d3, '#f14c28')
export const folderIcon = icon(0xf07b)

export function projectIcon(kind: ProjectKind | null, repo: boolean): FileIcon {
  return kind ? kindIcons[kind] : repo ? repoIcon : folderIcon
}

export function projectLabel(kind: ProjectKind | null, repo: boolean): string {
  return kind ? kindLabels[kind] : repo ? 'Git repository' : 'Folder'
}

export interface ChildIcon {
  icon: FileIcon
  label: string
  repos: string[]
}

export function childIcons(children: ProjectRepo[]): ChildIcon[] {
  const byKind = new Map<ProjectKind | null, ChildIcon>()
  for (const child of children) {
    const existing = byKind.get(child.kind)
    if (existing) existing.repos.push(child.name)
    else {
      byKind.set(child.kind, {
        icon: projectIcon(child.kind, true),
        label: projectLabel(child.kind, true),
        repos: [child.name]
      })
    }
  }
  return [...byKind.values()]
}

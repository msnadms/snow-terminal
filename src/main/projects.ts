import { ipcMain } from 'electron'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { samePath } from './config'
import { discoveryState } from './gitWatch'

export type ProjectKind =
  | 'react'
  | 'angular'
  | 'vue'
  | 'svelte'
  | 'typescript'
  | 'node'
  | 'dotnet'
  | 'rust'
  | 'go'
  | 'python'
  | 'java'
  | 'kotlin'
  | 'ruby'
  | 'php'
  | 'swift'
  | 'dart'
  | 'elixir'
  | 'zig'
  | 'haskell'
  | 'cpp'
  | 'docker'

export interface ProjectRepo {
  path: string
  name: string
  common: string
  kind: ProjectKind | null
}

export interface ProjectShape {
  repo: ProjectRepo | null
  children: ProjectRepo[]
  kind: ProjectKind | null
}

type PackageJson = Partial<
  Record<'dependencies' | 'devDependencies' | 'peerDependencies', Record<string, unknown>>
>

const maxNestedDirs = 16
const skippedDirs = new Set(['node_modules', 'bin', 'obj', 'target', 'dist', 'out', 'build'])

const dotnetProject = /\.(sln|slnx|csproj|fsproj|vbproj)$/
const cabalProject = /\.cabal$/

export function packageKind(pkg: PackageJson | null, names: Set<string>): ProjectKind {
  const deps = {
    ...pkg?.peerDependencies,
    ...pkg?.devDependencies,
    ...pkg?.dependencies
  }
  const has = (name: string): boolean => Object.hasOwn(deps, name)
  if (has('@angular/core')) return 'angular'
  if (has('react') || has('react-native') || has('next')) return 'react'
  if (has('vue') || has('nuxt')) return 'vue'
  if (has('svelte')) return 'svelte'
  if (has('typescript') || names.has('tsconfig.json')) return 'typescript'
  return 'node'
}

export function markerKind(fileNames: string[], pkg: PackageJson | null): ProjectKind | null {
  const names = new Set(fileNames.map((name) => name.toLowerCase()))
  const any = (...candidates: string[]): boolean => candidates.some((name) => names.has(name))
  const matching = (pattern: RegExp): boolean => [...names].some((name) => pattern.test(name))

  if (matching(dotnetProject) || any('global.json', 'directory.build.props')) return 'dotnet'
  if (any('cargo.toml')) return 'rust'
  if (any('go.mod')) return 'go'
  if (any('package.json')) return packageKind(pkg, names)
  if (any('pyproject.toml', 'requirements.txt', 'setup.py', 'pipfile', 'setup.cfg')) return 'python'
  if (any('build.gradle.kts', 'settings.gradle.kts')) return 'kotlin'
  if (any('pom.xml', 'build.gradle', 'settings.gradle')) return 'java'
  if (any('gemfile')) return 'ruby'
  if (any('composer.json')) return 'php'
  if (any('package.swift')) return 'swift'
  if (any('pubspec.yaml')) return 'dart'
  if (any('mix.exs')) return 'elixir'
  if (any('build.zig')) return 'zig'
  if (any('stack.yaml') || matching(cabalProject)) return 'haskell'
  if (any('cmakelists.txt', 'meson.build')) return 'cpp'
  if (any('dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yaml')) {
    return 'docker'
  }
  return null
}

async function readPackage(file: string): Promise<PackageJson | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as PackageJson) : null
  } catch {
    return null
  }
}

async function kindAt(dir: string, nested: boolean): Promise<ProjectKind | null> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name)
  const manifest = files.find((name) => name.toLowerCase() === 'package.json')
  const pkg = manifest ? await readPackage(path.join(dir, manifest)) : null
  const own = markerKind(files, pkg)
  if (own || !nested) return own

  const dirs = entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        !skippedDirs.has(entry.name.toLowerCase())
    )
    .map((entry) => entry.name)
    .sort((a, b) => (a === 'src' ? -1 : b === 'src' ? 1 : a.localeCompare(b)))
    .slice(0, maxNestedDirs)
  const kinds = await Promise.all(dirs.map((name) => kindAt(path.join(dir, name), false)))
  return kinds.find((kind) => kind !== null) ?? null
}

export async function projectKind(dir: string): Promise<ProjectKind | null> {
  return kindAt(dir, true)
}

export async function describeProject(cwd: string): Promise<ProjectShape> {
  const state = await discoveryState(cwd)
  if (state.root) {
    const [repo] = state.repos
    const kind = samePath(cwd, state.root)
      ? await projectKind(cwd)
      : ((await kindAt(cwd, false)) ?? (await projectKind(state.root)))
    return {
      repo: repo ? { ...repo, kind } : null,
      children: [],
      kind
    }
  }
  const children = await Promise.all(
    state.repos.map(async (repo) => ({ ...repo, kind: await projectKind(repo.path) }))
  )
  return {
    repo: null,
    children,
    kind: children.length > 0 ? null : await kindAt(cwd, false)
  }
}

export function registerProjectHandlers(): void {
  ipcMain.handle('project:describe', (_event, cwd: string) => describeProject(cwd))
}

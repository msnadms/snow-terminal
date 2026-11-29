import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { markerKind, projectKind } from '../src/main/projects'

describe('markerKind', () => {
  it('reads the framework from package.json dependencies', () => {
    expect(markerKind(['package.json'], { dependencies: { react: '^19' } })).toBe('react')
    expect(markerKind(['package.json'], { dependencies: { '@angular/core': '^18' } })).toBe(
      'angular'
    )
    expect(markerKind(['package.json'], { devDependencies: { typescript: '^5' } })).toBe(
      'typescript'
    )
    expect(markerKind(['package.json', 'tsconfig.json'], null)).toBe('typescript')
    expect(markerKind(['package.json'], null)).toBe('node')
  })

  it('recognizes .NET by solution or project files, ignoring case', () => {
    expect(markerKind(['App.SLN'], null)).toBe('dotnet')
    expect(markerKind(['Api.csproj', 'package.json'], { dependencies: { react: '1' } })).toBe(
      'dotnet'
    )
  })

  it('tells Kotlin Gradle builds from Java ones', () => {
    expect(markerKind(['build.gradle.kts'], null)).toBe('kotlin')
    expect(markerKind(['pom.xml'], null)).toBe('java')
  })

  it('returns null when no marker matches', () => {
    expect(markerKind(['README.md', 'notes.txt'], null)).toBeNull()
  })
})

describe('projectKind', () => {
  let dir: string | undefined

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = undefined
  })

  it('falls back to one level of subfolders, preferring src', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'snow-projects-'))
    await mkdir(path.join(dir, 'docs'))
    await writeFile(path.join(dir, 'docs', 'Cargo.toml'), '')
    await mkdir(path.join(dir, 'src'))
    await writeFile(path.join(dir, 'src', 'Snow.sln'), '')
    await mkdir(path.join(dir, 'node_modules'))
    await writeFile(path.join(dir, 'node_modules', 'go.mod'), '')
    expect(await projectKind(dir)).toBe('dotnet')
  })

  it('parses package.json from disk', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'snow-projects-'))
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { vue: '3' } }))
    expect(await projectKind(dir)).toBe('vue')
  })
})

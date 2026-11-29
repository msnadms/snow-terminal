import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  cleanSetupEdit,
  refusedSetupPatterns,
  setupPattern,
  validateWorktreeSetup,
  withSetupEntry
} from '../src/main/snowconfig'
import { copySetupFiles, setupPathspecs, untrackedPaths } from '../src/main/worktreeSetup'

describe('setupPattern', () => {
  it('normalizes separators and keeps relative patterns', () => {
    expect(setupPattern(' .env* ')).toBe('.env*')
    expect(setupPattern('config\\local.json')).toBe('config/local.json')
    expect(setupPattern('**/.env.local')).toBe('**/.env.local')
  })

  it('refuses patterns that could reach outside the repo or carry pathspec magic', () => {
    expect(setupPattern('')).toBeNull()
    expect(setupPattern('/etc/passwd')).toBeNull()
    expect(setupPattern('C:/secrets')).toBeNull()
    expect(setupPattern('../other/.env')).toBeNull()
    expect(setupPattern('a/../../b')).toBeNull()
    expect(setupPattern(':(top).env')).toBeNull()
  })
})

describe('validateWorktreeSetup', () => {
  it('keeps entries with a repo and something to do', () => {
    const raw = {
      worktreeSetup: [
        { repo: ' ~/code/app ', copy: ['.env*', '.env*', '../x', 3], run: ' npm ci ' },
        { repo: '~/code/lib', run: 'pnpm i' },
        { repo: '~/code/empty' },
        { copy: ['.env'] },
        'nope'
      ]
    }
    expect(validateWorktreeSetup(raw, 'worktreeSetup')).toEqual([
      { repo: '~/code/app', copy: ['.env*'], run: 'npm ci' },
      { repo: '~/code/lib', run: 'pnpm i' }
    ])
  })

  it('ignores a missing or malformed field', () => {
    expect(validateWorktreeSetup({}, 'worktreeSetup')).toEqual([])
    expect(validateWorktreeSetup({ worktreeSetup: {} }, 'worktreeSetup')).toEqual([])
  })
})

describe('cleanSetupEdit', () => {
  it('normalizes patterns, reports refused ones and trims the command', () => {
    expect(
      cleanSetupEdit({ copy: [' .env* ', '', '.env*', '../x', 'a\\b'], run: ' npm i ' })
    ).toEqual({
      copy: ['.env*', 'a/b'],
      run: 'npm i',
      rejected: ['../x']
    })
  })
})

describe('withSetupEntry', () => {
  const repo = path.join(os.homedir(), 'code', 'app')

  it('replaces the matching entry in place and keeps the others verbatim', () => {
    const source = [
      { repo: '~/code/lib', run: 'pnpm i', extra: 1 },
      { repo: '~/code/app', run: 'npm ci' },
      'junk'
    ]
    expect(withSetupEntry(source, repo, { copy: ['.env'], run: 'npm install' })).toEqual([
      { repo: '~/code/lib', run: 'pnpm i', extra: 1 },
      { repo: '~/code/app', copy: ['.env'], run: 'npm install' },
      'junk'
    ])
  })

  it('appends when nothing matches and removes when the setup is empty', () => {
    expect(withSetupEntry(undefined, repo, { copy: [], run: 'make' })).toEqual([
      { repo: '~/code/app', run: 'make' }
    ])
    expect(withSetupEntry([{ repo: '~/code/app', run: 'x' }], repo, { copy: [], run: '' })).toEqual(
      []
    )
  })

  it('keeps hand-written keys of the replaced entry', () => {
    const source = [{ repo: '~/code/app', copy: ['.env', '/abs'], run: 'npm ci', note: 'x' }]
    expect(withSetupEntry(source, repo, { copy: ['.env'], run: '' })).toEqual([
      { repo: '~/code/app', copy: ['.env'], note: 'x' }
    ])
  })

  it('touches only the first entry for the repo, keeping duplicates verbatim', () => {
    const duplicate = { repo: repo, run: 'make', note: 'y' }
    const source = [{ repo: '~/code/app', run: 'npm ci' }, duplicate]
    expect(withSetupEntry(source, repo, { copy: [], run: 'npm install' })).toEqual([
      { repo: '~/code/app', run: 'npm install' },
      duplicate
    ])
    expect(withSetupEntry(source, repo, { copy: [], run: '' })).toEqual([duplicate])
  })

  it('refuses a field that is not a list', () => {
    expect(withSetupEntry({ repo: '~/code/app' }, repo, { copy: [], run: '' })).toBeNull()
    expect(withSetupEntry('npm ci', repo, { copy: [], run: 'make' })).toBeNull()
  })
})

describe('refusedSetupPatterns', () => {
  const repo = path.join(os.homedir(), 'code', 'app')

  it('lists the matching entry patterns the validator drops', () => {
    const source = [
      { repo: '~/code/lib', copy: ['/x'] },
      { repo: '~/code/app', copy: ['.env', '/abs/secret', '../up', '/abs/secret'] }
    ]
    expect(refusedSetupPatterns(source, repo)).toEqual(['/abs/secret', '../up'])
    expect(refusedSetupPatterns({}, repo)).toEqual([])
  })
})

describe('setupPathspecs', () => {
  it('prefixes glob magic and drops trailing slashes', () => {
    expect(setupPathspecs(['.env*', 'certs/'])).toEqual([':(glob).env*', ':(glob)certs'])
  })
})

describe('untrackedPaths', () => {
  it('splits NUL-separated output and dedupes', () => {
    expect(untrackedPaths('a\0b/c\0a\0')).toEqual(['a', 'b/c'])
    expect(untrackedPaths('')).toEqual([])
  })
})

describe('copySetupFiles', () => {
  const scratch: string[] = []
  afterEach(() => {
    for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })

  const git = (cwd: string, ...args: string[]): void => {
    execFileSync('git', args, { cwd, stdio: 'ignore' })
  }

  it('copies matching untracked files and never overwrites', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-setup-'))
    scratch.push(root)
    const repo = path.join(root, 'repo')
    const worktree = path.join(root, 'wt')
    fs.mkdirSync(repo)
    git(repo, 'init', '-q')
    fs.writeFileSync(path.join(repo, '.gitignore'), '.env*\nnode_modules/\n')
    fs.writeFileSync(path.join(repo, 'tracked.txt'), 'x')
    git(repo, 'add', '-A')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init')
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree)

    fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1')
    fs.writeFileSync(path.join(repo, '.env.local'), 'LOCAL=1')
    fs.mkdirSync(path.join(repo, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'node_modules', 'pkg', 'index.js'), '')
    fs.writeFileSync(path.join(worktree, '.env.local'), 'KEEP=1')

    const outcome = await copySetupFiles(repo, worktree, ['.env*'])

    expect(outcome).toEqual({ copied: 1, existing: 1, failed: [], skipped: 0 })
    expect(fs.readFileSync(path.join(worktree, '.env'), 'utf8')).toBe('SECRET=1')
    expect(fs.readFileSync(path.join(worktree, '.env.local'), 'utf8')).toBe('KEEP=1')
    expect(fs.existsSync(path.join(worktree, 'node_modules'))).toBe(false)
  })
  it('copies the file a symlink points at rather than the link', async (context) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-setup-'))
    scratch.push(root)
    const repo = path.join(root, 'repo')
    const worktree = path.join(root, 'wt')
    fs.mkdirSync(repo)
    git(repo, 'init', '-q')
    fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n')
    git(repo, 'add', '-A')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init')
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree)
    fs.writeFileSync(path.join(root, 'secrets.env'), 'SECRET=1')
    try {
      fs.symlinkSync(path.join('..', 'secrets.env'), path.join(repo, '.env'), 'file')
    } catch {
      context.skip()
    }

    const outcome = await copySetupFiles(repo, worktree, ['.env'])

    expect(outcome).toEqual({ copied: 1, existing: 0, failed: [], skipped: 0 })
    expect(fs.lstatSync(path.join(worktree, '.env')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(worktree, '.env'), 'utf8')).toBe('SECRET=1')
  })

  it('refuses a nested repository instead of copying it whole', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-setup-'))
    scratch.push(root)
    const repo = path.join(root, 'repo')
    const worktree = path.join(root, 'wt')
    fs.mkdirSync(repo)
    git(repo, 'init', '-q')
    git(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init'
    )
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree)
    const nested = path.join(repo, 'packages', 'tool')
    fs.mkdirSync(nested, { recursive: true })
    git(nested, 'init', '-q')
    fs.writeFileSync(path.join(nested, 'a.txt'), 'x')

    const outcome = await copySetupFiles(repo, worktree, ['packages/**'])

    expect(outcome.copied).toBe(0)
    expect(outcome.failed).toHaveLength(1)
    expect(outcome.failed[0]).toContain('packages/tool')
    expect(fs.existsSync(path.join(worktree, 'packages'))).toBe(false)
  })
})

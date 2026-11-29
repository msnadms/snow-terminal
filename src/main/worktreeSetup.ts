import { ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'
import { collapseHome } from './config'
import { errorText, gitFor, mainWorktreeRoot, strictlyInside } from './gitCore'
import { log } from './log'
import {
  cleanSetupEdit,
  readWorktreeSetup,
  setWorktreeSetup,
  worktreeSetupFor,
  type WorktreeSetup,
  type WorktreeSetupEdit,
  type WorktreeSetupRead
} from './snowconfig'
import type { WorkflowResult } from './workflowTypes'

export const maxSetupFiles = 5000
const copyConcurrency = 16
const maxReportedFailures = 10

export interface SetupCopy {
  copied: number
  existing: number
  failed: string[]
  skipped: number
}

export function setupPathspecs(patterns: string[]): string[] {
  return patterns.map((pattern) => `:(glob)${pattern.replace(/\/+$/, '')}`)
}

export function untrackedPaths(output: string): string[] {
  return [...new Set(output.split('\0').filter(Boolean))]
}

async function missing(target: string): Promise<boolean> {
  try {
    await fs.promises.lstat(target)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
}

async function existingReal(target: string): Promise<string> {
  let probe = target
  for (;;) {
    try {
      return await fs.promises.realpath(probe)
    } catch (error) {
      const parent = path.dirname(probe)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === probe) throw error
      probe = parent
    }
  }
}

async function insideRoot(root: string, directory: string): Promise<boolean> {
  const real = await existingReal(directory)
  return real === root || strictlyInside(root, real)
}

async function copyEntry(from: string, to: string, root: string): Promise<boolean> {
  if (!(await insideRoot(root, path.dirname(to))))
    throw new Error('lies behind a link leading out of the worktree, which is never followed')
  if (!(await missing(to))) return false
  const linked = (await fs.promises.lstat(from)).isSymbolicLink()
  const stat = await fs.promises.stat(from)
  if (linked && stat.isDirectory()) throw new Error('links to a folder, which is never copied')
  if (stat.isDirectory())
    throw new Error('is a nested repository or worktree, which is never copied')
  if (!stat.isFile()) throw new Error('is not a regular file')
  await fs.promises.mkdir(path.dirname(to), { recursive: true })
  if (!(await insideRoot(root, path.dirname(to))))
    throw new Error('lies behind a link leading out of the worktree, which is never followed')
  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL)
  return true
}

export async function copySetupFiles(
  repo: string,
  destination: string,
  patterns: string[]
): Promise<SetupCopy> {
  const listing = await gitFor(repo).raw([
    'ls-files',
    '-o',
    '-z',
    '--',
    ...setupPathspecs(patterns)
  ])
  const paths = untrackedPaths(listing)
  const chosen = paths.slice(0, maxSetupFiles)
  const outcome: SetupCopy = {
    copied: 0,
    existing: 0,
    failed: [],
    skipped: paths.length - chosen.length
  }

  const root = await fs.promises.realpath(destination)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < chosen.length) {
      const relative = chosen[next++].replace(/\/+$/, '')
      try {
        const copied = await copyEntry(
          path.join(repo, relative),
          path.join(destination, relative),
          root
        )
        if (copied) outcome.copied++
        else outcome.existing++
      } catch (error) {
        outcome.failed.push(`${relative}: ${errorText(error)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: copyConcurrency }, worker))
  return outcome
}

function copyProblems(outcome: SetupCopy): string {
  const lines = outcome.failed.slice(0, maxReportedFailures)
  if (outcome.failed.length > lines.length)
    lines.push(`…and ${outcome.failed.length - lines.length} more`)
  if (outcome.skipped > 0)
    lines.push(
      `${outcome.skipped} more matching files were not copied (limit ${maxSetupFiles}). Install dependencies with "run" instead of copying them.`
    )
  return lines.join('\n')
}

function withProblem(result: WorkflowResult, error: string, detail: string): WorkflowResult {
  if (result.ok) return { ...result, ok: false, error, detail }
  const extra = [error, detail].filter(Boolean).join('\n')
  return { ...result, detail: [result.detail, extra].filter(Boolean).join('\n\n') }
}

export async function withWorktreeSetup(result: WorkflowResult): Promise<WorkflowResult> {
  if (!result.created || result.restoreFailed || !result.worktree) return result
  const repo = await mainWorktreeRoot(result.worktree)
  const setup = repo ? worktreeSetupFor(repo) : null
  if (!repo || !setup) return result

  const next: WorkflowResult = setup.run ? { ...result, setup: setup.run } : result
  if (!setup.copy) return next

  const name = result.branch ?? collapseHome(result.worktree)
  try {
    const outcome = await copySetupFiles(repo, result.worktree, setup.copy)
    log('info', 'workflow', 'worktree setup copied', {
      worktree: result.worktree,
      copied: outcome.copied,
      existing: outcome.existing,
      failed: outcome.failed.length,
      skipped: outcome.skipped
    })
    if (outcome.failed.length === 0 && outcome.skipped === 0) return next
    return withProblem(
      next,
      `Created ${name}'s workspace, but not every setup file was copied`,
      copyProblems(outcome)
    )
  } catch (error) {
    return withProblem(
      next,
      `Created ${name}'s workspace, but could not copy its setup files`,
      errorText(error)
    )
  }
}

export interface WorktreeSetupState extends WorktreeSetupRead {
  repo: string
}

export interface WorktreeSetupSaved {
  setup: WorktreeSetup | null
  rejected: string[]
  error?: string
}

export function registerWorktreeSetupHandlers(): void {
  ipcMain.handle(
    'worktreeSetup:get',
    async (_event, cwd: string): Promise<WorktreeSetupState | null> => {
      const repo = await mainWorktreeRoot(String(cwd ?? ''))
      return repo ? { repo, ...readWorktreeSetup(repo) } : null
    }
  )
  ipcMain.handle(
    'worktreeSetup:set',
    async (_event, cwd: string, edit: WorktreeSetupEdit): Promise<WorktreeSetupSaved> => {
      const repo = await mainWorktreeRoot(String(cwd ?? ''))
      if (!repo) return { setup: null, rejected: [], error: 'Not a git repository' }
      const { copy, run, rejected } = cleanSetupEdit(edit)
      const result = setWorktreeSetup(repo, { copy, run })
      if (result.error) return { setup: worktreeSetupFor(repo), rejected, error: result.error }
      return { setup: worktreeSetupFor(repo), rejected }
    }
  )
}

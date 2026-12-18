import { execFile, spawn, type ChildProcess } from 'child_process'
import { ipcMain, net } from 'electron'
import {
  authorization,
  azureRepoOf,
  checksRollup,
  detailKey,
  evaluationsUrl,
  listOf,
  openThreads,
  pickPull,
  policyChecks,
  projectIdOf,
  pullState,
  pullsUrl,
  summarize,
  threadsUrl,
  type AzureRepo
} from './azureDevOps'
import { boundedCache } from './cache'
import { errorText, gitFor, remoteName } from './gitCore'
import { githubPulls, githubRepoOf, pullsQuery, pullsVariables, type GithubRepo } from './github'
import { webUrl } from './forge'
import type { PullRequestCheck, PullRequestStatus, PullRequestSummary } from './pullRequestTypes'

const statusTtlMs = 45_000
const requestTimeoutMs = 15_000
const credentialTimeoutMs = 15_000
const maxBranches = 50
const githubBatch = 25
const azureConcurrency = 4
const detailTtlMs = 5 * 60_000
const closedTtlMs = 2 * 60_000
const maxAzureBranches = 512
const azureDevOpsResource = '499b84ac-1321-427f-aa17-267ca6b5a6ee'

class AuthError extends Error {}

class ForbiddenError extends Error {}

export function azureDenied(error: unknown): boolean {
  return error instanceof ForbiddenError || error instanceof AuthError
}

export function refusedToken(error: unknown): Error {
  return error instanceof AuthError ? error : new AuthError(errorText(error))
}

export function refusedScope(error: unknown): unknown {
  return error instanceof AuthError
    ? new ForbiddenError(
        'Azure DevOps refused this request though the sign-in works: the token may lack the Code (read) scope'
      )
    : error
}

const unsupported: PullRequestStatus = { supported: false, pulls: {} }
const statusCache = boundedCache<{ at: number; status: Promise<PullRequestStatus> }>(64)
const azureTokens = new Map<string, Promise<string | null>>()

function stdinCommand(
  file: string,
  args: string[],
  input: string,
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const chunks: Buffer[] = []
    const timer = setTimeout(() => child.kill(), credentialTimeoutMs)
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'))
      else reject(new Error(`${file} exited with ${code}`))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}

export function credentialPassword(output: string, host: string): string | null {
  const fields = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at > 0) fields.set(line.slice(0, at), line.slice(at + 1))
  }
  if (fields.get('protocol') !== 'https') return null
  if ((fields.get('host') ?? '').toLowerCase() !== host) return null
  return fields.get('password') || null
}

async function credentialManagerToken(
  cwd: string,
  remote: string,
  host: string
): Promise<string | null> {
  if (!remote.startsWith('https://') || /[\r\n\0]/.test(remote)) return null
  try {
    const output = await stdinCommand(
      'git',
      ['-c', 'credential.interactive=false', 'credential', 'fill'],
      `url=${remote}\n\n`,
      { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '' },
      cwd
    )
    return credentialPassword(output, host)
  } catch {
    return null
  }
}

function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid)
    execFile(
      'taskkill',
      ['/pid', String(child.pid), '/T', '/F'],
      { windowsHide: true },
      () => undefined
    )
  else child.kill()
}

function azureCliToken(): Promise<string | null> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined = undefined
    const child = execFile(
      'az',
      [
        'account',
        'get-access-token',
        '--resource',
        azureDevOpsResource,
        '--query',
        'accessToken',
        '-o',
        'tsv'
      ],
      { windowsHide: true, shell: process.platform === 'win32' },
      (error, stdout) => {
        clearTimeout(timer)
        resolve(error ? null : stdout.trim() || null)
      }
    )
    timer = setTimeout(() => killTree(child), credentialTimeoutMs)
  })
}

async function azureToken(
  cwd: string,
  origin: string,
  remote: string
): Promise<{ token: string; cached: boolean } | null> {
  const key = tokenKey(origin, remote)
  let pending = azureTokens.get(key)
  const cached = pending !== undefined
  if (!pending) {
    const host = new URL(origin).hostname
    pending = (async () =>
      process.env.AZURE_DEVOPS_EXT_PAT?.trim() ||
      (await credentialManagerToken(cwd, remote, host)) ||
      (await azureCliToken()))()
    azureTokens.set(key, pending)
  }
  const token = await pending
  if (token) return { token, cached }
  if (azureTokens.get(key) === pending) azureTokens.delete(key)
  return null
}

export function forgetAzureTokens(): void {
  azureTokens.clear()
}

function tokenKey(origin: string, remote: string): string {
  return `${origin}\n${remote}`
}

export type AzureSignedIn<T> = { ok: true; value: T } | { ok: false; error: string; detail: string }

export async function withAzureToken<T>(
  cwd: string,
  origin: string,
  remote: string,
  run: (token: string) => Promise<T>
): Promise<AzureSignedIn<T>> {
  const refused = {
    ok: false as const,
    error: 'Azure DevOps refused the sign-in',
    detail: azureSignIn
  }
  const first = await azureToken(cwd, origin, remote)
  if (!first) return { ok: false, error: 'Not signed in to Azure DevOps', detail: azureSignIn }
  try {
    return { ok: true, value: await run(first.token) }
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    azureTokens.delete(tokenKey(origin, remote))
    if (!first.cached) return refused
  }
  const fresh = await azureToken(cwd, origin, remote)
  if (!fresh) return { ok: false, error: 'Not signed in to Azure DevOps', detail: azureSignIn }
  try {
    return { ok: true, value: await run(fresh.token) }
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    azureTokens.delete(tokenKey(origin, remote))
    return refused
  }
}

export async function azureGet(url: string, token: string): Promise<unknown> {
  return (await azureGetPage(url, token)).body
}

export async function azureGetPage(
  url: string,
  token: string
): Promise<{ body: unknown; continuation: string | null }> {
  const response = await net.fetch(url, {
    headers: { Authorization: authorization(token), Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(requestTimeoutMs)
  })
  const { status } = response
  if (status === 0 || status === 203 || status === 401 || (status >= 300 && status < 400))
    throw new AuthError(`Azure DevOps answered ${status}`)
  if (status === 403)
    throw new ForbiddenError(
      'Azure DevOps answered 403: the signed-in account may not read pull requests in this repository'
    )
  if (!response.ok) throw new Error(`Azure DevOps answered ${status}`)
  if (!(response.headers.get('content-type') ?? '').includes('application/json'))
    throw new AuthError('Azure DevOps answered with a sign-in page')
  const continuation = response.headers.get('x-ms-continuationtoken')
  return { body: await response.json(), continuation: continuation || null }
}

type AzurePull = NonNullable<ReturnType<typeof pickPull>>

interface AzureDetails {
  key: string
  at: number
  checks: PullRequestCheck[]
}

const azureDetails = boundedCache<AzureDetails>(maxAzureBranches)
const azureClosed = boundedCache<{ at: number; pull: AzurePull | null }>(maxAzureBranches)

async function closedPull(
  repo: AzureRepo,
  branch: string,
  branchKey: string,
  token: string
): Promise<AzurePull | null> {
  const cached = azureClosed.get(branchKey)
  if (cached && Date.now() - cached.at < closedTtlMs) return cached.pull
  const pull = pickPull(listOf(await azureGet(pullsUrl(repo, branch, 'all'), token)))
  if (!pull || pull.status !== 'active') azureClosed.set(branchKey, { at: Date.now(), pull })
  return pull
}

async function azurePull(
  repo: AzureRepo,
  branch: string,
  token: string
): Promise<PullRequestSummary | null> {
  const branchKey = [repo.origin, repo.project, repo.repository, branch].join('\0')
  const pull =
    pickPull(listOf(await azureGet(pullsUrl(repo, branch, 'active'), token))) ??
    (await closedPull(repo, branch, branchKey, token))
  if (!pull) return null
  const state = pullState(pull)
  if (state !== 'active' && state !== 'draft') return summarize(repo, pull, null, null)
  azureClosed.delete(branchKey)
  const key = detailKey(pull)
  const cached = azureDetails.get(branchKey)
  const reused = key && cached?.key === key && Date.now() - cached.at < detailTtlMs ? cached : null
  const id = pull.pullRequestId as number
  const projectId = projectIdOf(pull)
  const [threadsBody, evaluated] = await Promise.allSettled([
    azureGet(threadsUrl(repo, id), token),
    reused
      ? Promise.resolve(reused.checks)
      : projectId
        ? azureGet(evaluationsUrl(repo.origin, projectId, id), token).then((body) =>
            policyChecks(listOf(body))
          )
        : Promise.reject()
  ])
  const threads = threadsBody.status === 'fulfilled' ? openThreads(listOf(threadsBody.value)) : null
  const checks = evaluated.status === 'fulfilled' ? evaluated.value : null
  const passed = checks !== null && checksRollup(checks) === 'passed'
  if (reused) return summarize(repo, pull, checks, threads)
  if (key && passed) azureDetails.set(branchKey, { key, at: Date.now(), checks })
  else azureDetails.delete(branchKey)
  return summarize(repo, pull, checks, threads)
}

export const azureSignIn = [
  'snow reads Azure DevOps with an AZURE_DEVOPS_EXT_PAT environment variable when one is set, which',
  'overrides everything else, then the credential git already uses for this remote (Git Credential',
  'Manager), then the Azure CLI (az login). Clear or renew the variable if it holds a stale token;',
  'otherwise push or fetch once from a terminal to sign in, then look again.'
].join('\n')

async function azurePulls(
  repo: AzureRepo,
  branches: string[],
  token: string
): Promise<{ pulls: Record<string, PullRequestSummary | null>; failure: unknown }> {
  const result = await azurePullsOnce(repo, branches, token)
  if (result.failure instanceof AuthError) throw result.failure
  return result
}

async function azurePullsOnce(
  repo: AzureRepo,
  branches: string[],
  token: string
): Promise<{ pulls: Record<string, PullRequestSummary | null>; failure: unknown }> {
  const pulls: Record<string, PullRequestSummary | null> = Object.create(null)
  let failure: unknown = null
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < branches.length && !(failure instanceof AuthError)) {
      const branch = branches[next++]
      try {
        pulls[branch] = await azurePull(repo, branch, token)
      } catch (error) {
        if (!failure || error instanceof AuthError) failure = error
      }
    }
  }
  await Promise.all(Array.from({ length: azureConcurrency }, worker))
  return { pulls, failure }
}

async function azureStatus(
  cwd: string,
  repo: AzureRepo,
  remote: string,
  branches: string[]
): Promise<PullRequestStatus> {
  const result = await withAzureToken(cwd, repo.origin, remote, (token) =>
    azurePulls(repo, branches, token)
  )
  if (!result.ok) return { supported: true, error: result.error, detail: result.detail, pulls: {} }
  const { pulls, failure } = result.value
  if (failure)
    return {
      supported: true,
      error: 'Could not read pull requests from Azure DevOps',
      detail: errorText(failure),
      pulls
    }
  return { supported: true, pulls }
}

export function gh(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'gh',
      args,
      { timeout: requestTimeoutMs * 2, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') return reject(new Error('gh-missing'))
        if (stdout.trim().startsWith('{')) return resolve(stdout)
        reject(new Error(stderr.trim() || error.message))
      }
    )
  })
}

async function githubStatus(repo: GithubRepo, branches: string[]): Promise<PullRequestStatus> {
  const pulls: Record<string, PullRequestSummary | null> = Object.create(null)
  try {
    for (let start = 0; start < branches.length; start += githubBatch) {
      const batch = branches.slice(start, start + githubBatch)
      const args = [
        'api',
        'graphql',
        '--hostname',
        repo.host,
        '-f',
        `query=${pullsQuery(batch.length)}`
      ]
      args.push('-f', `owner=${repo.owner}`, '-f', `name=${repo.name}`)
      for (const [key, value] of pullsVariables(batch)) args.push('-f', `${key}=${value}`)
      Object.assign(pulls, githubPulls(JSON.parse(await gh(args)), batch))
    }
  } catch (error) {
    const { signedOut, ...problem } = githubProblem(
      repo.host,
      error,
      'Could not read pull requests from GitHub'
    )
    return { supported: true, ...problem, pulls: signedOut ? {} : pulls }
  }
  return { supported: true, pulls }
}

export function githubProblem(
  host: string,
  error: unknown,
  fallback: string
): { error: string; detail: string; signedOut: boolean } {
  const message = errorText(error)
  if (message === 'gh-missing')
    return {
      error: 'GitHub CLI not found',
      detail: 'snow reads GitHub pull requests through gh. Install it and run gh auth login.',
      signedOut: true
    }
  if (/auth login|not logged in|authentication|bad credentials/i.test(message))
    return {
      error: 'Not signed in to GitHub',
      detail: `Run gh auth login${host === 'github.com' ? '' : ` --hostname ${host}`}.`,
      signedOut: true
    }
  return { error: fallback, detail: message, signedOut: false }
}

async function lookup(cwd: string, branches: string[]): Promise<PullRequestStatus> {
  const remote = await remoteName(cwd)
  if (!remote) return unsupported
  let raw: string
  try {
    raw = (await gitFor(cwd).raw(['remote', 'get-url', remote])).trim()
  } catch {
    return unsupported
  }
  const url = webUrl(raw)
  if (!url) return unsupported
  const azure = azureRepoOf(url)
  if (azure) return { ...(await azureStatus(cwd, azure, raw, branches)), forge: 'azure' }
  const github = githubRepoOf(url)
  if (github) return { ...(await githubStatus(github, branches)), forge: 'github' }
  return unsupported
}

export function pullRequestStatus(
  cwd: string,
  branches: string[],
  force = false
): Promise<PullRequestStatus> {
  const key = `${cwd}\0${branches.join('\0')}`
  const cached = statusCache.get(key)
  if (!force && cached && Date.now() - cached.at < statusTtlMs) return cached.status
  const status = lookup(cwd, branches).catch((error): PullRequestStatus => ({
    supported: true,
    error: 'Could not read pull requests',
    detail: errorText(error),
    pulls: {}
  }))
  const entry = { at: Date.now(), status }
  statusCache.set(key, entry)
  void status.then((result) => {
    if (result.error && statusCache.get(key) === entry) statusCache.delete(key)
  })
  return status
}

export function registerPullRequestHandlers(): void {
  ipcMain.handle('pr:status', (_event, cwd: unknown, branches: unknown, force: unknown) => {
    if (typeof cwd !== 'string' || !cwd || !Array.isArray(branches)) return unsupported
    const all = [
      ...new Set(branches.filter((b): b is string => typeof b === 'string' && b.trim() !== ''))
    ].sort()
    const names = all.slice(0, maxBranches)
    if (names.length === 0) return unsupported
    const status = pullRequestStatus(cwd, names, force === true)
    if (all.length === names.length) return status
    return status.then((result) =>
      !result.supported || result.error
        ? result
        : {
            ...result,
            error: `Showing the first ${maxBranches} of ${all.length} workspaces`,
            detail: `snow looks up pull requests for at most ${maxBranches} branches per repository, in name order.`
          }
    )
  })
}

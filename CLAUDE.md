# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## What this is

`snow` is a terminal emulator and AI workflow helper built with Electron + React + TypeScript
(scaffolded with electron-vite): a workspace of terminal panes hosting Claude/Codex sessions
alongside a git view.

## Commands

- `npm run dev` — hot-reloading renderer (Vite dev server + Electron).
- `npm run build` — typecheck then compile all three processes into `out/`.
- `npm run typecheck` — `typecheck:node` (main/preload) + `typecheck:web` (renderer).
- `npm run lint` / `npm run format` — ESLint (cached) / Prettier.
- `npm run start` — preview the last production build.
- `npm run build:win` / `build:mac` / `build:linux` — package via electron-builder.
- `npm test` / `npm run test:watch` — Vitest unit tests in `tests/`.
- `npm run test:agent-status` / `test:workflow-review` — end-to-end simulations against real git and
  the real hook script, bundled with esbuild and an Electron façade.

CI (`.github/workflows/ci.yml`, on `master`) runs lint, typecheck, all three test commands, and build.

### Tests

Vitest runs in Node. `vitest.config.ts` aliases `electron` and `node-pty` to stubs in
`tests/support/`, so main-process modules import without an Electron runtime. Tests cover **pure
functions only** — parsers and derivations are exported from their modules for that reason
(`parseNumstat`, `parseWorktreeList`, `parseStashList`, `parseConflictedNames`, `webUrl`, …), and
`tests/agentHook.test.ts` drives the real hook script as a child process against a scratch
`XDG_CONFIG_HOME`. Tests that import renderer code live in `tests/renderer/` and typecheck under
`tsconfig.web.json`; the rest typecheck under `tsconfig.node.json`.

## Architecture

Electron's three-process split, each with its own tsconfig and build target:

- **Main** (`src/main/`, Node.js) — window creation and all OS access.
- **Preload** (`src/preload/`) — the only bridge; a narrow typed API via `contextBridge`.
- **Renderer** (`src/renderer/src/`, React) — sandboxed UI, no direct Node access. The nested
  `src/renderer/src/` is intentional (Vite web-root convention).

New privileged capabilities follow the same pattern: `ipcMain` handler in main, wrapper in preload's
`api`, never direct Node access in the renderer.

### Git module layout (main)

Shared result types live in `gitTypes.ts` (what preload imports). The rest is layered so nothing
imports upward:

- `gitCore.ts` — `gitFor`, error helpers, `worktreeRoot`/`mainWorktreeRoot`/`worktreeMap`,
  `remoteName`, `defaultBranch`, `repoKey` (the `withRepoLock` key). A non-refreshing
  `defaultBranch` is cached per cwd (shared in-flight, 30 s backstop TTL), tagged with its `repoKey`,
  and dropped **for that repo only** by `forgetDefaultBranches(root)` whenever a `git:watch` sees
  `config`/`HEAD`/`packed-refs`/`refs/remotes` move (a linked worktree also watches the common
  `.git`'s `config`/`packed-refs`), that repo's `withRepoLock` settles, or a refreshing call fetches —
  it costs ~6 sequential git spawns and every `git:changed` asks for it twice. An entry whose key has
  not resolved yet is dropped by any forget.
- `watchRegistry.ts` — the refcounted `WatcherRegistry` and its two instances; `repoLock.ts` —
  `withRepoLock`, which notifies `contentWatchers` on unlock.
- `gitWatch.ts` — discovery plus `git:watch` / `git:watchRepos` / `git:discover` / `git:mainRoot`.
- `gitHistory.ts` — log layout, show, diff, review diff, blame.
- `commitMessage.ts` — the commit-message agents; `forge.ts` — PR URL shapes.
- `park.ts` — stash parking (see _Workspaces_).
- `git.ts` — status, branch, sync, commit, and per-file handlers; `registerGitHandlers` also
  registers the history and watch handlers.

Workflows split the same way: `workflowTypes.ts` (types), `worktrees.ts` (paths, range helpers,
`mergedInto`, removal), `overlaps.ts` (claims, verdicts, session comparisons), `workflowDescribe.ts`
(`describeWorkflows`), and `workflow.ts` (handlers only).

### Renderer layout

`App.tsx` keeps state and callbacks; the tab model and every pure derivation live in `appModel.ts`
(`Tab`, `Pane`, `Split`, `CommandItem`, repo entries, labels, statuses; the tab tree and its moves are `tabTree.ts`), and effects that
own their own state are hooks (`useRepoDiscovery`, `useTabGroups`, `useRunningCommands`,
`useAppNotices`). `WorkflowManager.tsx` likewise delegates to `workflowRows.ts` (pure row/activity
indexing), `useWorkflowOverview`, `useRepoOrder`, `WorkflowRepoCard`, `WorkflowSessionsSection`, and
`OverlapBadge`.

Every top-level surface is wrapped in `PaneBoundary`, an error boundary that renders a reload card in
place of the crashed pane (only while that pane is `active`, since hidden panes are `display:none`)
and logs through `console.error`, which `watchRenderer` forwards to `snow.log`. A crash in the git
panel or workspace manager therefore never unmounts a terminal.

`assets/main.css` is only `@import`s plus the root rules; component styles live in
`assets/styles/*.css`, imported in the original cascade order.

### Embedded browser

`browser.ts` hosts pages in `WebContentsView`s on the `persist:browser` partition.
`restrictPermissions()` installs request and check handlers on that session that grant only
`fullscreen`, `clipboard-sanitized-write` and storage access — Electron's default is to grant
everything, including camera, microphone and geolocation.

`openExternal` exists for sign-in hand-offs: an auth popup ends by redirecting to the desktop app's own
scheme (`slack:`, `figma:`, `zoommtg:`, …), so the set of wanted protocols is open-ended and cannot be an
allowlist. Instead `approveExternal` refuses `http(s):` (those navigate in place), the
`refusedExternalProtocols` set (OS and Office handlers that act on page-controlled arguments:
`ms-msdt:`, `search-ms:`, `ms-appinstaller:`, `ms-word:`, …), and any request not from a main frame.
Everything else asks with a **native** `dialog.showMessageBox` — a DOM dialog would render beneath the
`WebContentsView`. `windowFor` parents it: a pane's view is a child of the main window, so
`BrowserWindow.fromWebContents` alone returns nothing for it and the `views` registry resolves the
owner; a popup is its own `BrowserWindow`. A page holds **at most one prompt at a time**: a request for
the same protocol shares it, any other is refused, and a Cancel refuses every further request from that
origin in that page — otherwise a page cycling invented scheme names stacks unlimited native modals over
the main window. **Always open** (offered only for an `http(s)` origin) appends
`"<origin> <protocol>"` to `.snowconfig`'s `externalProtocols`, so the approval holds for that site
alone; a bare `"slack:"` there is the hand-edit escape hatch for every origin. The refusal set is
checked first, so a hand-added `file:` stays refused. Approvals are read through a `fileStamp`-validated
cache rather than a parse per request. The log says `allowed external`, not opened — Electron launches
the handler after the callback, out of sight. Denials are logged once per permission and origin
(bounded by `boundedCache`).

### Terminal data flow

An xterm.js instance in the renderer wired to a real node-pty process in main over IPC, keyed by a
numeric terminal `id` the renderer allocates (`src/renderer/src/terminalId.ts`).

```
xterm.js (Terminal.tsx) → window.api.terminal.* (preload) → ipcMain (pty.ts) → node-pty shell
        ▲                                                                            │
        └─────────── term.write(data) ← 'pty:data' ← webContents.send ←──────────────┘
```

Channels (`src/main/pty.ts`, mirrored in `src/preload/index.ts`): `pty:spawn`, `pty:write`,
`pty:resize`, `pty:kill` (renderer→main); `pty:data`, `pty:exit` (main→renderer). Sends are guarded
(`safeSend`); each PTY is killed on `webContents 'destroyed'` and app `will-quit`. `pty.ts` also
tracks each PTY's **live** cwd by parsing the OSC 7 reports the shell emits each prompt.

### Diff rendering

`DiffBody` renders one `DiffFile` per changed file, gated on an `IntersectionObserver`. On becoming
visible a file makes **one** IPC call, `git:blame`, returning `{ lines, source }` —
`git blame --line-porcelain` already emits every source line, so the file content comes free with the
blame. There is deliberately no second "read this file" channel. `source` is `null` past
`maxSourceChars`.

Syntax highlighting runs in a **web worker** (`src/renderer/src/tokenize.worker.ts`) via
react-diff-view's `useTokenizeWorker`; passing `oldSource` highlights both whole file versions so a
hunk inside a block comment colors correctly — far too much sync work for the thread hosting xterm.
The 22 refractor grammars live **only** in the worker (~340 kB kept off the startup path), which is
why `syntax.ts` imports nothing and is just the extension→language map. The worker checks
`refractor.registered()` and reports an unknown grammar as a tokenize failure rather than throwing.

#### Commit ranges

Shift+click on graph nodes selects a **contiguous** range: the first click is the anchor, each later
one moves the other end, Esc or **Clear** drops it. Esc goes through `useCaptureKeydown` and counts
only while the Git view shows and focus is inside that repo's section (not a dialog or input), and is
then consumed. Focus on the page body does not count: every section would clear at once, and the Esc
would also reach the window listeners of a Tour or context menu. Shift+click on the branch name
selects the branch's own commits instead, from `git:branchBase`: HEAD is resolved to a commit id
first and the merge-base taken against that id, through the same `withDefaultMergeBase`
`git:reviewDiff` uses (which falls back to the local default branch when either the remote
merge-base or the work using it fails, reporting the first such failure, and in a repo with no remote
tries the local `init.defaultBranch`/`main`/`master` instead). An unborn HEAD answers `null`, shown as
nothing to select. The branch name is read when `git:branchBase` answers, not at click time, and a
tip past the loaded log opens Review straight away rather than a selection nothing can draw. A
branch Shift+click made before the section's first status and log land is held (`pendingPick`) and
runs once both are loaded, so "past the loaded log" is never judged against no log at all. Every
Shift+click focuses the repo section (`tabIndex={-1}`), since the mousedown's `preventDefault` would
otherwise leave focus in the terminal, where Esc does not count. A branch selection **follows the branch**: it records the branch
name it was made on and is dropped once `status.current` differs, and when the log's HEAD
(`headOf`) moves off the selection's `head`, the selection is re-resolved, and dropped if nothing is
left. The follow check runs on the selection as well as on HEAD, so a commit landing while
`git:branchBase` is in flight is caught up once the stale result lands; `followedHead` keeps one HEAD
from being re-resolved twice. A re-resolve whose HEAD is not in the loaded log yet keeps the
selection rather than dropping it; the next log reload re-runs it. Every pick and re-resolve bumps a
sequence number, so a slow `git:branchBase` never overwrites a pick made while it ran. The render-time
drop of a stale selection does not need to: a quiet re-resolve gives up once no branch selection
stands, and a pick still in flight should land. Esc clears any selection, including one mid
re-resolve whose range is not drawn. `git:rangeDiff`'s patch is streamed and the child killed past
`maxPatchChars` or after `patchTimeoutMs`, since a root-based range diffs against the empty tree;
for the same reason `snapshotDiff` keeps at most `maxDiffFiles` files (patch cut to match, reported
`truncated`). `selectionRange`
(`gitRange.ts`) derives `{ base, head, included }` from the loaded log: `base` is the older pick's
**first** parent (`null` at a root), and `included` is everything reachable from `head` but not from
`base`, so a merge inside the range highlights its side commits — the diff contains them. Two picks
on parallel lines are refused (`linear: false`) rather than diffed; arbitrary non-contiguous picks
are deliberately not offered, since no single diff represents them. A branch whose merge-base is past
the loaded log reports its count as `N+`.

**Review** opens a commit tab carrying `range: { base }` and clears the selection, rendered by `RangeView` through
`git:rangeDiff(cwd, base, head)`: one `diff base head` (the empty tree for a `null` base) plus the
commit list (`log base..head`, capped at `maxRangeCommits`). Both ids are checked against `objectId`.
Commits are immutable, so the view never reloads on `git:changed`, and it is not `worktreeLines`.

#### Staging from the diff (working tree only)

File headers carry Stage/Unstage and Revert buttons, driven by an optional `staging` prop.
`CommitView` never passes it; only `WorkingDiffView` does, and it owns both the actions and the
confirm dialog. Actions run through the shared `useGitAction` (failures surface in `FailureDialog`),
whose `pending` is passed through as `staging.busy`. Nothing refreshes by hand — staging writes
`.git/index`, which the `git:watch` watcher already reports.

`git:stageFile` / `git:unstageFile` / `git:revertFile` each take the file's `path` **and `oldPath`**,
because a rename is one diff entry over two worktree paths. `fileTargets` resolves both against the
worktree root and refuses anything escaping it. They share one `fileHandler` registrar holding the
common shell (`withRepoLock`, targets resolution, `.catch(fail)`). Unstage is a bare `git reset -q --`
(the unborn-HEAD-safe form). Revert resolves all paths against HEAD in one `ls-tree`, then batches
`checkout HEAD --` for paths HEAD has and `rm --cached` + unlink for those it doesn't.

The same three actions hang off `GitPanel`'s changed-file list, owned directly by `RepoSection`.
Staged-ness there is `file.index` (anything but ` `, `?`, `!`) — not the `fileCategory` grouping,
which misreads a partially staged file.

Staged state on the diff comes from `git:diff` marking each file `staged` via
`git diff --cached --name-only` against the same `base` it already resolved — deliberately not
`git status`. A partially staged file reads as staged.

#### Open in editor

Every file header also carries **Open in VS Code** / **Open in Visual Studio** buttons (hidden for a
deleted file), opening the worktree copy at the focused line or the first hunk's first changed line
(`firstChangedLine`, past the leading context). A line is passed
only when the diff's new side **is** the working tree (`worktreeLines`: the working, review and
code-link diffs, and a turn with no `end`) — a commit's line numbers would land on unrelated code
today. `src/main/editors.ts` owns `editor:available` and `editor:open(editor, cwd, path, line?)`,
resolving the path against the worktree root through the same `strictlyInside` (`gitCore.ts`) that
`fileTargets` uses — a `path.relative` test, since `root + sep` breaks on a repo at a drive root.
VS Code goes through a `vscode://file/…:line:1` URL (available when the protocol is registered), so
no `code` shim and no shell quoting. Visual Studio is win32-only: `vswhere -latest -format json`
gives `devenv.exe` and the major version naming its `VisualStudio.DTE.<major>.0` ProgID. With a
line, a running instance is driven through DTE from `powershell.exe` (`GetActiveObject`, then
`OpenFile` + `GotoLine`), since `devenv /edit` hands the file to a running instance and drops
`/command`; when no instance answers, `devenv /edit <file> /command "Edit.GoTo <line>"` starts one.
Only a found Visual Studio is cached in main; a failed or empty `vswhere` asks again next time, and
a failure reports `visualStudio: false` rather than rejecting, so VS Code's button never depends on
it. `useEditors` is one `useSyncExternalStore` over a module store that re-asks on window `focus`, so
an editor installed while snow runs appears without a reload. Failures surface in `FailureDialog`, portalled to
`body` because the sticky file header is its own stacking context. The buttons are the shared
`OpenInEditor`, also rendered beside `CodeLinkView`'s file name in its whole-file view.

Collapsed files are held per `cwd` + `base`, so a different commit or turn opens fully expanded. A
collapsed file counts as not visible: no blame, no tokenizing, and its focus scroll waits for the
expand.

Dialogs share `GitDialog` (backdrop, Escape, focus of the first action button); `DiscardDialog`,
`FailureDialog`, and `BlockedCommitDialog` are thin wrappers supplying title, `detail`, and buttons.
`dismissOnEnter` is the one behavioral knob and only `FailureDialog` sets it — the other two are
unrecoverable actions.

Layout: file headers are `position: sticky` and `DiffScroll`'s tools row is pinned to the same corner,
so `.commit-file-actions` takes `margin-right: auto` and `.commit-file-title-actions` reserves
`--diff-tools-inset` of right padding. This is unconditional on purpose — a
`scroll-state(stuck: top)` container query reads as _not_ stuck at exactly the offset
`scrollIntoView({ block: 'start' })` lands on. `--diff-tools-inset` is measured by a `ResizeObserver`
because the tools row's width changes with the find bar and `↑ Top`.

#### Find (Ctrl+F)

`useFind` (`src/renderer/src/useFind.ts`) gives every `DiffScroll` pane a find bar. It never touches
the DOM: matches are `Range`s handed to the CSS Custom Highlight API, styled by
`::highlight(snow-find)` / `::highlight(snow-find-current)` in `assets/styles/diff.css`. The scan
concatenates the pane's text nodes into one string with a `\n` between block ancestors, so a match
may span syntax-highlight `<span>`s but never two diff lines. Text directly inside `td.diff-gutter`
is skipped. Because the highlight registry is global, the module tracks which pane owns the two
names. Results recompute on a debounced `MutationObserver` that ignores mutations inside
`.commit-tools`.

### Pull requests

`git:openPullRequest` normalizes the remote URL (`webUrl` handles scp-like and Azure SSH forms) and
picks a URL shape from the `forges` table. Hosts match on **dot-delimited labels**, not substrings.
An unrecognized host is a **failure**, not a fallback to the repo homepage. The escape hatch is
per-repo git config: `git config snow.pullRequestUrl "https://host/...?from={branch}&to={base}"`
(`{branch}`, `{base}`, `{repo}` substituted), checked before the table.

#### Pull request status

The workspace manager draws each registered branch's pull request beside its overlap badge.
`pr:status(repo, branches)` (`src/main/pullRequests.ts`) resolves the remote exactly as
`git:openPullRequest` does and dispatches on its `webUrl`: `azureRepoOf` (`azureDevOps.ts`) for
`dev.azure.com` / `*.visualstudio.com`, `githubRepoOf` (`github.ts`) for any host with a `github` label,
anything else `supported: false` and nothing is drawn. Both normalize to one `PullRequestSummary`
(`pullRequestTypes.ts`), so the renderer never knows the forge beyond `forge` choosing `#` or `!`.

**GitHub** is one `gh api graphql --hostname <host>` per repo per 25 branches, one aliased
`pullRequests(headRefName:)` per branch, so auth and Enterprise hosts are `gh`'s problem. `gh` exits
non-zero on a partial GraphQL error while still printing data, so JSON stdout is used anyway — but a
body with no `repository` is a failure (its `errors`/`message` becomes the error), never "no pull
request". A pull request from another repository (`isCrossRepository`, Azure's `forkSource`) is never
picked: `headRefName` matches any fork's branch of the same name.

**Azure DevOps** is REST through Electron's `net.fetch` (Chromium's stack, so a corporate proxy and
its certificates apply): the branch's pull requests, then for an open one its threads and policy
evaluations (checks), each allowed to fail alone. Threads are read every time, since resolving or
adding one moves nothing else on the pull request. Checks are reused per branch for five minutes
while `detailKey` (pull request id, head commit, merge commit, merge status, draft flag, reviewer
votes; the merge commit moves when the target branch does, which can expire a build) is
unchanged, but only once there is at least one check and every check has passed (an empty list is
often a build not queued yet): a pending or failed one (a comment requirement, a
status posted later, a re-queued build) can change with no key moving. A branch with no active pull
request remembers its `status=all` answer (none, or a closed one) for two minutes, so a quiet branch
mostly costs one call per poll while a pull request opened and completed while nothing polled shows
within minutes. The token is the first of `AZURE_DEVOPS_EXT_PAT`,
**the credential git already holds for that remote** (`git credential fill` with `url=<remote>`, every
prompt disabled — `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, empty `GIT_ASKPASS`,
`credential.interactive=false` — and taken only when the helper answers for the API's own https host),
then `az account get-access-token`. A JWT goes as `Bearer`, anything else as a PAT in `Basic`. A sign-in
failure arrives as 203, a redirect, or an HTML page as often as a 401, so all of them are an auth
failure, which drops the cached token. A cached token (GCM and `az` hand out hour-long JWTs) that fails
is retried once with a fresh one before a sign-in failure is reported. Per-branch maps are
`Object.create(null)` and the renderer looks them up with `Object.hasOwn`, since branch names are
arbitrary keys. The token never leaves main and is never logged.

Results cache per repo + branch list for `statusTtlMs` (the promise, so concurrent asks share one
lookup); a result carrying an `error` is evicted once it settles, so a fresh sign-in shows on the next
focus. One Azure branch failing does not stop the others — only an auth failure ends the sweep. On
Windows `az` runs through a shell, so its timeout kills the whole tree with `taskkill /T`. `usePullRequests` asks only while the manager is `active`, keyed on the repos' existing branch
names so an overview reload does not re-ask, and re-asks every minute and on window focus. A repo-level
`error` renders as a muted note whose `detail` says how to sign in; it never opens a dialog. Badge
units come from `pullRequestUnits` (`pullRequestText.ts`): a closed or merged pull request collapses to
its number. Clicking opens the pull request in a browser tab.

#### Review queue

The **Reviews** page (`ActiveId` `'reviews'`, opened from the tab bar or `openReviews`, `Mod+Shift+E` —
not `Mod+Shift+R`, which Electron's default menu still binds to Force Reload, and a menu accelerator
fires even while focus is in an embedded page snow's capture listener never sees)
lists the pull requests waiting on your review across every forge snow knows about, beside one embedded
browser that clicking a row navigates (`browser:navigate`), so stepping through the queue (click, or
`j`/`k`/arrows while the list has focus) never opens tabs. Like the workspace manager it is a singleton
mounted for the app's life that polls only while showing. Its browser uses the fixed id `0`, which no
tab id ever takes. The list's width is `.snowconfig` `layout.reviewWidth`. As on the home page, the side panel and its
restore button are hidden while Reviews shows.

`reviews:list` (`reviewQueue.ts`) finds its sources itself: the registry's repos plus every preset
`cwd`, each through `discoveryState` (so a parent folder contributes its child repos), then each
repo's remote through `reviewSourcesOf` (`reviewItems.ts`): one GitHub source per host, one Azure
source per organization, preferring an https remote as the credential URL. An organization is
`azureOrganization` (`org.visualstudio.com` and `dev.azure.com/org` are one), which also keys every
Azure item, so an org cloned both ways neither sweeps twice nor lists each pull request twice. Sources
cache for five minutes and each source's result for `queueTtlMs` (`errorTtlMs` when it carries an
error, so one unreachable host costs a retry every few seconds rather than disabling the cache for
every source), counted from when the sweep settles — an in-flight sweep is always shared, however
long it runs. `reviews:list` takes a `ReviewReload`: `recheck` bypasses both caches, and `refresh`
(the Refresh button alone) also drops the cached Azure tokens, the per-organization caches, the
settled check badges and every source's last good read; one
asked mid-poll runs once the poll lands, the stronger of two queued asks winning. A source that fails after a successful read keeps listing that
read's pull requests (`withLastGood`) beside its error, saying how old that read is, so one bad sweep never empties the list. The row menu hides the browser view while open, since
the native view draws over any DOM menu that strays past the list.

Every review search skips pull requests created before `activeReviewCutoff()`,
from `.snowconfig`'s `reviewsSince` (default `6mo`): GitHub through `created:>=<date>` in each query,
Azure through `searchCriteria.minTime` with `queryTimeRangeType=created`, and its pages are filtered
by `creationDate` again (`createdSince`) in case a server ignores the criterion. A relative age is
re-read each sweep, so the window slides. The Mine searches take no cutoff: your own open pull
request is listed however old, which the action bar's hand-off relies on.

**GitHub** is one `gh api graphql` per host with two searches: `user-review-requested:@me` (direct)
and `review-requested:@me` (which adds team requests). A hit only in the second is a team request,
labelled with the requested teams. A request disappears once answered, so every GitHub item waits.
Both searches sort by `updated-desc` and take `githubSearchSize`; a search whose `issueCount` exceeds
what came back adds a note rather than silently dropping the rest.
**Azure DevOps** goes through `withAzureToken` (`pullRequests.ts`, the same token chain and
retry-once-on-a-cached-token as `pr:status`): `connectionData` for your id, then the **required
reviewer groups** you belong to — the only groups the queue cares about, those a branch policy adds to
a pull request on its own. Teams or groups requested by hand are deliberately not looked up. Your own
reviewer-pulls call runs **before** the group lookup: once it has answered, the token is proven. A
401 or 403 later in the lookup or a group search is still checked once against `connectionData`
(`expiredToken`), since an hour-long JWT can expire mid-sweep: if that call is refused too, the error
is rethrown into `withAzureToken`'s retry; otherwise it is a missing scope. A refusal there, by 403 as
much as 401, is converted to the sign-in failure (`refusedToken`) that `withAzureToken` retries, and
the same check guards `azureMe` and your own reviewer search, since only a sign-in failure drops the
cached token. `lookupRequiredGroups` reads the Required reviewers policies
(`policy/configurations?policyType=fd2167ab-…`, enabled and not deleted) of each project you have
cloned — `reviewSourcesOf` collects every remote's project per organization into the source's
`projects`, decoded and deduped case-insensitively, rather than listing the org's projects, so a
required group in a project with no clone here is missed by design — for their
`requiredReviewerIds`, and, only when there are any, asks the identities API on the `vssps` host for
your transitive memberships (`queryMembership=expandedUp`) and for those ids (50 per call), keeping
the groups whose descriptor you are a member of (`azureRequiredGroups`). Policies are read page by
page through `x-ms-continuationtoken`, up to `maxPolicyPages`. A project whose policies refuse is
skipped, since you cannot review there anyway; one that fails otherwise (a deleted project whose clone
remains, a 5xx, a timeout) or runs past the page cap is skipped too, but named in a
`Some required reviewer groups may be missing` note. Only every project failing fails the whole
lookup — a refusal when all refused, otherwise an ordinary failure — never an empty set. `Valid Users`
groups, which everyone is in, are dropped. Policies rarely change, so each project's reviewer ids are
held for `requiredTtlMs` (four hours) in `projectPolicies` — a project past the page cap included,
since re-reading it cannot find more — and the resolved set, with its note, per organization. That set
is held for `requiredTtlMs` too, but only for `requiredRetryMs` (five minutes) when any project failed
or the whole lookup did, and a retry re-reads only the projects not held, so one deleted project costs
one call every few minutes rather than every project's policies every sweep. A changed cloned project
list re-resolves at once, reading only the new projects; Refresh drops both caches. A failed re-read
keeps the last good set: a project whose policy re-read fails falls back to its expired reviewer ids
(still named in the note), and a whole lookup that fails keeps the last resolved set — naming any
newly cloned projects it could not read, so their missing groups are not silent. A refusal
(`azureDenied`: a 403 or a 401 or sign-in answer to the proven token — a PAT without the Code or
Identity read scope) is held until Refresh, the project list changes, or the token does, so a missing
scope is not re-asked every sweep while a cached JWT that expired mid-sweep is retried as soon as a
fresh one arrives. A refusal, or a failed read with no last good
set, adds a `Required reviewer groups unavailable` note rather than silently dropping those requests. Then one org-level `git/pullrequests?searchCriteria.reviewerId=` search for
yours and per required group (at most `maxGroupSearches`, with a note when groups are cut), paged by
`$skip` up to `maxReviewerPages` (a note says when that cap cuts the list, since a policy-added group
sits on every pull request in its scope), deduped; a failed group call adds a note. The per-org
caches (`azureUsers`, `azureRequired`, `projectPolicies`) key on `azureOrganization`, and sources are
found from repo roots in sorted order, so an org cloned under both hosts keeps one origin and one
cache entry. Every Azure call of a sweep goes through
one `maxAzureInFlight` limiter. Notes ride in `SourceResult.notes`, separate from `error`, so they
never shorten the cache to `errorTtlMs`. A group request renders under the teams section. A request is listed only while it
waits, as GitHub drops an answered request: a direct one until you answer (a non-zero vote, or
`hasDeclined`), a team or group one until the group answers or you do. An answered pull request is
dropped in main, so it costs no iterations call. Your vote on a group's behalf (`votedFor`) is not a
direct request. Pull requests you created are skipped. Each source fails alone and renders as a muted
note under the list.

The list's **Mine** tab (beside **Requests**) shows your own open pull requests, carried as
`ReviewQueueResult.mine` from the same sweep: a third GitHub search (`author:@me`, its
`reviewDecision` the item's `verdict`) and one Azure `searchCriteria.creatorId=` search run beside the
group lookup, its `verdict` derived by `azureVerdict` (any negative vote is `changes`; an approval
with every required reviewer at 5 or more is `approved`; otherwise `waiting`). A failed creator search
is a note, never a source error. Mine rows carry no seen marks and opening one writes no seen state.

The action bar's pull request button **hands off to Mine** rather than opening a browser tab whenever
`pullRequestFor` reports a `forge` (a GitHub or Azure remote; anything else still opens a tab).
`usePullRequestHandoff` draws a pending row and asks `pr:status` for the branch with `force` (skipping
its 45 s cache): an open pull request loads in the Reviews browser, otherwise the create page does.
Creation is detected from the browser's own navigation, not by polling: `createdPullRequest` matches a
`/pull/<n>` or `/pullrequest/<n>` page whose repository **name** is the create URL's (a fork's pull
request lands upstream, and an Azure remote without a project segment redirects to one with it), and
only once the browser has shown a page that is not a pull request — the previous page's own loading
events would otherwise read as the new pull request. `sameRef` therefore compares name and number;
`findPullRequest` prefers an exact repository match. A template `snow.pullRequestUrl` sets no
`forge`, so it opens a tab as before. The pending row then waits for the sweep, forcing a `recheck` (never
a `refresh`, which would fetch every Azure token again on each retry) at
3, 10, 30 and 60 s (GitHub's `author:@me` search lags creation) while Reviews is showing, restarting
on return, and gives way to the real row, selected, once a match appears in `mine`. After 90 s it
settles as `not in your list` (someone else's pull request, or a repo no source covers) but still
opens the page. Clicking any row or the row's × drops it.

Seen state lives in `~/.config/snow/reviews.json` (`{ seen: { [key]: { headSha, at } } }`, capped to
the newest 500), the usual config lifecycle: `reviews:markSeen` writes, the watcher broadcasts
`reviews:seenChanged`. A row is new until opened, then dimmed as viewed (except while selected), and **updated** once its
head commit moves past the one you opened. Seen state only marks rows, it never orders them: rows sort by `activityAt` alone, so
opening one does not move it under the pointer. `activityAt` is an ISO string normalized on both
forges so they compare as one list: GitHub's `updatedAt`, and for Azure (whose pull request list has
no update time) the later of `creationDate` and the newest iteration's `createdDate` — the last push.
That needs one iterations call per pull request, cached on key + head commit (`lastPushes`), so it is
paid only when the head moves; a failed call falls back to `creationDate` and is not cached. An
Azure row's check badge comes from one policy evaluations call per pull request beside it
(`azureChecks`: the same `evaluationsUrl` and `policyChecks` as `pr:status`, filtered by `ciPolicy`
and folded by `checksRollup`), rolled up from **Build and Status policies only** — GitHub's `statusCheckRollup`
is CI alone, and a reviewer or comment policy would read pending on every row waiting for you. A
passed answer is reused per key + head commit for five minutes, as `pr:status` does, and so is an
answer with no CI policy at all once the last push is ten minutes old (before that it may be a build
not queued yet); anything else is re-asked each sweep, and a failed call shows no badge and is not
cached. `reviewModel.ts` holds the pure sectioning (you,
teams) and keyboard stepping.

With `SNOW_REVIEW_MOCK` set in an unpackaged build, every sweep also appends `mockReviews()`
(`reviewMock.ts`): raw Azure DevOps and GitHub fixtures run through the real parsers, one per
queue state (direct, voted, required team, answered by the group without you, voted on a group's behalf, your own, a
security group as required reviewer, an everyone group, a team asked by hand with no policy, a
required group you are not in), rows opening
`data:` fixture pages instead of real hosts, a draft whose head commit rotates every two minutes, and
one source error. It adds to the real sources rather than replacing them.

## User config

All config lives in `~/.config/snow/` (`$XDG_CONFIG_HOME/snow/` when set); `configDir()` in
`src/main/config.ts` is the single resolver. Each config module shares the same lifecycle: default
written with `flag: 'wx'` on first launch, `fs.watch` on the directory filtered by basename,
broadcasting a `*:changed` event — but only when the file's `mtime:size` stamp or its content hash
actually moved (`stampGate`), since Windows reports a last-access update as a change and merely reading
a config file would otherwise re-broadcast it and refresh every git surface. The hash is what catches a
same-size edit inside one mtime tick (FAT's 2 s, HFS+'s 1 s, SMB). Only the watcher broadcasts — write handlers mutate and let the
debounced event notify every window. `config.ts` provides `writeDefaultConfig`, `watchConfigFile`,
`broadcast`, `samePath`, `collapseHome`, `expandHome`.

### `theme.json`

Themes live in `~/.config/snow/themes/` as named files; the active one is the `.snowconfig` `theme`
field (base filename, default `"theme"`). `themePath()` resolves it and `themeFile()` sanitizes the
name to `[A-Za-z0-9_-]`. `theme:get` reads the active file, `theme:list` enumerates names for
`ThemeSelect`. The watcher covers the whole `themes/` directory. A **switch** writes `.snowconfig`, so
the renderer's `themeStore.ts` subscribes to both `theme:changed` and `snowconfig:changed`.

Three sections: `ui` (app chrome), `git` (git-view chrome and diff backgrounds), `syntax` (token
colors). `mergeColors` falls back per key off the keys of `defaultTheme`, so a bad edit degrades
rather than breaks. Because defaults are written `wx`, an existing file never grows a newly added
block on disk.

`themeStore.ts` is the single renderer subscription (`useSyncExternalStore`), pushing colors onto
`document.documentElement`: `git` through the explicit `cssVars` map (`--git-*`), `ui` as `--ui-*` and
`syntax` as `--syntax-*` plus the kebab-cased key.

**A `var(--ui-*)` fallback is a hardcoded dark color, so a name no section defines never themes at
all** — a silent failure only a light theme reveals. `--ui-warning` is therefore **derived** by
`applyCssVars`: `warningFor` keeps the amber's hue and walks OKLab lightness away from `ui.background`
until WCAG contrast hits 4.5, gaining chroma as it goes. OKLab conversions live in `color.ts`, shared
with `repoColor.ts`.

`ui.terminalBackground` is its own key so terminal panes theme independently; `Terminal.tsx` reads
`themeStore` and writes `term.options.theme`. `lanes` is the per-column git-graph palette: edge
strokes take `lanes[parentCol]` and each node gets a gradient from the adjacent pair
(`--grad-top`/`--grad-bottom`, set inline). With `.snowconfig`'s `gradients` off, both are equal and
`git-graph-flat` kills the animation. Node color derives entirely from `lanes`. `git.groups` is the
one optional key: never in `defaultTheme` (so `validateTheme` never reports it missing, and no file is
written with it), dropped by `mergeGit` when empty or invalid, and refused by `validateTheme` only when
present and not a non-empty hex list. It colors workspace tab groups (see _Workspace tab groups_).

### `.snowignore`

Paths the action bar must never touch, in `.gitignore` syntax, applied to every repo.
`src/main/snowignore.ts` matches with the `ignore` package; `filterPaths()` expects
repo-root-relative forward-slash paths (what `git status --porcelain` emits).

The compiled matcher is cached and validated against the file's own `mtimeMs:size` stamp **on every
call** — not left to the watcher, which can die silently (`fs.watch` throws on some filesystems, and
its `'error'` handler closes without re-attaching), pinning stale patterns for the process lifetime.
The stamp is taken **before** the read.

`git.ts` consults it in two places: `git:commit` stages an explicit filtered list instead of
`git add -A`, and `git:status` reports `stageable` alongside the unfiltered `changed`.

That add happens **only when nothing is staged yet** — once anything is in the index, `git:commit`
commits the index as it stands, so a deliberate partial stage is never widened.
**The filter therefore runs over the index too.** `resolveCommitTargets` filters whichever set it is
about to commit and returns matches found staged as `blocked`; `git:commit` refuses on a non-empty
`blocked`, and `ActionBar` renders the paths in `BlockedCommitDialog`. Main returns only paths and a
one-line `error` — the **renderer owns the prose**.

The dialog's two ways out are re-invocations of `git:commit` with a different
`ignored: CommitIgnored`: `'block'` (default), `'unstage'` (reset those paths, re-resolve from a fresh
status), or `'include'` (skip the gate). One three-state parameter, since the states are exclusive.

A **rename is blocked when either side matches**, and both sides go into the reset. Only `git:commit`
looks at both sides; `git:status`'s per-file `ignored` flag stays keyed on `path`, because an unstaged
rename is two separate entries.

`git:generateCommitMessage` shares the gate — its staged diff is scoped to `resolved.targets`
whenever `blocked` is non-empty (piping an ignored file to the CLI is the exact disclosure
`.snowignore` prevents), and bails as "Nothing to commit" when nothing is left.

### `.snowconfig`

Session presets and app settings, as JSON:
`{ presets: { name, cwd, default?, commands?, startupCommand?, splits?, paneRatios?, hidden? }[],
name?, startupCommand?, commitAgent?, gradients?, theme?, tourSeen?, hooksPrompted?,
workflowStashProtection?, keybinds?, layout?, externalProtocols?, worktreeSetup?, reviewsSince? }`.

Entries missing a string `name`/`cwd` are dropped; a leading `~` in `cwd` expands **only on read**.

- `name` — the home tab's greeting. `seedName()` fills it **once** when absent (`gh api user`, then
  `git config user.name`); a user-set name is never overwritten.
- `startupCommand` — what each session's main terminal runs (default `claude`). A preset may carry its
  own, overriding the top level. The chosen command is **captured on the tab at open time**, not
  re-derived from `cwd`, since two presets can share a directory.
- `commitAgent` — `"claude"` (default) or `"codex"`. Hand-edited, validated as an enum, read per
  invocation via `activeCommitAgent()`.
- `gradients` — boolean (default true), passed to `GitPanel`.
- `theme` — active theme base filename, read back by `theme.ts` via `activeThemeName()`.
- `layout` — `{ gitWidth?, gitCollapsed?, bottomHeight?, bottomCollapsed?, reviewWidth? }`, persisted pane sizes.
- `externalProtocols` — schemes the embedded browser may open without asking (see _Embedded browser_),
  each either origin-scoped (`"https://app.slack.com slack:"`, what **Always open** writes through
  `approveExternalProtocol`) or bare (`"slack:"`, any origin, hand-edited). `externalProtocolEntry`
  normalizes both; anything else is dropped on read.
- `worktreeSetup` — `{ repo, copy?, run? }[]`, hand-edited, matched to a repo's main worktree root
  through `samePath`. See _Worktree setup_.
- `reviewsSince` — hand-edited cutoff for the Reviews page: a relative age (`90d`, `2w`, `6mo`, `1y`)
  or a fixed `YYYY-MM-DD` date, parsed by `reviewCutoff`. A month or year age clamps to the end of a
  shorter month. Unparseable values, and a cutoff not in the past (`0d`, a future date), are dropped
  on read, so the default `6mo` applies. See _Review queue_.
- `tourSeen` / `hooksPrompted` — one-time flags. They live here **deliberately instead of renderer
  `localStorage`**: a sync `localStorage.getItem` on the startup path was observed blocking the
  renderer for ~5 s while Chromium's DOM-Storage backend opened. No renderer code touches
  `localStorage`. `hooksPrompted` records that snow **asked**, so `snow hooks remove` does not bring
  the offer back.

`theme.ts`'s `activeThemeName()`, `git.ts`'s `activeCommitAgent()` and `browser.ts`'s
`approvedExternalProtocols()` are the cross-config dependencies on `snowconfig.ts`; they stay acyclic
because `snowconfig.ts` imports nothing back.

Pane sizing never mirrors config into state with an effect: the shared `useCollapsiblePane`
(`src/renderer/src/useCollapsiblePane.ts`) derives `size`/`collapsed` as `override ?? saved ?? default`.
Writes are debounced to drag **end** via `ResizeHandle`'s `onEnd`. `Session` and `Terminal` are
`React.memo`'d and `App` hands `Session` only `useCallback` callbacks.

**`commands`** — per-preset shell-command buttons right of the tab bar's `+`. Visible buttons are a
**union of two sources**, resolved once as `commandPresets` in `App`: the **session** presets (every
distinct preset across `activeEntries`) first, then the **adopted** preset (matching `activeRepo`)
last. `commandItems` flat-maps that through each preset's `commands`; `managePresetIndex` is
`commandPresets[0]`. Both sources resolve through `presetIndexFor`, which matches the `presetName`
captured at open time and only falls back to a `cwd` match for entries that never came from a preset.

The union exists because neither source subsumes the other: `activeRepo` alone drops a preset whose
cwd is not inside a discovered repo (a pane in a non-git parent folder), while the adopted source is
what surfaces a child repo's own commands as you cycle `⇄`. Deduped by `uniqueBy`.

`TabBar` renders a `.tab-command-divider` wherever `presetIndex` changes between adjacent items. Each
item carries its own `presetIndex` and its `index` **within that preset**, because
`snowconfig:removeCommand` is positional. Both index spaces stay inside `App`. The `+` is gated by
**`onAddCommand` being `undefined`**, so the button and the form can't disagree.

Each button is a **toggle**: it spawns a hidden background PTY (no xterm) in **its own item's** cwd and
kills it on the second click. The command is spawned as `<command>; exit` so the shell dies with it —
both PowerShell (`-NoExit`) and interactive POSIX shells otherwise outlive their command, leaving the
button stuck green. `App` holds `running` keyed by `runKey` (`` `${presetName}\n${command}` ``) →
terminal id, passed straight to `TabBar`. `toggleCommand` keeps `running` in its deps rather than
using a `setRunning` updater — updaters double-invoke in StrictMode and would spawn two PTYs.

**`splits`** — a per-preset `string[]` of **other presets' names**. Each seeds one extra top pane in
the referenced preset's own `cwd` running the referenced preset's **own** `startupCommand`, set
explicitly on the pane so it never falls through to the opening preset's. Names are resolved against
the live `presets` list; stale ones are silently skipped.

**`hidden`** — a preset that exists only to be split into another. Dropped from the home page and the
split menu; survives only in the home page's right-click "Add split" list, which is therefore also the
only place it can be deleted. `HomePage` renders `{ preset, index }` entries so every `snowconfig:*`
write carries the **config** index; the positional digit keybinds instead index `App`'s
`visiblePresets` so digits match what's on screen.

**Home page groups.** Visible presets render as square cards grouped by `groupPresets`
(`presetGroups.ts`): multi-repo folders first, then one group per `mainWorktreeRoot` (in first-seen
config order, colored by `repoColor` so it matches the tab groups), then plain folders. `visiblePresets`
is `groupedPresets` of that same list, which is what keeps digits matching the screen. Each card's
shape comes from `project:describe` (`src/main/projects.ts`): `discoveryState` for the repo or child
repos, plus a marker-file guess at the project kind (`markerKind`; `package.json` dependencies pick the
JS framework) at the cwd, then the repo root, then one level of subfolders. A multi-repo card draws
its children's kinds as an icon grid, one glyph per distinct kind. `useProjectShapes` loads on mount
and re-asks when the home page shows or `git:reposChanged` fires.

**`paneRatios`** — one fraction per top pane summing to 1, written on drag end from measured widths,
read back as the `flexGrow` fallback scaled by pane count. Per preset, resolved through the captured
`presetName`. Both ends gate on length (`Session` ignores a saved array whose length ≠ `panes.length`;
`handlePaneRatios` refuses to write one whose length ≠ `1 + splits.length`). `addSplit`/`removeSplit`
drop it. `setPaneRatios` returns `false` when unchanged, so a click without a drag never writes.

Every write handler goes through `mutateConfig`, which owns read → error-bail → write and hands the
callback the whole parsed config, so passthrough fields are structural and no write path can drop one.
The callback returns `false` to abort. Handlers: `snowconfig:get`, `addPreset`, `setDefault(index)`
(`-1` clears), `removePreset`, `addCommand`, `removeCommand`, `addSplit`, `removeSplit`,
`setPaneRatios`, `setTheme`, `setTourSeen`, `setLayout(patch)`. `presetForDir` is the one non-IPC write
path (used by the CLI). `useSnowconfig` is the single renderer subscription.

Whether the first-run `Tour` shows is **derived** in `App`, not stored:
`!tourSeen && !tourDismissed && activeTab.kind === 'shell' && repos.length > 0` — gating on the
discovered `repos` list rather than a `git:isRepo` probe is what makes it appear for a pane in a
**parent folder** of some repos.

#### Keybinds

`keybinds` is an optional `{ action: combo }` map, **hand-edited only**. The action set and defaults
live in the renderer (`src/renderer/src/keybinds.ts`) since main never dispatches them. Combos are
`+`-joined modifiers plus one key, including `Mod` (Cmd on macOS, Ctrl elsewhere).

All binds run on a **single module-level capture-phase** `keydown` listener on `window`:
`useCaptureKeydown` adds each hook's handler ref to a module registry; `dispatch` walks it, stopping at
the first handler returning `true`. Capturing lets a matched handler `stopPropagation` before the event
reaches an xterm textarea. Only actions with a **defined** handler match, so an unavailable action
falls through to the terminal untouched.

Named actions: `newTab`, `closeTab`, `nextTab`/`prevTab` (defaults `Mod+Shift+}`/`{` — the _shifted_
characters, since `e.key` reports `}`), `newSplit`, `diffSplit`, `runCommand` (toggles
`commandItems[0]`), `switchRepo`, `openWorkflows`, `openReviews`, `focusCommit` (resolved by `.actionbar-input`),
`pushRemote` (registered inside **`ActionBar`**, since `ahead`/`sync` live there; handler undefined
unless `ahead > 0` or `!tracking`), `searchFiles` (`Mod+;`, Visual Studio's binding: switches the panel to Files and focuses its
search box).

`focusLeft`/`focusDown`/`focusUp`/`focusRight` (`Mod+Shift+H/J/K/L`) are owned by **`Session`**, where
the geometry lives: `H`/`L` step through top panes, `J` drops to the bottom shell, `K` returns to the
last top pane (`lastTopRef`). It resolves panes from `document.activeElement` and focuses the xterm
`.xterm-helper-textarea`, so no imperative handle is threaded through `Terminal`. Registered only while
`active`.

`splitPreset` and `openPreset` are **positional families**: the config value is a modifier prefix, and
`usePresetDigitKeybind` matches `<modifier>+<1-9>`. The digit is read from `e.code`
(`Digit1`/`Numpad1`), not `e.key`, because `Shift+1` reports punctuation on most layouts.
`modifiersMatch` is exact, so the two families never collide.

### `snow.log`

`src/main/log.ts`; `initLogging()` runs at the top of `index.ts` (before `app.whenReady()`). It opens
an append stream to `snow.log` (recreated past 100k lines), tees main-process `console.*`, and
monkey-patches `ipcMain.handle`/`ipcMain.on` so **every** IPC call is logged with args, result or
error, and duration — which is why `git.ts` has no logging code. Lines are
`ISO-timestamp LEVEL [scope] message`; values are JSON-serialized then truncated at 400 chars.

Exclusions: `pty:write`/`pty:resize` are in `quietChannels` (logging keystrokes would make this a
keylogger); `pty:data` flows main→renderer and is never seen. PTY _lifecycle_ is logged explicitly in
`pty.ts`. `snowconfig:*` are in `redactedChannels` — call and duration logged, payload not.

Renderer output reaches the file through `watchRenderer(webContents)` in `createWindow`
(`console-message`, `render-process-gone`, `did-fail-load`, `preload-error`), so the renderer needs no
logging API and gets no new privilege.

## Agents (Claude and Codex)

The commit message runs whichever CLI `commitAgent` names. Agent status is hook-fed.

### AI commit messages

`git:generateCommitMessage` builds the diff, then hands it to `generateCommitMessage(agent, diff)` in
`commitMessage.ts`, which adds the prompt, truncates, runs the CLI, and cleans the result. Per-agent
differences live in one `commitAgentSpecs` table (`command`, `timeoutMs`, `args`, `read`); error
strings interpolate `spec.command`.

- **claude** — `claude -p --disallowedTools …`, message read from **stdout**.
- **codex** — `codex exec … -`, message read from the file passed to `--output-last-message`; stdout
  carries a banner and turn log around the message. A missing file reads as empty.

Three codex flags are load-bearing: `--skip-git-repo-check` (the child runs in `os.tmpdir()`),
`--sandbox read-only`, and `-c model_reasoning_effort=low` (mechanical task; default effort costs
seconds and cents per click). Codex gets `timeoutMs * 2`.

On Windows both CLIs are `.cmd` shims, so the child spawns with `shell: true` — and Node does not quote
arguments in shell mode, so `shellQuote` quotes any argument containing whitespace or a cmd
metacharacter (`os.tmpdir()` sits under a profile path that may contain a space) and refuses one
containing `"`, which cmd.exe has no escape for. The codex message file is named by `randomUUID()`, so
two generations in different repos (separate locks, so concurrent) never share it.

### Agent status

Status is fed by hook events, not inferred from PTY bytes — a byte heuristic cannot tell "finished"
from "blocked on a permission prompt", cannot see thinking, and pins `busy` on an animated spinner.

The channel is a **directory of files, not IPC**: the hook is a short-lived child of the user's agent
process and cannot talk to a running snow. It writes `~/.config/snow/agents/<session_id>.json`
(`{ sessionId, terminalBinding?, terminalOwner?, cwd, state, detail, promptId?, turnEnded?, links?, linkedPrompt?, linksFrom?, turn?,
agent, updated }`; legacy `terminal` accepted), and `src/main/agents.ts` reads and watches that directory.
Snow only reads; only the hook writes.

This is an **observation contract, not an agent-control API**. Other dispatchers may write the same
records with their own `agent` name. Snow groups records for the human operator; it never creates
tasks or chooses a next agent. The record carries only what a hook can assert — earlier
`parentSessionId`/`task`/`result` fields were always empty and were removed.

| Event                            | State                                                            |
| -------------------------------- | ---------------------------------------------------------------- |
| `SessionStart`                   | `idle`; `source: compact` changes nothing                        |
| `UserPromptSubmit`               | `busy`                                                           |
| `PreToolUse`                     | `busy`, except Claude's `AskUserQuestion` → `attention`          |
| `PermissionRequest`              | `attention` (Codex about to ask)                                 |
| `PostToolUse`                    | `busy`; ordered before turn-end hooks; also discovers worktrees  |
| `Notification`                   | Claude attention/idle classification; idle reminders stay `idle` |
| `SubagentStart` / `SubagentStop` | `busy`                                                           |
| `Stop` / `StopFailure`           | `idle`                                                           |
| `SessionEnd`                     | record deleted                                                   |

Claude's away-recap generator runs an internal fork minutes after `Stop`, retaining the completed
turn's `prompt_id`. The hook guards **the transition, not the event names**: any event that would raise
an already-`idle` record to `busy` is ignored when it carries that record's `promptId`. The guard
applies only to an `idle` **the turn's own end wrote**, marked by `turnEnded` (set by `Stop` and
`StopFailure`, cleared by everything else) — otherwise an `idle_prompt` notification during an
unanswered permission prompt would pin `idle` over an agent that is visibly working. Compaction is no
state change at all.

`Notification` classification is an **allowlist over a field another product owns**, and fails _loud_:
a notification with no `notification_type` reads as `attention`. A type Claude did report but this list
doesn't name is believed. `attention` is the one state nothing refreshes, so misreading a renamed field
would silently retire the signal fleet-wide.

`resources/hooks/snow-agent-hook.mjs` is the whole hook. It **exits 0 unconditionally, prints only a
deliberate stash decision/warning, and carries its own 5 s watchdog** — a hook that fails or hangs
degrades the user's session and a status badge is not worth that. Records are written to a temp file
and renamed; `session_id` is sanitized before becoming a filename.

`readAgents()` expires records **per state** and deletes their files: 30 min for `busy`/`idle`, 12 h for
`attention`. Records self-heal (every event rewrites them), so retiring early costs a missing badge
while retiring late invents a fleet of finished agents. A malformed file is skipped, not deleted.

**Terminal tokens.** Every PTY inherits a unique token, and one map in `agents.ts` (`live`) holds, per
token, the moment that terminal last became an agent's. A record carrying a token is valid only while
its token is live and newer than that moment; `readAgents()` deletes the rest. `pty.ts` states only
facts it owns: `retainTerminal` on spawn, `releaseTerminal` when the PTY dies, `retireTerminal` when
the terminal outlives the agent inside it (the renderer's Ctrl+C/Escape decision, and every
shell-prompt OSC 7 after the initial one). Expressed as one invariant, the awkward cases fall out —
startup needs no special case, since nothing is retained yet. A retire/release only broadcasts when the
last read reported that token, so a bottom shell costs nothing.

Bindings carry a per-process **owner** (`terminalBinding`/`terminalOwner`), so a packaged snow and
`npm run dev` open together leave each other's records alive without attaching them to their own tabs.

**Externally-created worktrees** ride the same observation. Every `readAgents()` queues a serialized
reconciliation for repos named by live session cwds: `worktreeMap` enumerates linked branches and
`addRecord(repo, branch, directory)` adopts every secondary checkout into `.snowworkflows`. The primary
checkout is deliberately skipped. Reconciliation runs one pass at a time and keeps only the latest
trailing snapshot.

**The byte heuristic stays as the floor.** `Session` keeps byte-burst status per terminal and reports
both per-terminal values and the tab aggregate to `App`. `agentDirs` is per normalized cwd from
`agents:get` + `agents:changed`; a hook state always wins for its directory, and the heuristic answers
only where no agent reports (an `npm run dev` split, or a session with no hooks installed).

**A tab's own dot is session-specific.** `tabStatusIn` overlays hook state on the byte heuristic per
terminal the tab owns and takes the loudest; cwd is never a tab-ownership fallback, so two tabs in one
folder stay independent and an external agent can't light an arbitrary tab. Interrupts are timestamped
by terminal id.

Directory identity belongs exclusively to the workflow rollup. `sessionDirStatuses` maps each
terminal's heuristic to that terminal's own cwd, then overlays `agentDirs`. `WorkflowManager` folds
every live record below a workflow root using `attention > busy > idle` and exposes the composition
(e.g. `needs input · 1 working`). `workflowSessionsOf` synthesizes one `busy` rollup record for a
working terminal with no hook record (a real record suppresses its synthetic fallback), but
deliberately never synthesizes `attention` — only a hook record can claim an agent asked for input.
Persistent unread terminal state renders as `finished` (or `ready to review`), cleared by opening the
terminal.

**`idle` never counts as a live agent in a rollup.** `liveAgentsIn` (`useAgents.ts`) drops it, and `App`
folds a tab-less agent directory in only while working or waiting — `idle` is indistinguishable from a
session killed without firing `SessionEnd`. A tab's **own** dot still shows `idle`.

Where two agents share a directory the **loudest state wins, not the newest**.

#### Code links

On `Stop` the hook reads the turn's final reply (`last_assistant_message`, else the transcript tail
after the last `user` entry) and extracts cited locations: markdown links (`path#L12-L20`,
`path:12`) and bare `path.ext:12[-20][:col]`. **A citation without a line number is never a link** — a
markdown link whose target carries none still counts when its label does (`[b.ts:1](b.ts)`). Only existing
files inside `git rev-parse --show-toplevel` survive, compared by **real path** on both sides (git
reports the resolved root, so a symlinked cwd would otherwise put every file outside it). A relative
path is tried against the cwd, then against the repo root, since agents cite root-relative paths from
subdirectories. A relative path neither resolves is matched by **suffix** against one
`ls-files -co --exclude-standard -z` listing (taken lazily, once per Stop, inside the link budget) and
taken only when exactly one file matches — agents routinely cite bare basenames (`Session.tsx:311`),
and an ambiguous name is dropped rather than guessed. Each candidate must lie **lexically** inside the root before it is statted — a
synchronous stat of a cited network path blocks the event loop, which the `setTimeout` watchdog cannot
interrupt. The same holds for symlinks and junctions: `linkFree` walks each path component with
`lstat` and follows a link only when its target is itself lexically inside a root. Stored
root-relative as `links: { root, at, items: [{ path, line?, endLine? }] }` (deduped, capped at 50).
Extraction runs before the record is written, so it is **bounded** to stay inside the 5 s watchdog:
500 candidates, 200 distinct stats, a 2 s budget ending no later than 3 s after the hook started. Every other event carries `previous.links` forward
unchanged, `at` included; a Stop citing nothing drops them, but a Stop whose reply could not be read
(no `last_assistant_message` and no assistant text after the transcript's last `user` entry), or whose repo root git could not resolve, keeps
them. Extraction runs before the record is read for the write, so a slow Stop holds no stale read: the
read-to-write window stays milliseconds. A Stop whose record moved on to a different `promptId` while it
extracted only contributes its links, leaving the newer turn's state alone — and contributes nothing
once `linksFrom` (the prompt whose Stop last actually extracted, unlike `linkedPrompt`, which every Stop
sets) names the newer turn. Every Stop records `linkedPrompt`; the away-recap's `Stop` — already `turnEnded`, with the
`prompt_id` a Stop already extracted for, and no `stop_hook_active` — carries the links forward rather
than re-extracting from the recap. Keying on `linkedPrompt` rather than `promptId` is what lets the
real Stop extract after an `idle_prompt` ended the turn early, and `stop_hook_active` marks a turn a
Stop hook continued. `parseLinks` in `agents.ts` validates the shape — an absolute `root`, a positive
`at` (required, since the renderer orders by it), item paths neither absolute nor containing `..`
segments, items deduped — since other dispatchers write records too; links ride `agents:changed`.

The renderer **holds its own copy**: `mergeCodeLinks` (`appModel.ts`) maps each record's
`terminalId` to the owning tab and replaces that tab's set only when the links' `{ root, items }`
signature changes **and** its `at` is not older — `at`, not `updated`, because a busy agent carrying
an old set forward rewrites `updated` on every event and would otherwise overwrite a sibling pane's
fresh links. Each tab's set also carries `opened` (`codeLinkKey`s marked by `openCodeLink`, kept
across a replaced set for links it still cites); an unopened link shows a dot. The list shows only the
file name unless `ambiguousNames` finds another cited path with the same basename. A link set survives record expiry, `SessionEnd` and later linkless turns, and a status
rewrite never re-flags it as new. `App` re-merges when `tabs` or `panes` change as well, so a record
landing before its pane commits is picked up.

The side panel's view is **per tab**, held in `App` as `panelChoices` (the user's last pick plus the
`seen` signals it was made against, cleared by `dropKeys` with the rest of a closed tab's state).
`panelViews` in `appModel.ts` is the one ordered list of views; `SidePanel` maps it through a
`Record<PanelView, PanelTab>` (`icon`, `title`, `keepMounted`, `render(hidden)`), so the compiler
demands an entry for every view, and each view takes its own props group (`git`, `links`) rather
than one flat prop list. A view never raises itself: it flags itself through `App`'s `panelSignals`
(Links signals its link-set signature), and `unseenPanelViews` marks every view other than the one
showing whose signal is set and differs from the one the choice saw, drawn as a dot on that tab's
icon. `choosePanel` marks seen only the view being left and the view chosen, so switching Git → Files
keeps the Links dot. Git is `keepMounted` — its
repo sections are hidden, not unmounted, so their watchers and loaded state survive the switch;
other views mount only while showing. `GitPanel.tsx` now exports only the Git view (`GitView`).

The **Files** view (`FileTree`, also `keepMounted`) is a lazy tree of the active tab's directory.
`files:list` (`src/main/files.ts`) reads one directory per expand — `.git` hidden, directories first,
gitignored entries flagged by one `check-ignore --stdin` and dimmed. File rows draw a Nerd Font
language glyph from `fileIcon` (`src/renderer/src/fileIcons.ts`: whole name, then prefix, then
extension, else the generic file glyph). The same listing carries that
directory's own `repo` (`rev-parse --show-toplevel --show-prefix`), so a clicked file maps to
`{ root, prefix + name }` with no repo scan: a submodule, a nested repo or one several levels below a
non-repo parent resolves correctly, and git's own prefix survives symlinks and case. A directory in no
repo disables its files. Every expanded folder re-lists on showing the view (there is no Refresh button — the watchers below cover it); collapsing
a folder drops every expanded folder below it (`collapseDir`), so nothing invisible stays watched. A
filesystem root keeps its separator (`treeRoot`, `childPath`) — `C:` alone means the drive's current
directory.

While the view is showing (and the panel is not collapsed — `SidePanel` passes `collapsed` as
`hidden`), the root and each expanded folder carry a non-recursive `fs.watch`
(`files:watch`/`files:unwatch`, refcounted in their own `WatcherRegistry`). Only `rename` events count
— creates, deletes and renames — so saving a file never re-lists. The debounced `files:changed` carries
the changed **names** (`null` when the platform withheld one), and `changedDirs` re-lists the folder
plus any expanded folder under a changed name, since `rm -rf dist && mkdir dist` replaces the very
directory a watcher sat on. `FileTree` diffs the wanted set against what it already watches, so it
sends each `files:watch` once; main therefore keeps a watcher's registry entry alive across its fs
watcher's death and **re-arms it itself**: a watcher records its directory's identity (inode plus birth time, since
Linux filesystems hand a freed inode to the next `mkdir`), and any successful `files:list` of that
directory re-arms when the identity differs — compared against the stat the arm started, awaited, so a
listing racing a fresh watch never re-arms it. A removed and recreated folder thus comes back on the
parent's re-list. An error **keeps** the armed identity, so a directory whose watcher keeps failing is
not re-armed by the re-list its own error triggers (an error → list → arm → error loop spawning git
each turn); a timed retry (`rearmDelayMs`, at most `maxRearms` until the directory is replaced) covers
a transient error instead. A page reload (`did-navigate`) closes the sender's watchers, since the new
page re-sends `files:watch` and would otherwise only raise the old refcount. `removeLinkedWorktree`
suspends watchers inside the directory (`suspendFileWatchersIn`) **before the first attempt**, so a
watcher alone never costs the user's terminals — the `<repo>-worktrees` container instead when that is
the parent, so the container's own `rmdir` also runs before anything re-arms. Suspension is a root, not
a set of handles, matched on both the lexical and the real path of each side (the tree's directories
come from OSC 7, the worktree's from git, and a junction or subst drive spells them differently): while
it is held no watcher below it arms, by re-list or by a fresh `files:watch`. Releasing it re-arms them
and broadcasts `files:changed` whichever way the removal went. Git's stderr is ignored, not piped, so
a chatty `check-ignore` cannot block on a full pipe until the timeout kills it. The tree tags each listing per folder and keeps only the latest, so a slow
`check-ignore` cannot land a stale listing over a newer one. Output from git is collected as Buffers and decoded once,
so a multi-byte name split across chunks still matches. The search box above the tree works like Visual Studio's Solution Explorer: a case-insensitive
substring match on file **and** folder names across the whole tree, not just what is expanded, shown
as a filtered tree with every ancestor open and the match highlighted (`searchTree`, `matchParts`).
`files:search` builds an index of root-relative paths — `ls-files -s` plus
`ls-files -o --exclude-standard` wherever a repo answers (so gitignored files are not searched, and each
hit carries its `{ root, path }` target), a plain walk elsewhere, which follows symlinked folders the way `listDirectory` does (guarded by
real path against loops). Folders are indexed as `dir` entries — every walked folder, and in a repo
every untracked one `ls-files -o --directory` reports — so an empty folder is searchable too. It descends into nested repos: an
untracked one `-o` reports as `dir/`, and a submodule, which only `-s` can tell from a file (mode
`160000`). `-s` lists a conflicted path once per stage, so paths are deduped. Those two calls get
`indexGitTimeoutMs`, not the 2 s `check-ignore` budget, and a repo whose listing still fails is skipped
and marks the index `partial` rather than walked — a walk would surface gitignored files as disabled
rows. The index is capped at `maxWalkedDirs`/`maxIndexedFiles` (`partial` says so) and cached per root
(at most `maxCachedIndexes`) for `indexTtlMs` **from when it finishes**, with the in-flight build
shared, so a walk slower than the TTL is never started twice. A `files:changed` drops every cached
index whose root contains, or lies inside, the changed folder. Matching folds case per code point (`foldCase`, mirrored in `appModel.ts`) so
`matchParts` can map a highlight back onto a name whose lowercase form changes length. Hits are capped at `maxSearchHits` with `total` counting all. A matched
folder with no matching descendants reveals itself in the ordinary tree on click. Clicking
opens a `{ kind: 'file' }` tab (deduped on root + path; reopening an existing one moves its `treeCwd` and panel too) rendering `CodeLinkView` with `wholeFile`, which
skips both diffs and always shows the whole file (working tree, then `HEAD`), even when it has changes. A file tab carries `treeCwd` — the
directory the tree showed — and opens with the panel on whatever view the opening tab was showing
(`openFile` reads `panelView`), so clicking a file in the tree neither re-roots the tree at the repo nor
flips the panel back to Git, and a jump from Search results stays on Search.

Clicking a link opens it as a `{ kind: 'file' }` tab carrying `linksFrom` (the shell tab whose links
it came from, which `linksSourceOf` resolves so the new tab's Links view still lists them, and which
makes `FileTab` drop `wholeFile` so the diff is preferred). Reopening an existing file tab replaces
its `linksFrom` with whatever the new open carries, so a tree click or search jump into a tab first
opened from a link shows the whole file, exactly as a fresh tab would. Right-clicking a link, or a file in the
Files view (as `wholeFile`), sets the tab's **overlay** (`overlays` in `App`, distinct from `splits`). `Session`
renders it in the rightmost slot, reusing the `'diff'` sizing key; the existing split stays mounted
with `active={false}` (so a browser split's `WebContentsView` hides and keeps its page), and closing
the overlay restores it. Opening a split clears the overlay, otherwise the new split would mount
hidden beneath it. `CodeLinkView` tries the working diff, then `git:reviewDiff`, taking one only
when its parsed patch actually holds the file (a truncated patch may not) and, for a line link, the
cited range touches a hunk. Otherwise it shows the whole file via `git:blame`'s `source` — an empty
`rev` blames the working tree, so line numbers match what the agent read — falling back to `HEAD`. No
new read channel, so a file in none of those (gitignored, or too large for `source`) is explained
rather than read. "No changes in this file" is claimed only when both diffs actually loaded, and a file
listed in a diff whose patch was truncated past it still counts as changed. A `git:changed` while the tab is hidden only bumps a counter; the view reloads
on activation only when that counter, or the target, moved since its last load. The
whole-file view renders at most `sourceWindowLines` (2000) around the cited range (`sourceWindow`)
until the user asks for all of it, since it re-renders on every `git:changed` beside xterm. `DiffBody`'s `only`
restricts it to the one file and `focusLine` becomes react-diff-view
`selectedChanges` (`selectedKeysFor` in `codeLinks.ts`), scrolled into view **once per mount** so a
`git:changed` reload never yanks the user back.

#### Go to definition / find references

The whole-file view (`SourceFile` in `CodeLinkView`) and every diff (`DiffBody`, through
react-diff-view's `codeEvents`) offer **text-search** navigation, deliberately not a language server:
it is for quick lookups while reviewing, and VS Code is one click away for anything precise.
Ctrl/Cmd+click a word goes to its definition; right-click offers both actions. Both views share
`useWordSearch` (menu, Ctrl cursor, click handling); the word comes from `caretPositionFromPoint`
against the cell's plain text (`wordRangeAtPoint`), not from the syntax-highlight spans, since refractor
leaves most identifiers as bare text, and counts only when the pointer is inside the word's own client
rects (a diff cell spans the row, and the caret snaps to the last word past the end of the line).
While Ctrl/Cmd is held, the hovered word gets the pointer cursor and a dotted underline; a
capture-phase `keydown`/`keyup` re-tests the last pointer position, so pressing the key without
moving works. The underline goes through the CSS Custom Highlight API (`snow-word-hover`, styled
in `codelinks.css`), so hovering never touches the DOM `useFind` observes; one module-level owner
keeps a pane leaving or unmounting from clearing another pane's underline. A diff line reports its new-side number, or the old side's for a
deleted line or the left column of a split view.

The search callback reaches both through `CodeSearchContext`, provided by `App` around everything,
so no surface that renders a diff (commit and diff tabs, splits, overlays, turn diffs) threads a prop
for it.

`code:search(cwd, word)` (`src/main/codeSearch.ts`) resolves the repo root (`worktreeRoot`) and returns
it with the hits, since a diff's `cwd` need not be the top level. It is one
`git grep -z -n -I -w -F --untracked` from that root, so gitignored files are skipped and the working tree is what is searched. It refuses
anything that is not an identifier, stops at `maxHits` (reporting `truncated`) or after
`searchTimeoutMs`, and clips long lines around the match. Exit 1 is "no matches", not a failure.
`grep.column` is forced off so a user's config cannot change the record shape. git's `-w` knows only
ASCII word characters, so each hit is re-checked with the renderer's own boundary (`boundedIndex`:
letters, digits, `_`, `$`) and dropped when the word never stands alone. Each sender has at most one
grep in flight: a new `code:search` aborts the previous one. A word must contain a letter or `_`, so
a lone `$` is never searched. The modifier is Cmd on macOS (where Ctrl+click is a context menu) and
Ctrl elsewhere; the line sent with a request is set only when the view's new side is the working
tree, so "clicked the definition itself" never compares against a commit's line numbers.

The renderer classifies every hit by its line text (`groupHits` in `codeNav.ts`): per-language
declaration patterns make a `definition`, `implements`/`extends`/`impl … for`/`: Base` make an
`implementation`, and everything else, including import and comment lines, is a `reference`. Hits
sort current file first, then by shared leading folders. Go to definition jumps straight there when
exactly one definition other than the clicked line exists (`definitionTarget`); clicking the
definition itself shows references instead. In a diff, Ctrl/Cmd+click
finds references instead (`DiffBody` passes `'references'` as `useWordSearch`'s click mode), so the
diff stays open and the Search view lists every hit, definitions first.

Results live in the side panel's **Search** view (`CodeSearchResults`), not in the file view, so they
survive jumping between file tabs. A view only emits a `CodeSearchRequest`; `useCodeSearch` in `App` owns the one app-wide result (the newest request wins), runs the IPC, and
either jumps or calls `showSearch`, which switches the active tab's panel to Search and restores a
collapsed panel. References show immediately as "Searching…"; a definition request shows nothing until
it knows it will not jump. Every jump goes through `App`'s `openFile` with a `line`, which a file tab
carries as `line`/`lineKey` (`lineKey` changes on every open, so jumping to the same line scrolls
again). Results group by kind, then by file.

#### Turn diffs

The working diff mixes every turn with the user's own edits; a **turn diff** is what one prompt
changed. On `UserPromptSubmit` the hook snapshots the whole worktree, untracked files included, and
stores `turn: { root, base, promptId?, at }`; the turn's own `Stop`/`StopFailure` snapshots again into
`end`. A snapshot copies the real index to a temp file (so `add -A` keeps its stat cache and rehashes
only what changed), runs `add -A` + `write-tree` against it, and wraps the tree in a `commit-tree`
whose parent is HEAD — a commit rather than a bare tree so `DiffBody`'s blame of `base` works and
attributes unchanged lines to real history. A tree equal to HEAD's reuses HEAD itself. The real index
is never touched; snapshot commits are unreferenced and left to `git gc`, which is why an old turn
can report its snapshot gone. `--no-gpg-sign` and a fixed `snow` identity keep it from prompting or
failing on an unconfigured repo.

Snapshots share the 5 s watchdog: 1.5 s each at the prompt and at Stop (a `UserPromptSubmit` hook
blocks the prompt, so this is latency the user feels) (taken **before** link
extraction and before the record is re-read, keeping the read-to-write window short). Any failure
records no turn — a missing turn is better than a wrong one. A prompt `stateFor` would ignore (the
recap fork re-submitting an ended turn's `prompt_id`) takes no snapshot at all. Untracked files are
listed first: more than `maxUntrackedFiles` abandons the **start** snapshot (the end has no count cap,
since nothing waits on it and the live diff has none either — only its time budget bounds it), and any over `maxUntrackedBytes` is
excluded by pathspec, since `add -A` would otherwise re-hash a stray dataset on every prompt in front
of the user's turn. The end snapshot exempts oversized files `base` already holds, so a file that
grows past the limit mid-turn reads modified, not deleted; the live diff (`workingTreeDiff` with
`excludeOversized`) applies the identical rule, so a running turn and its ended form list the same
files. HEAD and its tree come from `rev-parse HEAD HEAD^{tree}` — plumbing, unlike `git log`, which
`log.showSignature` prefixes with verification lines. Every git call routes stderr to `ignore`,
including the one fed through stdin, or `add -A`'s CRLF warnings reach the agent on every prompt.
Blame attributes lines from a snapshot commit (`snow@localhost`, `snow turn snapshot`) as
`Not Committed Yet` with the all-zero hash, which `DiffBody` does not open. A new prompt always starts a fresh turn; the end is only applied when the Stop's
`prompt_id` matches and the record still holds the same `base`. A recap Stop (`recapStop`, the same
test link extraction uses) never takes an end, even when the real Stop's snapshot failed — minutes
later it would capture the user's own edits. An existing end is replaced only by a Stop carrying
`stop_hook_active`, so work done after a Stop hook continued the turn is not cut off.

`parseTurn` requires object ids for `base`/`end` and `git:turnDiff` re-checks them, since other
dispatchers write records and an id reaches `git diff` as an argument. With `end` it diffs the two
commits; without one (turn still running, or its Stop never came) it diffs `base` against the
working tree through the same scratch-index `workingTreeDiff` the review diff uses. It returns `null`
only when `cat-file` cannot find a snapshot in a repo that otherwise resolves, so "garbage-collected"
is never claimed for a moved repo or a transient failure. The renderer holds its own copy per tab
(`mergeTurns`, newest `at` wins, an `end` landing on the same turn replaces it) as a `TabTurn`, which
adds the owning `sessionId` and `live` — no end and the session not `idle`, cleared once the session
stops reporting — so an interrupted turn reads `unfinished`, not `in progress`. The hook carries a
turn forward on every event, so when that session's record (updated no earlier than the turn's `at`)
arrives carrying **no** turn, a newer prompt's snapshot failed and the held turn is dropped rather
than shown as the last one — keyed on the session, not on `promptId`, which Codex and other
dispatchers may not send. The turn is the first row of the Links view, and opens `TurnDiffView` as an
overlay (`{ kind: 'turn' }`); if the turn is dropped while open, `Session` renders a closable
placeholder rather than an empty slot over the hidden split. The overlay reads the tab's current turn rather than a copy taken at click time so a
turn that ends while open picks up its end. A live turn reloads on `git:changed`; an ended one never
does.

#### Blocking shared-stash commands

Because `refs/stash` is repo-wide (see _Parked work_), a stash restore an agent runs in a promoted
worktree can consume a **different** workspace's parked changes. `snow-agent-hook.mjs` answers
`PreToolUse` on `Bash`/`PowerShell` with `permissionDecision: "deny"` — no extra settings entry needed,
since the installed `PreToolUse` group already matches every tool.

**Only the consuming half is refused**: `pop`, `apply`, `drop`, `clear`, `branch`, `create`, `store`.
`list`/`show` pass. **Creating a stash passes** — it only appends, and snow re-lists under the shared
lock before every apply. The one thing push _is_ checked for is a message carrying the `snow-wf:`
prefix, and **any** argument mentioning it refuses (parsing out `-m` vs `--message=` would only
re-derive the same answer). `--help`/`-h` passes.

The installed `snow-workspace-stash restore` helper is the only permitted restore path. Commands are
split on shell operators and tokenized with quotes honoured (a chained `cd src && …` is caught, an
`echo "…"` is not); git's value-taking global flags are skipped to find the subcommand; segments split
on `(`/`)` and leading shell keywords are skipped; a recognized **command wrapper** (`nohup`,
`timeout`, `sudo`, `env`, …) is followed by scanning forward for the `git` token.

**Scope is every registered directory, not only linked worktrees** — park-mode markers are created by
`parkOnLeave` in the repo's **own** checkout. Two functions over one registry read: `guardedScope(cwd)`
asks only whether anything snow parks is reachable (a pure path comparison, no git process, since it
runs on every tool call mentioning the marker); `ownedBranch(cwd)` asks _whose_ parked work it is and
pays for a `rev-parse` only on the explicit `restore` command.

Two things bound the blast radius: the scope is read from `.snowworkflows` by the hook process itself,
so a repo with no registered workflows is untouched; and every failure **fails open**.

`workflowStashProtection` in `.snowconfig` selects `deny` (default), `warn`, or `off`. Claude supports
an interactive `"ask"` for warn mode; Codex gets a non-blocking `systemMessage` instead. Change it with
`snow hooks protection <warn|deny|off>`.

## The `snow` command

`src/main/cli.ts` owns both what the app does with `process.argv` and the shim that puts `snow` on
`PATH`. `startCli()` is the **first** statement in `index.ts` (above `initLogging()`), returning `false`
when this process must not become an app, which `index.ts` turns into `app.exit(0)`. The single-instance
lock is taken **only when packaged** — in dev it would hand `npm run dev` off to an installed snow.

There is deliberately no `--help` or `--version`. The Windows exe is GUI-subsystem, so nothing that
launches it waits or hands it a stdout: scoop's shim and PowerShell both return before Electron
starts, and its output lands on the console late or not at all. Answering in the shims instead only
covers installs whose `snow` is snow's own shim, which scoop's is not.

Argument parsing never slices argv by position (Electron hands `second-instance` a different shape):
`folderArg` takes the first argument that is neither a flag nor `app.getAppPath()`, resolved against the
_reporting_ process's directory (`process.cwd()`, or `workingDirectory` for a second instance).

A folder becomes a preset in `presetForDir` (in `snowconfig.ts`, which owns `mutateConfig`). It returns
the whole `Preset`, not its name, and that object is what `cli:pending` (consumed once) and the
`cli:open` broadcast carry — **load-bearing**, since `snowconfig:changed` lands ~100 ms later and a
renderer looking the name up would miss a just-created preset. `App` still prefers its own copy
(`presets.find(…) ?? preset`) so a `splits` preset opens its splits.

`runArgs` dispatches on the first positional **with at least one more argument**, so a bare `snow theme`
/ `snow hooks` still opens a directory of that name. Both entry points (startup argv and
`second-instance`) go through the one `runArgs`. `snow pr` is the one exception, since it is useful
bare: `pullRequestDir` takes it unless the reporting directory holds a folder named `pr`.

### `snow pr [folder]`

Opens the checked-out branch's pull request through `pullRequestFor` (`git.ts`), the very function
behind `git:openPullRequest`, so the CLI and the action bar's button cannot drift. A URL goes through
the same `queueBrowse` as `snow browse`, with the caller's terminal always attached, so the tab hangs
under the calling session and `--split` behaves identically. A failure (unpushed, unknown forge,
not a directory) is broadcast as `cli:pullRequest` and rendered by `useAppNotices` in
`FailureDialog`; one from the launching argv is retained for `cli:pendingPullRequest`, as a theme
install's is.

### `snow browse <url>`

Opens an `http(s)` page in a browser tab, for agents and skills to hand a page to the human.
`browseUrl` refuses every other scheme. Until the renderer first calls `cli:pendingBrowse`, every
request (the launching one and any `second-instance` one arriving while the window loads) is queued
and handed over as a list; after that each is broadcast as `cli:browse`. Both land in `App`'s `browse`. Without
`--split` it calls `openUrl`, which focuses a tab already showing the page (`browserTabShowing`)
rather than opening a duplicate. `--split` opens it as the browser split of the **calling** session
instead: the CLI process passes
its inherited `SNOW_AGENT_BINDING`/`SNOW_AGENT_OWNER` as `requestSingleInstanceLock`'s
`additionalData`, the running instance resolves the token through `terminalFor` (the same `live` map,
and only for its own owner), and `App`'s `browse` maps that terminal to its tab with
`tabForTerminal`. No resolvable terminal (an outside shell, dev mode, or a launch that starts snow)
falls back to a tab, and so does a tab whose split is not a browser (a diff or commit split is never
replaced). A split already on that page — the URL it opened with, or its live URL reported through
`onSplitUrl`, so a redirect still matches — is only focused, so re-running the command keeps the
page's state and history. `App`'s state refs are assigned in a layout effect, so an IPC landing
right after a commit already sees the new panes and splits. The log records only
the URL's origin and path (`loggedUrl`), since a query may carry a token.

On Windows, cmd.exe splits the line that invokes `snow.cmd` at a bare `&`. PowerShell and Git Bash
both drop the quotes from an argument with no spaces, so no `.cmd` can recover the URL. The
installer therefore writes an extensionless `#!/bin/sh` shim beside `snow.cmd`. Git Bash, which runs
agents' shell tools, picks it first and launches the exe directly. cmd and PowerShell ignore it.
PowerShell callers pass `'"<url>"'`.

### `snow theme <url> [name]`

`themeInstall.ts` owns the download. Sources must be `https:`; a `github.com/…/blob/…` URL is rewritten
to `raw.githubusercontent.com`. The name comes from the URL's `.json` basename (sanitized) or the
optional second argument; a URL whose last segment isn't a `.json` file refuses to guess. An existing
file is never overwritten without `--force`.

`validateTheme` is deliberately **stricter than `mergeColors`**: a missing **section** or non-hex value
is a refusal, while a missing **key** installs and reports `Using defaults for: …` — so a theme
published against an older snow keeps working while an unrelated JSON file is still rejected.

Install writes the file then activates it through `setActiveTheme` (the non-IPC path into
`mutateConfig`). Write order doesn't matter.

**The shim detaches, so the command cannot print** — results go to `snow.log` and the window. A failure
broadcasts `theme:installed` with an `error`, rendered in the shared `FailureDialog`.

### `snow hooks install` / `snow hooks remove`

Reading status needs hook blocks in `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/`) and
`~/.codex/hooks.json` (or `$CODEX_HOME/`), and **those files are the user's** — so installing is an
explicit command, and it **merges**, preserving every key and existing hook. Removal is keyed on the
command string containing `snow-agent-hook`. A file that does not parse is a refusal, never an
overwrite. An unrecognized second positional is an error naming the two accepted, not a fall-through.

Two files land in `~/.config/snow/hooks/`: the script copied from `resources/`, and a shim
(`snow-agent-hook.cmd` / `snow-agent-hook`) which is what both hook configs name. The indirection is
load-bearing — a path into the app breaks on update, and an AppImage's `execPath` points inside a
temporary mount. `refreshHooks()` rewrites the shim **only when it already exists**; snow never creates
the directory or a settings entry on its own.

**Each config holds a quoted, forward-slash command plus `claude` or `codex`, not a bare path.** Claude
runs hook commands through a **shell — bash even on Windows** — so an unquoted `C:\Users\…` loses every
backslash and the hook dies on every event. Forward slashes make the quoting sufficient (bash still
unescapes `\$` and `\\` inside double quotes). Git Bash runs a `.cmd` addressed this way fine, so the
shim stays a `.cmd`.

`refreshHooks()` **repairs** already-installed entries, gated on a snow-marked handler still being
present (`snow hooks remove` leaves the runtime files behind, so the settings entry is what proves
intent). A Claude entry carries that intent forward to Codex, creating `$CODEX_HOME/hooks.json` even
when that directory doesn't exist yet. `repairSettings` reconciles through the **same** `withSnowHooks`
that `install` writes with, so "already installed" is the only thing repair decides; the write is
skipped when the result is identical.

The shim prefers `node` on `PATH` and falls back to the app binary with `ELECTRON_RUN_AS_NODE=1` (the
fallback costs ~60 ms per tool call, but a native-binary agent install implies no Node).

`HooksPrompt` offers the install **once** from the home page. `hooks:state` answers whether to show it
(`available`, `installed`, plus `hooksPrompted`). `hooks:run` is the same `runHooks` the verb calls and
broadcasts the same `hooks:changed`. Declining records the answer immediately; a **failed** install is
the one case that does not, since the offer is the only surface naming the feature. Unlike a theme
install, success is not self-evident, so `App` shows the result either way (a `notice` dialog).
`HooksResult` carries `message` and `detail` alongside `error` — the renderer composes prose.

### `installCommand()` (the PATH shim)

Runs on every start from `registerCliHandlers`, with **no UI**, gated on `app.isPackaged`.
`commandState` decides: `install`/`update` write the file; `path` (written and current, but its
directory isn't on `PATH`) only logs; `ready` returns silently — which is also what installs that
already provide the command produce (scoop, the `.deb` symlink, the snap), since snow must never shadow
one.

The shim is `~/.local/bin/snow` (`nohup … &`) or `%LOCALAPPDATA%\Microsoft\WindowsApps\snow.cmd`
(`start ""`) — that directory is on the user `PATH` by default on Win10/11; `%LOCALAPPDATA%\snow\bin`
is the fallback. Windows also gets the extensionless sh shim beside it (see _`snow browse`_), and
either file missing or stale rewrites both. `snow.cmd` ends `exit /b %errorlevel%` so a failed
`start` is not reported as success. The target is `process.env.APPIMAGE ?? process.execPath`.
snow never edits `PATH` itself.

## Workspaces (workflow internals)

A **workspace** is a branch you have explicitly registered, plus the uncommitted work parked on it. The
public UI says "workspace" to mark the boundary: Snow owns isolated Git context and human review, while
an agent dispatcher owns task planning and agent lifecycle. Internal file and IPC names remain
`workflow`.

Modules in a strict one-way chain — `registry.ts` ← `gitCore.ts` ← `park.ts` ← `workflow.ts`:

- `src/main/registry.ts` — the `.snowworkflows` file. Imports nothing from git.
- `src/main/park.ts` — park machinery (`parkOnLeave`, `restoreOnEnter`, `rollbackPark`,
  `switchBranch`) over the git primitives in `gitCore.ts`. `git.ts` routes its branch handlers
  through it.
- `src/main/workflow.ts` — the `workflow:*` handlers.

**Registration is the opt-in.** The dropdown never enumerates branches — only registered ones, via
`workflow:register` or `workflow:create`.

Parking is a property of the _branch_, not the dropdown used. `git:checkout`, `git:checkoutRemote`, and
`git:syncDefault` all route through `switchBranch`. On an unregistered branch snow does nothing special
— the changes ride along, or git refuses exactly as it always would.

**A promoted worktree refuses rather than parks.** Its directory is recorded against one branch, so
checking anything else out there would leave the entry pointing at a directory that no longer holds its
branch (a **stale** row inviting a prune that silently demotes a live session). `registryFor` returns
the branch that **owns** the current worktree alongside the parkable list, and `ownedElsewhere` turns a
mismatch into an ordinary failed switch naming the owner — checked in `switchBranch` before
`parkOnLeave`, and again in `git:createBranch`'s `carry: true` branch.

`git:createBranch` is the other exception: `checkout -b` cannot fail on a dirty tree, so parking rescues
nothing. It takes a `carry` flag — `false` routes through `switchBranch`, `true` runs a plain
`checkoutLocalBranch`. `BranchSelect` never guesses: it calls `git:parkPreview` (advisory only,
swallowing its own errors) and opens a two-button dialog on a hit.

### `.snowworkflows`

The registry, in `~/.config/snow/`, same lifecycle as the other config files, built from `config.ts`'s
shared helpers. `initRegistry()` runs _before_ `registerGitHandlers()` in `index.ts`. Shape is
`{ workflows: { repo, branch }[] }` — flat, because branch names collide across repos. `repo` is the
worktree root with `~` collapsed on write and expanded on read; comparisons go through `samePath`
(resolve + slash-normalize, case-insensitive on win32 — necessary because
`git rev-parse --show-toplevel` emits forward slashes).

`addRecord`/`removeRecord` re-read first and **bail if the read errored**, so a hand-corrupted file is
never replaced with a one-entry registry. A read error is never treated as "nothing is registered" —
`registeredBranches()` throws instead, which `switchBranch` turns into a failed-switch dialog leaving
the tree untouched. `workflow:list` is the one reader that returns the error rather than throwing.

### Parked work

Parked work lives in git's own stash list under the message `snow-wf:<branch>`, so it survives use of
git outside snow. Entries are read with `git stash list --format=%gd%x1f%gs%x1f%aI` and matched on that
marker. Stash selectors shift on every push and drop, so they are **always re-listed immediately before
an apply and never cached**. When a branch has more than one marker stash, the newest wins and the rest
stay listed as parked — lossless.

**`refs/stash` is shared by every worktree of a repository** while `HEAD` and `index` are per-worktree,
so `stash@{0}` means "whatever was pushed last _anywhere_ in this repo". Snow's own machinery is safe by
construction; a bare restore typed by an agent is not, which is what the hook refuses (see _Blocking
shared-stash commands_).

`parkOnLeave()` is the single gate: `git stash push -u` **only when the current branch is registered and
dirty**, refusing a tree with conflicts. `restoreOnEnter()` is its mirror and is likewise gated on
registration — a marker stash on a since-unregistered branch is never silently restored. `switchBranch()`
composes the two around an arbitrary checkout closure, so every switch path shares the same semantics.
`switchBranch` is the park entry point `park.ts` exports, alongside `carryToNewBranch` (the
`carry: true` path of `git:createBranch`), `parkPreview`, and `unparkBranch` (which
`workflow:demote` needs to undo its own park).

**Every restore goes through `popStash`, which uses `--index` first** — a plain restore reinstates
everything as unstaged, silently losing a deliberately staged subset. The one recoverable failure it
adds is retried: when the index cannot be reinstated git bails **before touching the working tree**, so
the plain form can safely follow. Any other failure falls through to the existing classification
untouched.

Every path rolls back through `rollbackPark()` if the checkout fails. When it **cannot** put the work
back (the restore failed, or the marker is no longer listed) it appends recovery instructions to
`detail` rather than returning the bare checkout error. Snow never discards a stash entry:
`workflow:unregister` only removes the registry entry.

`workflow:create` creates the branch in its own linked worktree rather than switching the active
checkout: `worktree add -b <name> --no-track <directory> <remote>/<default>`. **`--no-track` is
load-bearing** — without it the branch tracks `origin/<default>` and `git:sync` would push a feature
branch at the default branch's upstream.

**`workflow:demote` pays its destructive costs only once it knows they are needed.** Killing the user's
shells is irreversible and only needed on Windows, where an open shell holds the directory. Removal is
attempted **first** with the session still running (`--force` twice: dirty/ignored files, then an
explicit worktree lock as used by Claude Code); only if that fails and `stillLinked` confirms nothing was
removed does it call `closePtysInDirectory` and retry. If the retry also fails the park is rolled back
through `unparkBranch`. The result carries `worktree` (what makes the renderer close the tab) only when
terminals were actually closed.

`closePtysInDirectory` matches each PTY's **live** directory, not its spawn cwd — a shell started
elsewhere that `cd`s into the worktree holds it just as firmly.

Parked file counts are `git stash show --name-only` plus `git ls-tree -r --name-only <sel>^3` rather
than `git stash show -u` (which needs git ≥ 2.32). A missing `^3` counts as zero, but a failed _tracked_
listing yields `null`, not `0`. `WorkflowParked.count` carries how many marker stashes the branch has,
rendered as `● N ×2`. No git watcher is added — stash writes touch `.git/refs/stash`, already covered by
`git:watch`.

`.snowignore` is deliberately not consulted: it is a commit filter, not a worktree filter.

Both `WorkflowSelect` and `WorkflowManager` reload on `workflow:changed` unconditionally but filter
`git:changed` by **`repoScope`** (the repo root plus every worktree path in the list) — describing a
workflow costs two git processes per entry, and `withRepoLock` broadcasts on every mutating handler in
every open repo. Worktree paths are in scope because they live outside the root yet share the stash.
`WorkflowList` carries `repo` purely so the renderer can compute that scope.

### The workflow manager

`WorkflowManager` is a **tab kind** (`{ kind: 'workflows' }`), opened from the tab-bar button, the
`openWorkflows` keybind, or the dropdown — all three route through `App`'s one `openWorkflows`, which
focuses the existing tab. It is the only surface not scoped to a cwd, which is why it exists:
`workflow:list` needs an open repo, so a repo with no tab open is invisible everywhere else.

`workflow:overview` groups `readRecords()` by `samePath`'d repo and describes each through the **same**
`describeWorkflows` the cwd-scoped `workflow:list` uses — one enrichment path, so a row cannot read
differently in the two places. A repo whose directory has moved comes back `unreachable: true` rather
than being dropped. Repos listed are **exactly** the registry's, never presets or discovery.

Both handlers take a `detail` flag adding a `review` (changed files, staged files, commits ahead of the
default branch) to every entry with a working tree: its own worktree when promoted, the repo root when
the branch is checked out there, nothing for a parked branch. The manager passes `true`, the dropdown
does not. It is a **flag, not a second handler**, for the same anti-drift reason.

Distance is measured against the **default branch, not the upstream**, since `workflow:create` sets no
tracking ref: `aheadOf` tries `<remote>/<default>` then the local default, reporting `null` rather than
0 when neither resolves. A failed `status` drops `review` entirely — "no changes" and "could not look"
are not the same row.

#### Overlap and conflict detection

Detailed reads retain each workflow's changed paths long enough to compare them within the repo, and
each path carries **where the claim came from** — `committed` (the `base...HEAD` diff), `working`
(status entries, both sides of a rename), or `parked` (the newest marker stash). Committed and dirty
provenance are retained separately per (path, workflow): the committed fact makes the branch tips
testable, while the dirty fact prevents that test from proving the worktree or stash clean.

`git merge-tree` merges **commits**; it cannot see a dirty worktree or a stash. That constraint is the
seam the three verdicts fall out of, not a limitation to work around:

| Every claim on the path                  | Verdict                | Decided by                                  |
| ---------------------------------------- | ---------------------- | ------------------------------------------- |
| all committed                            | `conflict` or `clean`  | a real `merge-tree` between the branch tips |
| anything touching working tree or parked | `overlap` ("unproven") | path intersection                           |

`overlap` renders as **"unproven"**, and every claimant carries its own `source` so the row can say
_why_. Without that a path this workflow committed reads as a flat contradiction — `unproven
(committed)` — when the thing blocking the merge is somebody else's dirty tree. Only a `committed`
claim goes unlabelled, so `unproven · pop-swagga (uncommitted)` names the blocker. When **every**
claim was committed and the verdict is still unproven, the merge itself failed to evaluate, and the
renderer says `could not evaluate` instead — a different statement, derived rather than stored.

`overlap` is **unknown, not benign** — it is what a path gets when nothing could evaluate it. The
distinction from `clean` is why `provenClean` demands that _every_ claimant committed the path and that
each pair actually evaluated: one untested claimant leaves the whole path unproven, since "we checked
and it is fine" is a far stronger statement than "we could not check". A path both sides committed that
merges cleanly still **stays listed** — textual auto-merge says nothing about whether two edits make
sense together — it just stops being alarming.

Path intersection is therefore **the prefilter deciding which pairs are worth a subprocess**, not the
answer. Only pairs sharing a path both sides _committed_ are merge-tested, so the cost is bounded by
real collisions rather than by workflow count. Conflicted paths come back from `merge-tree` verbatim
and are unioned in, so a rename/delete conflict intersection never saw is still reported. Every
workflow tip is also merge-tested against the **default branch** (O(n), not O(n²)) — the branch that
is far behind and will explode on merge is otherwise invisible.

Those base conflicts are recorded through the **same `noteConflict`** a sibling's are, so drift lands
in `overlaps` as ordinary `conflict` rows naming the default branch as the claimant. It is
deliberately **not** a claim-bearing participant: it contributes nothing to path intersection, so it
can never manufacture an unproven overlap — only a real merge failure puts it on a row. Keeping it on
the one pipeline is what makes it sort, cap, count and render with everything else; as a parallel
`string[]` every consumer special-cased it, and anything added later (a filter, a new verdict) would
silently have skipped it.

Uncommitted work in the repo's **own** checkout on an unregistered branch joins the comparison as a
participant and appears in other rows' `branches`, but never becomes a row — the manager lists what has
been registered.

`src/main/mergeCheck.ts` owns the subprocess. It uses `execFile`, **not** simple-git, because `.raw()`
rejects on any non-zero exit and `GitError` carries no code — "1 means conflicts" and "128 means the
command failed" would arrive as the same rejection. It therefore re-supplies `core.longpaths` (win32)
and `GIT_OPTIONAL_LOCKS=0` by hand; those live on `gitFor`, not centrally. Exit `>1` yields `null`
("could not look"), deliberately not `[]` ("merges clean").

Support is probed **functionally** — one `merge-tree --write-tree --name-only -z HEAD HEAD` per repo —
rather than by parsing `git --version`, covering `--write-tree` (2.38) and `--name-only` (2.40) at once.
An older git degrades the whole feature to path overlap; nothing errors. Session comparisons derive
that fallback by intersecting the paths committed on the session and default branch since their
merge base, so committed overlaps remain visible as unproven when the merge itself cannot run.

Every subprocess passes a **module-wide semaphore** (`maxInFlight`, 6). Path intersection bounds the
pair count by real collisions, but one commonly-committed path — a lockfile, `package.json` — is
claimed by every workspace that committed it, and that single file yields the full C(n, 2); a cold
overview across several repos would spawn them all at once, each writing loose objects. The freed
slot is handed **straight to the next waiter** rather than released and re-taken, so the count is
conserved exactly and a burst cannot briefly exceed the limit. `runGit` is never nested inside
another `runGit` (the support probe completes before the merge it gates begins), so the gate cannot
deadlock.

Results cache on the **pair of commit SHAs**, which is what makes this affordable: a detailed overview
re-fires through a 100 ms debounce on every mutation in any open repo, and a workflow that has not
committed since the last read costs zero subprocesses. The cache is `boundedCache` (`src/main/cache.ts`,
shared with `mergedInto`) — oldest evicted, since SHA pairs never self-invalidate. Note `--write-tree` writes loose objects, so this is **not a pure read** —
they are unreferenced and collected by `git gc`, one write per never-before-seen pair.

`-z` output is sectioned: tree OID, then the conflicted names, then an **empty NUL entry**, then
informational messages. Parsing must stop at that separator or the message text reads as paths.

Paths are capped at `overlapCap` (20, conflicts first then untested then clean) with `overlapTotals`
carrying the true count **per verdict** — a breakdown rather than one number, because the capped
array cannot be counted for them: the cap slices off the tail, which is exactly where the least
alarming ones sort to.

`overlapCounts` in the renderer folds that into what the badge draws, taking its totals from the
**pre-cap** `overlapTotals` so the badge reports the workspace rather than however much the panel can
show. It needs no case for base drift — main has already reported it as ordinary `conflict` rows. The
badge is one segmented pill, a unit per non-zero verdict (conflict, unproven, clean), each carrying
its own nerd-font glyph and count; every tint is mixed from `currentColor`, so the three verdict
rules only ever set `color`. `overlapHidden` is the one place the `+N more` count is derived.

The review badge is a **button** opening that worktree's `WorkingDiffView` through the same `openDiff`
the git panel uses (which is why `App` reads `tabsRef` there and wraps it in `useCallback` —
`WorkflowManager` is memoized). Disabled, not hidden, when there is nothing to open.

**Review all** snapshots every row whose inbox signal is `review` with a dirty tree and opens it as a
review-mode diff tab, distinct from an ordinary cwd-deduplicated diff tab; opening it again refreshes
and focuses the existing tab. Previous/next in `DiffScroll` update the review tab's cwd and branch in
place, and the keyed `WorkingDiffView` remount resets scroll and watchers while the tab stays put.

#### Clean up

Workspaces accumulate, so **Clean up** proposes the ones whose work has landed and retires them in one
sweep. It removes the worktree directory and the registry entry; the local branch and anything in the
stash are never touched, so nothing it does is unrecoverable.

`merged` on a `WorkflowEntry` is the whole gate, computed on `detail` reads by `mergedInto` against
**refs from the repo root**, so a parked branch with no working tree answers too. Two tests, because a
squash or rebase merge leaves no ancestry at all: `rev-list --count <base>..<branch>` is `0` for an
ordinary merge, and otherwise the paths the branch committed (`rangePaths`, already used by
`committedPaths`) are diffed `<base> <branch>` — an empty diff means the default branch already reads
identically on every file the branch touched. The **count** is read rather than
`merge-base --is-ancestor`'s exit code, for the reason `mergeCheck.ts` reaches for `execFile`:
simple-git rejects on any non-zero exit and `GitError` carries no code, so "not an ancestor" and "the
command failed" would arrive as the same rejection.

The answer is a pure function of the base and branch commits, so it caches on that **pair of SHAs**
exactly as `mergeCheck.ts` does — a detailed overview re-fires on every mutation in any open repo, and
a branch that has not committed since the last read costs no subprocesses. The base is resolved **once
per `describeWorkflows`** and threaded into `mergedInto`, `orphansOf`, and `resolveOverlaps`, rather
than re-resolved per workflow.

`null` is "could not tell" and is **never** offered; a later unrelated edit to a shared path reports
`false`, which is the safe direction. Beyond `merged`, candidacy is about what would be destroyed —
nothing parked, nothing uncommitted, no agent in the directory, and never the branch checked out in the
main worktree.

`WorkflowList.orphans` carries linked worktrees **no record claims** (`git worktree add` by hand, an
agent harness cutting its own). They reach the same dialog through `workflow:removeWorktree`, which is
separate from `demote` because an orphan has no record to update and no park to make — its uncommitted
work is not snow's to move into a shared stash under a marker it never claimed, so a dirty tree is a
refusal. `inContainer` (inside `<repo>-worktrees/`) decides only whether the row is **pre-checked**: a
directory snow did not lay out is listed but opt-in. `worktreeMap` is keyed by branch and skips
prunable entries, so a detached-HEAD worktree is not reported.

Both handlers share `removeLinkedWorktree`, so the try-once-then-close-terminals retry cannot drift
between them. The sweep itself is a renderer loop in the `launchAll` shape — one `action.run`, serial
(every handler takes the repo lock anyway), failures collected into a single `FailureDialog`. Order is
load-bearing: `unregister` refuses while the worktree is still linked, so `demote` lands first.

`worktreeDirectory` replaces path-unsafe characters, which would collapse distinct branches onto one
directory, so it appends a seven-character SHA-1 **only when sanitizing changed something**. Promoting
onto a non-empty directory is refused, with a message naming the branch.

#### Worktree setup

A fresh worktree has none of the main checkout's gitignored files, so `workflow:create` and
`workflow:promote` finish through `withWorktreeSetup` (`src/main/worktreeSetup.ts`), **outside** the
repo lock and only on success. `copy` patterns become `:(glob)` pathspecs to one
`ls-files -o -z` in the main checkout — git prunes directories no pattern can reach, so `.env*` never
walks `node_modules`, and `*` does not cross `/` (`**/.env` does). Entries are copied, never linked — a
symlinked file is copied from its target and a symlinked folder is refused (a linked `node_modules` is shared mutable state across branches, `node_modules/` in `.gitignore`
does not match a symlink, and removal can reach through a junction), never over an existing file, never through a parent folder whose real path leaves the worktree (a
tracked symlink or junction), and capped at `maxSetupFiles`. `setupPattern` refuses absolute paths, `..` segments and pathspec magic. A
failed or capped copy returns `ok: false` **with** `worktree`, so both callers still open the tab. A
promote whose parked work failed to restore returns `restoreFailed`, which skips setup entirely —
neither `copy` nor `run` touches a worktree with conflicts to resolve.

`run` is returned as `setup` and rides onto the new tab as `setupCommand`, which `Session` hands the
**bottom** terminal as its startup command — visible, interruptible, and never re-run by a split,
which inherits only the top pane's command. `Session` latches it into state on mount and `App` clears
it from the tab (`onSetupStarted`), so a remount (a `PaneBoundary` reload) does not run it again. Dependencies belong in `run` (`npm ci`), not `copy`.

Besides hand-editing, the home page's preset right-click menu offers **Workspace setup…**
(`WorktreeSetupDialog`). It runs `git:discover` on the preset's `cwd` and dedupes by `common`, so a
preset in a parent folder offers each child repo. `worktreeSetup:get` / `worktreeSetup:set`
(registered in `worktreeSetup.ts`, which already depends on both `gitCore.ts` and `snowconfig.ts`)
canonicalize the cwd through `mainWorktreeRoot` themselves. `set` writes through `withSetupEntry`,
which edits the **raw** `worktreeSetup` array: the matching entry is replaced in place, every other
entry is kept verbatim, and an empty setup removes the entry. The replaced entry keeps its other
hand-written keys, and a `worktreeSetup` that is not an array is a refusal, never an overwrite.
Refused copy patterns are returned as `rejected` and shown, not silently dropped — on `get` too, for
patterns already in the file. `get` reports a `.snowconfig` read error rather than "no setup", and
the dialog enables Save only once the selected repo's setup has loaded. Both channels are in
`redactedChannels`.

**Launch** resolves per row: a usable worktree opens (or focuses) its tab, the branch checked out in the
main worktree opens a tab on the repo root, and a park-mode workflow is **promoted first**. A launched
tab inherits the preset whose `cwd` lives inside that repo (shortest match), carrying `startupCommand`
and `presetName`; `openWorktree` takes that repo as an optional second argument.

**Launch all** is that loop, sequentially and to the end — no stopping at the first failure, no
rollback. Failures are collected and reported **once** in a single `FailureDialog`.

**The screen loads and watches only while it is showing.** `WorkflowManager` is mounted for the app's
life, so its `active` prop gates both the overview load and the `git:watch` registrations it puts on
worktrees nothing else has open — otherwise parallel agents' `git:changed` broadcasts each re-run the
whole overview for a hidden tab. Re-subscribing on activation reloads as a side effect; previous rows
stay rendered while that lands.

Every mutating action runs through the shared `useGitAction`, whose single `pending` disables every
button. `RemoveWorkflowDialog` and `StopWorkflowDialog` are shared with `WorkflowSelect` (the copy is
the load-bearing part), both on `GitDialog`. Shared vocabulary — `usable`, `staleTitle`, `parkedTitle`,
`parkedStay`, `stateSlug`, `parkedBadge`, `repoScope` — lives in `workflowText.ts`.
`RemoveWorkflowDialog` renders a **second, buttonless form** when `usable(entry)`, because
`workflow:unregister` refuses while the worktree is still linked. `stateLabel` returns prose, so
`WorkflowManager` slugs it through `stateSlug` before interpolating a class name.

## Session tabs

`App.tsx` owns the tab model: `sessions` (`{ id, cwd? }`), `activeId` (`number | 'home'`), and a
per-session `cwds` map fed by each session's bottom-terminal OSC 7. `Session` renders the agent (top) +
shell (bottom) pair; all sessions stay mounted and inactive ones are hidden with `display:none` so their
PTYs survive tab switches. `Terminal` takes an `active` prop and re-fits via `requestAnimationFrame`;
its fit/resize is guarded on a non-zero container size so a hidden (0×0) pane is never shrunk to
`FitAddon`'s minimum columns.

**Sessions own their tabs.** Every non-shell tab (`ChildTab`: browser, commit, diff, file) carries an
optional `owner`, the shell tab it hangs under. `openTab` takes it from the active tab (`ownerFor`: a
shell is its own owner, a child passes on its owner), `openFile` from `linksFrom`, and `snow browse`
from the calling terminal (`tabForTerminal`, with or without `--split`). An explicit `null` opens a
loose tab — the tab bar's **New browser tab**, a `snow browse` from an outside shell — and so does
opening from the home page or the workspace manager. `tabTree` (`tabTree.ts`) derives
segments → families → children: a family is a root tab plus the tabs it owns, and a tab whose owner
is gone is simply a root (`orderedTabs` is `flattenTree` of the tree, parent then children).
`closeSessions` closes every tab a closed session owns along with it. A family's children show inline
after it while the family is active; otherwise a `+N` badge toggles them. Right-click on a child offers
**Move out of session** (clears `owner`), the way to keep a tab past its session.

Tabs are **reorderable by dragging**, through `usePointerSort` — pointer events, not HTML5
drag-and-drop. The DOM declares the structure: `data-sort-list` on a container, `data-sort-item` on
its sortable children, `data-sort-grip` on what starts a drag, `data-sort-ignore` on buttons that
never do. Siblings slide aside live with transforms and the dragged item is clamped to its own list,
so there is no refused slot to land on: a family moves within its group, a child within its family,
and a group (by its handle) or ungrouped family along the top level. The drop commits through
`flushSync` after clearing the transforms, and the click that ends a drag is swallowed. `App.sortTabs`
maps the list back to a `SortList` and rewrites `tabs` with `sortTree`.

The pane stack is rendered from **`mountedTabs`** — `tabs` sorted by `id`, an order reordering cannot
disturb — not from `tabs`. Keyed reconciliation moves a reordered child with `insertBefore`, which
resets `.xterm-viewport`'s `scrollTop`, so every terminal would jump to the top of its scrollback on a
drag. Only the active pane is visible, so the stack's DOM order carries no meaning.

### Workspace tab groups

Root tabs group by **workspace**, not by repo: the key is the worktree root of the tab's directory, so
each linked worktree is its own group and the main checkout is another. The group's **color** is still
the repo's — `repoColor` over the repo's `common` root — so a repo's workspaces read as related while
staying separate. Children follow their owner and are never grouped on their own.

`useTabGroups` resolves `{ key, repo }` per distinct tab cwd with one `git:workspace` on that cwd
(the repo git itself resolves the cwd into, `null` for a non-repo parent — never a renderer path
comparison, which a case, junction or subst difference from git's spelling would break), cached by
cwd. It deliberately does not consult the active tab's discovered `repos`: discovery of a
directory inside a repo answers only that repo's root, so a worktree nested inside the main checkout
(`.claude/worktrees/…`) would match the outer repo and join its group. The cache is dropped on `git:reposChanged`; the effect keys on the joined cwd list
plus that epoch and reads the cache through a ref so it never re-runs on its own writes.

Grouping is **enforced, not merely drawn**: `regroupTabs` pulls every root of one workspace next to the
first of that workspace. It is a **derived** order (inside `tabTree`), not a `setTabs` correction, so
it cannot loop. Roots with **no** workspace keep their place.

The color is `repoColor(key, palette)` — an FNV hash of the normalized root into the **group
palette** from `useGroupPalette` (`themeGroupPalette`): the theme's optional `git.groups`, taken
verbatim, or else `git.lanes` plus the `syntax` colors with near-greys dropped. `git.lanes` alone is a
graph palette, often a rainbow whose red and green are the theme's danger and success, so a theme
whose lanes clash as tab tints sets `groups`. Hashing alone is not enough (with four repos in an
eight-color palette a collision is likelier than not), so the hash is the _preference_: `repoColor`
remembers what it handed out and gives a new repo the **free color furthest in OKLab from every color
in use**, walking from the hashed index. Distance rather than inequality is the test, because
hue-ordered palettes put the near-duplicate next door. Only once every palette color is taken does it
invent one, and only by shifting a palette color's lightness in ±0.08 steps across `lightnessRange` —
never its hue, which is what made earlier versions pick colors the theme never uses. A variant already
handed out is skipped, so a color repeats only once every step of every palette color is taken. The memo is a module singleton keyed on the
palette, so `TabBar`, `HomePage` and `WorkflowManager` read one assignment; a theme switch resets it.

### Multi-repo git view

The active tab can touch more than one repo — its base cwd plus each split pane's live cwd. `App` builds
`repoEntries` (`{ cwd, presetCwd, presetName }`, deduped by cwd), joins their cwds into a stable
`discoverKey`, and runs one `git:discover` per cwd, merging by `repo.path`. Keying the effect on the
serialized `discoverKey` rather than array identity is load-bearing — `repoEntries` gets a fresh
identity whenever `cwds` changes. `handleSessionCwd` narrows that at the source, returning the previous
map unchanged when the directory already matches. `discover` returns canonical worktree roots and
expands a non-repo parent into its child repos.

That one `repos` list is the single source of truth. It is passed straight to `GitPanel` (a **pure
renderer** that no longer discovers) **and** drives `actionRepos`, which re-associates each root with a
preset by finding the `repoEntries` entry whose cwd lives inside it. A parent-expanded child that no
pane owns falls back to **adopting** a preset whose own `cwd` lives inside that root; the fallback runs
only when the owner lookup fails, so a captured `presetName` always wins. `presetName` rides from the
shell tab and from each split `Pane`, which is what gives `presetIndexFor` a name to match.

There is deliberately **no** second worktree-root round-trip from the renderer — `discover` already
canonicalizes, so one discovery feeds both surfaces and they cannot drift.

The **Freeze** checkbox pins the git view: `App` holds `frozen` as `{ entries } | null` (the entries, so
preset association survives), and everything reads
`activeEntries = frozen ? frozen.entries : repoEntries`. Because both `repos` and `actionRepos` derive
from it, freezing pins the panel _and_ the action bar together. It pins the _directories_, not the
content — watchers keep running.

Clicking any `.actionbar-button` (but **not** the `.actionbar-freeze` toggle) hands focus back to the
active session's first terminal via one delegated `onClick` resolving the visible `.terminal-host` — the
same DOM-query approach `Session`'s vim binds use, so no ref is threaded into `ActionBar`.

#### Rediscovery (`git:watchRepos`)

A **different watcher from `git:watch`**: that one needs a `.git` to exist and reports content changes;
this one watches for the repo itself appearing or disappearing. It watches `cwd` non-recursively, plus
each immediate child directory (capped at `maxDiscoveryChildren`) when `cwd` is **not** itself in a repo
— the child watchers catch a `git init` inside a `~/projects` parent and are dropped once `cwd` becomes
a repo.

Only `rename` events are accepted: creating or deleting `.git` is always a `rename`, while `change`
fires for every write _inside_ it. On a repo cwd the filter narrows to `.git` itself; on a non-repo cwd
any `rename` is accepted, since a fresh clone has an arbitrary name and needs a watcher of its own.

Events are debounced and the handler broadcasts only when the discovered root list actually changes.
`discoverRepos` is a thin wrapper over `discoveryState`, which returns `{ root, repos }` — the watcher
needs `root` to decide whether to watch children. Registrations are refcounted per `(webContents, cwd)`,
and the async setup re-checks that its record is still live before attaching.

#### `git:changed` is not left to the filesystem alone

`fs.watch` is best-effort, so it is the **second** source of `git:changed`. `withRepoLock` fires the
watcher's own `notify()` for the repo it just unlocked, so every mutating handler announces itself when
it settles. Each watcher handle carries the `root` it covers (derived exactly like the lock key, so a
linked worktree and its main worktree notify each other); the broadcast still goes out under that
watcher's own cwd and debounce.

Without it a switch is only as reliable as the watcher: a `git:changed` landing mid-checkout reads the
pre-switch HEAD (reads deliberately don't take the repo lock), and `useLatestRun` can drop the stale
read but cannot conjure a fresh one. An errored watcher is re-armed (`maxWatchRetries`, `watchRetryMs`)
and notifies on the way down.

## Platform notes

### Windows taskbar identity

snow deliberately **does not** call `electronApp.setAppUserModelId`. The electron-vite scaffold ships
that line and it is tempting to restore with the real `appId` — don't, it breaks the taskbar icon on
scoop and `.zip` installs. Setting an AUMID makes Windows resolve the taskbar button through that id,
and when no shortcut declares the same id there is nothing to resolve to. Only the NSIS installer stamps
it onto shortcuts (scoop uses `WScript.Shell`, which cannot; a `.zip` has no shortcut). With no AUMID,
Windows falls back to the path-derived identity and takes the exe's embedded icon, which every
distribution shape has. Nothing in snow consumes an AUMID — Windows toast notifications would be the
thing that needs one.

### Windows long paths

Every git command carries `-c core.longpaths=true` on win32, via the `gitOptions` object both `gitFor`
and the scratch-index `simpleGit` pass to their constructor. Without it Git for Windows refuses any path
over 260 characters. **Worktree workflows hit it first** because promotion shifts every path outward by
`len('-worktrees') + 1 + len(branch)`, so a repo comfortably under the limit at its own root can cross
it purely by being promoted.

The flag lifts the **total path** limit, not Windows' 255-character limit on a single path _component_ —
distinguishable by git's wording: `Filename too long` (total, fixed by the flag) versus
`Invalid argument` (single name, unfixable).

It belongs on `gitFor` rather than the `worktree add` call, because the whole family of write paths hits
it — the park push, the promotion restore, `worktree remove --force`. snow does **not** write
`core.longpaths` into the user's config; `-c` is per invocation.

## node-pty (native module) constraints

`node-pty` is native and must **not** be bundled:

- `electron.vite.config.ts` externalizes it via `externalizeDepsPlugin` in the `main` config.
- `electron-builder.yml` lists `**/node_modules/node-pty/**` under `asarUnpack`.
- It ships N-API prebuilds, so no native rebuild is needed across Node/Electron versions.

The default shell is `powershell.exe` on Windows, `$SHELL` (or `/bin/bash`) elsewhere —
`defaultShell()` in `pty.ts`.

## Conventions

- **Do not write comments.** Let the code speak for itself.
- Do not vertically align text with uneven spacing.
- `@renderer` maps to `src/renderer/src/` (see `electron.vite.config.ts`, `tsconfig.web.json`).
- Renderer terminal font is **Hack Nerd Font Mono**, bundled in `src/renderer/src/assets/fonts/` and
  declared with `font-display: block` in `assets/fonts.css`. Because `block` hides glyphs until the
  weight loads, `main.tsx` awaits **only the regular weight** before mounting `App`, then loads the
  other three in the background and dispatches `snow:fonts-ready`; `Terminal.tsx` listens and refits so
  xterm re-measures against real glyph metrics.

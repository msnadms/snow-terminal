import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { browseUrl, cmdShimText, loggedUrl, pullRequestDir, shQuote } from '../src/main/cli'

describe('pullRequestDir', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-cli-'))

  it('targets the calling directory when bare', () => {
    expect(pullRequestDir(['pr'], cwd)).toBe(cwd)
  })

  it('resolves a folder argument against the calling directory', () => {
    expect(pullRequestDir(['pr', 'sub'], cwd)).toBe(path.join(cwd, 'sub'))
  })

  it('ignores other verbs', () => {
    expect(pullRequestDir(['browse', 'https://example.com'], cwd)).toBeNull()
    expect(pullRequestDir([], cwd)).toBeNull()
  })

  it('leaves a bare pr to a folder of that name', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-cli-'))
    fs.mkdirSync(path.join(parent, 'pr'))
    expect(pullRequestDir(['pr'], parent)).toBeNull()
  })
})

describe('browseUrl', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    ['http://localhost:5173/app?a=1&b=2', 'http://localhost:5173/app?a=1&b=2']
  ])('accepts %s', (raw, expected) => {
    expect(browseUrl(raw)).toBe(expected)
  })

  it.each(['example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'slack://open', ''])(
    'refuses %s',
    (raw) => {
      expect(browseUrl(raw)).toBeNull()
    }
  )
})

describe('loggedUrl', () => {
  it('drops the query and fragment', () => {
    expect(loggedUrl('https://app.example.com/callback?code=secret&state=x#frag')).toBe(
      'https://app.example.com/callback'
    )
  })

  it.each([
    ['localhost:5173/app?token=x', 'localhost:5173/app'],
    ['file:///etc/passwd', 'file:///etc/passwd']
  ])('keeps a refused argument up to its query: %s', (raw, expected) => {
    expect(loggedUrl(raw)).toBe(expected)
  })
})

describe('shQuote', () => {
  it.each([
    ['C:/Program Files/snow/snow.exe', `'C:/Program Files/snow/snow.exe'`],
    ['/home/a$b/`x`/snow', `'/home/a$b/\`x\`/snow'`],
    [`/opt/it's/snow`, `'/opt/it'\\''s/snow'`]
  ])('quotes %s', (raw, expected) => {
    expect(shQuote(raw)).toBe(expected)
  })
})

describe('cmdShimText', () => {
  it('returns the launch errorlevel', () => {
    expect(cmdShimText('"C:\\snow\\snow.exe"')).toBe(
      '@echo off\r\nstart "" "C:\\snow\\snow.exe" %*\r\nexit /b %errorlevel%\r\n'
    )
  })
})

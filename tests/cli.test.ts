import { describe, expect, it } from 'vitest'
import { browseUrl, cliOutput, cmdEcho, cmdShimText, loggedUrl, shQuote } from '../src/main/cli'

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

describe('cliOutput', () => {
  it.each(['--version', '-v'])('prints the version for %s', (flag) => {
    expect(cliOutput(['snow', flag], '1.2.3')).toBe('snow 1.2.3\n')
  })

  it.each(['--help', '-h'])('prints usage for %s', (flag) => {
    expect(cliOutput(['snow', flag], '1.2.3')).toMatch(/^Usage:\n[\s\S]*snow --version/)
  })

  it('prefers help when both are given', () => {
    expect(cliOutput(['snow', '--version', '--help'], '1.2.3')).toMatch(/^Usage:/)
  })

  it.each([[['snow']], [['snow', '.']], [['snow', 'browse', 'https://example.com', '--split']]])(
    'prints nothing for %j',
    (argv) => {
      expect(cliOutput(argv, '1.2.3')).toBeNull()
    }
  )

  it('ignores the executable itself', () => {
    expect(cliOutput(['--version'], '1.2.3')).toBeNull()
  })
})

describe('cmdShimText', () => {
  const text = cmdShimText('"C:\\snow\\snow.exe"', '1.2.3')

  it('matches flags as whole tokens of the raw argument string', () => {
    expect(text).toContain('set "snowargs= %* "')
    expect(text).toContain('if not "!snowargs: -v =!"=="!snowargs!" set "snowflag=version"')
    expect(text).toContain('if not "!snowargs: --help =!"=="!snowargs!" set "snowflag=help"')
    expect(text).not.toMatch(/for %%|%~1/)
  })

  it('tests help after version so help wins', () => {
    expect(text.indexOf('snowflag=help')).toBeGreaterThan(text.lastIndexOf('snowflag=version'))
  })

  it('returns the launch errorlevel', () => {
    expect(text).toContain('start "" "C:\\snow\\snow.exe" %*\r\nexit /b %errorlevel%\r\n')
  })
})

describe('cmdEcho', () => {
  it('escapes cmd metacharacters', () => {
    expect(cmdEcho('snow browse <url> [--split] (a|b) & 50%')).toBe(
      'echo(snow browse ^<url^> [--split] ^(a^|b^) ^& 50%%'
    )
  })
})

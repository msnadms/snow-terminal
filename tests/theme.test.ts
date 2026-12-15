import { describe, expect, it } from 'vitest'
import { validateTheme } from '../src/main/theme'

const groupsError = 'git.groups is not a list of hex colors'

describe('validateTheme git.groups', () => {
  it('accepts a theme without groups', () => {
    const { errors, missing } = validateTheme({ ui: {}, git: {}, syntax: {} })
    expect(errors).not.toContain(groupsError)
    expect(missing).not.toContain('git.groups')
  })

  it('accepts a list of hex colors', () => {
    const { errors } = validateTheme({
      ui: {},
      git: { groups: ['#7ea5c8', '#9d8dce'] },
      syntax: {}
    })
    expect(errors).not.toContain(groupsError)
  })

  it.each([[[]], [['#7ea5c8', 'blue']], ['#7ea5c8']])('refuses %j', (groups) => {
    expect(validateTheme({ ui: {}, git: { groups }, syntax: {} }).errors).toContain(groupsError)
  })
})

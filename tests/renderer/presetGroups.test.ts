import { describe, expect, it } from 'vitest'
import { groupedPresets, groupPresets } from '@renderer/presetGroups'
import type { ProjectShape } from '@renderer/projectIcons'
import type { Preset } from '@renderer/useSnowconfig'

const repoShape = (common: string): ProjectShape => ({
  repo: { path: common, name: common, common, kind: 'react' },
  children: [],
  kind: 'react'
})

const multiShape: ProjectShape = {
  repo: null,
  children: [{ path: '/p/a', name: 'a', common: '/p/a', kind: 'go' }],
  kind: null
}

const preset = (name: string, cwd: string, extra: Partial<Preset> = {}): Preset => ({
  name,
  cwd,
  ...extra
})

describe('groupPresets', () => {
  const presets = [
    preset('folder', '/notes'),
    preset('api', '/r/api'),
    preset('web', '/r/web'),
    preset('api-tests', '/r/api/tests'),
    preset('all', '/p'),
    preset('helper', '/r/api', { hidden: true })
  ]
  const shapes: Record<string, ProjectShape> = {
    '/notes': { repo: null, children: [], kind: null },
    '/r/api': repoShape('/r/api'),
    '/r/api/tests': repoShape('/R/API/'),
    '/r/web': repoShape('/r/web'),
    '/p': multiShape
  }

  it('puts multi-repo first, repo groups in first-seen order, folders last', () => {
    const groups = groupPresets(presets, shapes, true)
    expect(groups.map((g) => g.key)).toEqual(['multi', '/r/api', '/r/web', 'other'])
    expect(groups[1].entries.map((e) => e.index)).toEqual([1, 3])
  })

  it('drops hidden presets and orders digits by group', () => {
    const names = groupedPresets(groupPresets(presets, shapes, true)).map((p) => p.name)
    expect(names).toEqual(['all', 'api', 'api-tests', 'web', 'folder'])
  })

  it('folds case only on Windows', () => {
    const cased = [preset('upper', '/src/App'), preset('lower', '/src/app')]
    const caseShapes = { '/src/App': repoShape('/src/App'), '/src/app': repoShape('/src/app') }
    expect(groupPresets(cased, caseShapes, false).map((g) => g.key)).toEqual([
      '/src/App',
      '/src/app'
    ])
    expect(groupPresets(cased, caseShapes, true).map((g) => g.key)).toEqual(['/src/app'])
  })

  it('merges the project kinds of a preset and its splits', () => {
    const split = [
      preset('api', '/r/api', { splits: ['go', 'web', 'gone'] }),
      preset('go', '/p', { hidden: true }),
      preset('web', '/r/web')
    ]
    const [entry] = groupPresets(split, shapes, false)[0].entries
    expect(entry.icons.map((icon) => [icon.label, icon.repos])).toEqual([
      ['React', ['api', 'web']],
      ['Go', ['a']]
    ])
  })

  it('leaves plain-folder splits out of the icons', () => {
    const split = [
      preset('api', '/r/api', { splits: ['folder'] }),
      preset('folder', '/notes', { hidden: true })
    ]
    const [entry] = groupPresets(split, shapes, false)[0].entries
    expect(entry.icons.map((icon) => icon.label)).toEqual(['React'])
  })

  it('treats presets still loading as folders', () => {
    const groups = groupPresets([preset('api', '/r/api')], {}, false)
    expect(groups.map((g) => g.kind)).toEqual(['other'])
  })
})

import { describe, expect, it } from 'vitest'
import { defaultFileIcon, fileIcon } from '../../src/renderer/src/fileIcons'

const glyph = (name: string): number | undefined => fileIcon(name).glyph.codePointAt(0)

describe('fileIcon', () => {
  it('maps extensions case-insensitively', () => {
    expect(glyph('App.tsx')).toBe(0xe7ba)
    expect(glyph('index.TS')).toBe(0xe628)
    expect(glyph('types.d.ts')).toBe(0xe628)
  })

  it('prefers whole names and prefixes over the extension', () => {
    expect(glyph('package.json')).toBe(0xe616)
    expect(glyph('tsconfig.node.json')).toBe(0xe69d)
    expect(glyph('Dockerfile')).toBe(0xe650)
    expect(glyph('.gitignore')).toBe(0xe65d)
  })

  it('falls back to the generic file glyph', () => {
    expect(fileIcon('notes.unknownext')).toBe(defaultFileIcon)
    expect(fileIcon('README')).toBe(defaultFileIcon)
    expect(fileIcon('.ts')).toBe(defaultFileIcon)
  })
})

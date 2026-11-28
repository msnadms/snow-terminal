import { describe, expect, it } from 'vitest'
import { definitionTarget, groupHits, wordAt, wordParts, type NavHit } from '@renderer/codeNav'

function kinds(word: string, lines: string[]): string[] {
  const hits = lines.map((text, i) => ({ path: 'a.ts', line: i + 1, text }))
  const groups = groupHits(hits, word, 'a.ts')
  return hits.map((hit) =>
    groups.definition.includes(hit)
      ? 'definition'
      : groups.implementation.includes(hit)
        ? 'implementation'
        : 'reference'
  )
}

describe('wordAt', () => {
  it('finds the identifier around an offset', () => {
    expect(wordAt('const fooBar = 1', 8)).toEqual({ word: 'fooBar', start: 6, end: 12 })
  })

  it('takes the word ending at the offset', () => {
    expect(wordAt('foo(bar)', 3)?.word).toBe('foo')
  })

  it('accepts $ and unicode letters', () => {
    expect(wordAt('$el.été', 1)?.word).toBe('$el')
    expect(wordAt('$el.été', 5)?.word).toBe('été')
  })

  it('refuses punctuation, whitespace and numbers', () => {
    expect(wordAt('a + b', 2)).toBeNull()
    expect(wordAt('x = 42', 5)).toBeNull()
  })

  it('refuses a word with no letter', () => {
    expect(wordAt('`${x}`', 1)).toBeNull()
    expect(wordAt('$1', 0)).toBeNull()
  })
})

describe('groupHits', () => {
  it('recognizes declarations across languages', () => {
    expect(
      kinds('foo', [
        'export function foo(a: number): string {',
        'export const foo = (a) => a',
        'class foo extends Base {',
        'interface foo {',
        'type foo = string',
        'def foo(self):',
        'fn foo() -> u8 {',
        'func (s *Server) foo(ctx context.Context) error {',
        '  async foo(a: string): Promise<void> {',
        '  foo = () => {',
        '  foo: (a) => a,',
        'public static int foo(int a) {',
        'foo := make([]int, 0)',
        '#define foo 1'
      ])
    ).toEqual(Array(14).fill('definition'))
  })

  it('treats calls, imports and comments as references', () => {
    expect(
      kinds('foo', [
        'return foo(a)',
        'const x = foo(a)',
        "import { foo } from './foo'",
        '// function foo is old',
        '  foo(a)',
        '  foo(() => {',
        'if (foo(a)) {',
        'await foo(a)'
      ])
    ).toEqual(Array(8).fill('reference'))
  })

  it('finds implementations', () => {
    expect(
      kinds('Shape', [
        'class Circle implements Shape {',
        'export class Square extends Shape {',
        'impl Shape for Circle {',
        'public class Circle : Shape',
        'class Circle(Shape):'
      ])
    ).toEqual(Array(5).fill('implementation'))
  })

  it('orders the current file first, then nearby folders', () => {
    const hits: NavHit[] = [
      { path: 'z/far.ts', line: 1, text: 'foo()' },
      { path: 'src/a/near.ts', line: 3, text: 'foo()' },
      { path: 'src/a/self.ts', line: 9, text: 'foo()' },
      { path: 'src/a/near.ts', line: 1, text: 'foo()' }
    ]
    expect(
      groupHits(hits, 'foo', 'src/a/self.ts').reference.map((h) => `${h.path}:${h.line}`)
    ).toEqual(['src/a/self.ts:9', 'src/a/near.ts:1', 'src/a/near.ts:3', 'z/far.ts:1'])
  })
})

describe('definitionTarget', () => {
  const def = (path: string, line: number): NavHit => ({ path, line, text: 'function foo() {' })
  const groups = (definition: NavHit[]): ReturnType<typeof groupHits> => ({
    definition,
    implementation: [],
    reference: []
  })

  it('jumps to a single definition', () => {
    expect(definitionTarget(groups([def('b.ts', 4)]), 'a.ts', 1)).toEqual(def('b.ts', 4))
  })

  it('reports clicking the definition itself', () => {
    expect(definitionTarget(groups([def('a.ts', 1)]), 'a.ts', 1)).toBe('self')
  })

  it('lists several candidates', () => {
    expect(definitionTarget(groups([def('b.ts', 4), def('c.ts', 2)]), 'a.ts', 1)).toBeNull()
  })

  it('never answers self without a working-tree line', () => {
    expect(definitionTarget(groups([def('a.ts', 1)]), 'a.ts')).toEqual(def('a.ts', 1))
  })
})

describe('wordParts', () => {
  it('marks whole-word matches only', () => {
    expect(wordParts('foo(fooBar, foo)', 'foo')).toEqual([
      { text: 'foo', match: true },
      { text: '(fooBar, ', match: false },
      { text: 'foo', match: true },
      { text: ')', match: false }
    ])
  })
})

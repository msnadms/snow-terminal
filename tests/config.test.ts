import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { stampGate } from '../src/main/config'

let scratch = ''

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-config-test-'))
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('stampGate', () => {
  it('ignores an event for a primed file that has not been written', () => {
    const file = path.join(scratch, 'primed.json')
    fs.writeFileSync(file, '{}')
    const changed = stampGate([file])
    fs.readFileSync(file)
    expect(changed(file)).toBe(false)
  })

  it('passes a write, then ignores a repeat of the same stamp', () => {
    const file = path.join(scratch, 'written.json')
    fs.writeFileSync(file, '{}')
    const changed = stampGate([file])
    fs.writeFileSync(file, '{"a":1}')
    expect(changed(file)).toBe(true)
    expect(changed(file)).toBe(false)
  })

  it('passes a same-size edit that keeps the mtime', () => {
    const file = path.join(scratch, 'same-stamp.json')
    fs.writeFileSync(file, '{"a":1}')
    const { atime, mtime } = fs.statSync(file)
    const changed = stampGate([file])
    fs.writeFileSync(file, '{"a":2}')
    fs.utimesSync(file, atime, mtime)
    expect(changed(file)).toBe(true)
    expect(changed(file)).toBe(false)
  })

  it('passes a deletion and a file it never saw', () => {
    const file = path.join(scratch, 'deleted.json')
    fs.writeFileSync(file, '{}')
    const changed = stampGate([file])
    fs.rmSync(file)
    expect(changed(file)).toBe(true)
    expect(changed(path.join(scratch, 'new.json'))).toBe(true)
  })
})

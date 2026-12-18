export interface BoundedCache<T> {
  get(key: string): T | undefined
  set(key: string, value: T): T
  delete(key: string): void
  clear(): void
}

export function boundedCache<T>(limit: number): BoundedCache<T> {
  const entries = new Map<string, T>()
  return {
    get: (key) => entries.get(key),
    delete: (key) => {
      entries.delete(key)
    },
    clear: () => entries.clear(),
    set: (key, value) => {
      entries.set(key, value)
      while (entries.size > limit) {
        const oldest = entries.keys().next()
        if (oldest.done) break
        entries.delete(oldest.value)
      }
      return value
    }
  }
}

import { describe, expect, it } from 'vitest'
import { ShortTtlCache } from '../src/server/runtime/short-cache.js'

describe('ShortTtlCache', () => {
  it('caches values for the TTL and refreshes after expiry', async () => {
    let clock = 1_000
    const cache = new ShortTtlCache({ now: () => clock })
    let calls = 0
    const loader = async () => {
      calls += 1
      return { value: calls }
    }
    expect(await cache.getOrSet('k', 5_000, loader)).toEqual({ value: 1 })
    expect(await cache.getOrSet('k', 5_000, loader)).toEqual({ value: 1 })
    expect(calls).toBe(1)
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 1, size: 1 })
    clock += 4_999
    expect(await cache.getOrSet('k', 5_000, loader)).toEqual({ value: 1 })
    clock += 1
    expect(await cache.getOrSet('k', 5_000, loader)).toEqual({ value: 2 })
    expect(calls).toBe(2)
  })

  it('deduplicates concurrent in-flight loads and evicts oldest entries', async () => {
    const clock = 0
    const cache = new ShortTtlCache({ now: () => clock, maxEntries: 2 })
    let release: (value: string) => void = () => undefined
    let calls = 0
    const pending = new Promise<string>((resolve) => {
      release = resolve
    })
    const loader = () => {
      calls += 1
      return pending
    }
    const first = cache.getOrSet('same', 10_000, loader)
    const second = cache.getOrSet('same', 10_000, loader)
    release('done')
    expect(await Promise.all([first, second])).toEqual(['done', 'done'])
    expect(calls).toBe(1)
    await cache.getOrSet('a', 10_000, async () => 'a')
    await cache.getOrSet('b', 10_000, async () => 'b')
    expect(cache.size).toBe(2)
    cache.clear()
    expect(cache.size).toBe(0)
    expect(await cache.getOrSet('zero', 0, async () => 'uncached')).toBe('uncached')
    expect(await cache.getOrSet('zero', 0, async () => 'uncached-2')).toBe('uncached-2')
    expect(cache.size).toBe(0)
  })
})

import type { ConfigSnapshot } from '@nexmux/nm-core'
import type { SnapshotSource } from './snapshot-manager.js'

export interface HttpSnapshotSourceOptions {
  /** Console base URL, e.g. `http://127.0.0.1:8082`. */
  baseUrl: string
  /** Static service token or async provider (for rotation). */
  token?: string | (() => Promise<string> | string)
  /** Injectable fetch for tests; defaults to global fetch. */
  fetcher?: typeof fetch
  timeoutMs?: number
}

/** Fetches `/api/internal/config/snapshot` with ETag revalidation and keeps the last body. */
export class HttpSnapshotSource implements SnapshotSource {
  private etag: string | undefined
  private cached: ConfigSnapshot | undefined

  constructor(private readonly options: HttpSnapshotSourceOptions) {}

  peek(): ConfigSnapshot | undefined {
    return this.cached
  }

  async get(): Promise<ConfigSnapshot> {
    const fetcher = this.options.fetcher ?? fetch
    const token =
      typeof this.options.token === 'function' ? await this.options.token() : this.options.token
    const headers: Record<string, string> = { accept: 'application/json' }
    if (token !== undefined && token !== '') headers.authorization = `Bearer ${token}`
    if (this.etag !== undefined) headers['if-none-match'] = `"${this.etag}"`
    const controller = new AbortController()
    const timeoutMs = this.options.timeoutMs ?? 10_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const response = await fetcher(`${this.options.baseUrl.replace(/\/+$/, '')}/api/internal/config/snapshot`, {
        method: 'GET',
        headers,
        signal: controller.signal
      })
      if (response.status === 304 && this.cached !== undefined) return this.cached
      if (!response.ok) {
        throw new Error(`Snapshot request failed with HTTP ${response.status}`)
      }
      const body = (await response.json()) as ConfigSnapshot
      if (!body || typeof body.snapshotHash !== 'string' || body.snapshotHash === '') {
        throw new Error('Snapshot response is missing snapshotHash')
      }
      const etag = response.headers.get('etag')
      this.etag = etag ? etag.replace(/^"|"$/g, '') : body.snapshotHash
      this.cached = body
      return body
    } finally {
      clearTimeout(timer)
    }
  }
}

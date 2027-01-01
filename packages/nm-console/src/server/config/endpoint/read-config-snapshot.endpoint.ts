import type { Context } from 'cordis'
import type { ApiRegistry, RouteRequest } from '@comlino/service'
import { NEXMUX_RESOURCE_CODES } from '../../resources.js'
import type { ConsoleRuntime } from '../../runtime/console-runtime.js'

function etagOf(headers: RouteRequest['headers'], name: string): string | undefined {
  const raw = headers[name.toLowerCase()]
  if (Array.isArray(raw)) return raw[0]
  return raw
}

function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false
  return header
    .split(',')
    .map((value) => value.trim())
    .some((value) => value === etag || value === '*')
}

/** Internal config snapshot endpoint: ETag conditional GET with atomic in-memory cache. */
export function registerReadConfigSnapshotEndpoint(context: Context, runtime: ConsoleRuntime): void {
  const api = context.get('api') as ApiRegistry
  api.register({
    id: 'nexmux.console.internal.read-config-snapshot',
    method: 'GET',
    path: '/api/internal/config/snapshot',
    summary: 'Read the current content-hashed config snapshot',
    tags: ['nexmux-console', 'internal'],
    access: { type: 'internal', resource: NEXMUX_RESOURCE_CODES.internalRead },
    dataScope: { require: 'none', reason: 'Nexmux platform global config snapshot' },
    responseMode: 'native',
    schema: {},
    handler: async (request) => {
      const snapshot = await runtime.snapshotCache.get()
      const etag = `"${snapshot.snapshotHash}"`
      if (matchesEtag(etagOf(request.headers, 'if-none-match'), etag)) {
        return { statusCode: 304, headers: { ETag: etag }, body: undefined }
      }
      return {
        statusCode: 200,
        headers: { ETag: etag, 'content-type': 'application/json; charset=utf-8' },
        body: snapshot
      }
    }
  })
}

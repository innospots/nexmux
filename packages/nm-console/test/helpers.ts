import type { Context } from 'cordis'
import type { RouteDefinition } from '@comlino/service'

export interface RegisteredRoute {
  definition: RouteDefinition
}

/** Minimal ApiRegistry test double capturing route declarations. */
export class TestApiRegistry {
  readonly routes = new Map<string, RouteDefinition>()

  register(definition: RouteDefinition): void {
    const key = `${definition.method} ${definition.path}`
    if (this.routes.has(key)) throw new Error(`Duplicate route ${key}`)
    this.routes.set(key, definition)
  }

  find(id: string): RouteDefinition | undefined {
    return [...this.routes.values()].find((route) => route.id === id)
  }

  match(method: string, path: string): RouteDefinition | undefined {
    const parts = path.split('?')[0]!.split('/')
    for (const route of this.routes.values()) {
      if (route.method !== method.toUpperCase()) continue
      const pattern = route.path.split('/')
      if (pattern.length !== parts.length) continue
      if (pattern.every((segment, index) => segment.startsWith(':') || segment === parts[index])) return route
    }
    return undefined
  }
}

export function createTestContext(api: TestApiRegistry): Context {
  return {
    get: (key: string) => (key === 'api' ? api : undefined)
  } as unknown as Context
}

export interface InvokeInput {
  method: string
  path: string
  query?: Record<string, unknown>
  body?: unknown
  headers?: Record<string, string>
  actorId?: string
  authorization?: unknown
}

export async function invoke(api: TestApiRegistry, input: InvokeInput): Promise<{ status: number; result: unknown }> {
  const route = api.match(input.method, input.path)
  if (!route) throw new Error(`Route not found: ${input.method} ${input.path}`)
  const [pathOnly] = input.path.split('?')
  const parts = pathOnly!.split('/')
  const pattern = route.path.split('/')
  const params: Record<string, string> = {}
  pattern.forEach((segment, index) => {
    if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[index] ?? '')
  })
  const handler = route.handler as (request: unknown) => unknown
  const actorId = input.actorId ?? 'test-admin'
  const result = await handler({
    params,
    query: input.query ?? {},
    body: input.body,
    headers: input.headers ?? {},
    authorization: input.authorization ?? { actor: { id: actorId, kind: 'user' }, scope: { type: 'system' } },
    context: { requestId: 'test', traceId: 'test', principal: { id: actorId, kind: 'user' }, scope: { type: 'system' }, locale: 'zh-CN', timezone: 'UTC' }
  })
  return { status: route.responseMode === 'native' ? 200 : 200, result }
}

import type { Context } from 'cordis'
import type { DatabaseService } from '@comlino/core/database'
import type { ComlinoComponentDefinition } from '@comlino/core/runtime'
import type { ApiRegistry } from '@comlino/service'

/** System routes owned by the Nexmux shell: liveness and DB-backed readiness. */
export function shellSystemRoutesComponent(): ComlinoComponentDefinition {
  return {
    id: 'nexmux.shell.system-routes',
    inject: ['api', 'database'],
    apply(ctx: Context) {
      const api = ctx.get('api') as ApiRegistry
      const db = ctx.get('database') as DatabaseService

      api.registerSystem({
        id: 'nexmux.system.healthz',
        method: 'GET',
        path: '/healthz',
        access: { type: 'public' },
        responseMode: 'native',
        handler: () => ({ statusCode: 200, body: { status: 'ok' } })
      })

      api.registerSystem({
        id: 'nexmux.system.readyz',
        method: 'GET',
        path: '/readyz',
        access: { type: 'public' },
        responseMode: 'native',
        handler: async () => {
          const database = await db.checkConnection()
          return {
            statusCode: database ? 200 : 503,
            body: { status: database ? 'ready' : 'not_ready', checks: { database } }
          }
        }
      })
      return undefined
    }
  }
}

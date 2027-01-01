import type { Context } from 'cordis'
import type { DatabaseService } from '@comlino/core/database'
import { ConfigSnapshotBuilder } from './settings/service/config-snapshot.builder.js'

export interface CoreComponentService {
  snapshotBuilder: ConfigSnapshotBuilder
}

declare module 'cordis' {
  interface Context {
    'nexmux.core': CoreComponentService
  }
}

/** Core Cordis component: exposes domain infrastructure on the shared database. */
export default function component(ctx: Context): () => void {
  const db = ctx.get('database') as DatabaseService
  const service: CoreComponentService = {
    snapshotBuilder: new ConfigSnapshotBuilder(db)
  }
  ctx.provide('nexmux.core', service)
  return () => undefined
}

component.inject = ['database']

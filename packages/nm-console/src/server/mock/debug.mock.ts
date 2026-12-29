import type { ModelInvokeDebugResult } from '../debug/domain/vo/debug.vo.js'
import {
  buildClientStreamMeta,
  buildModelStreamMeta,
  invokeClient,
  invokeModel,
  type DebugOutcome
} from '../debug/mapper/debug.mapper.js'
import type { MockStore } from './store.js'

export interface SseChunk {
  id?: string
  event?: string
  data: unknown
}

export function modelInvoke(store: MockStore, rawBody: unknown): ModelInvokeDebugResult {
  return invokeModel(store, rawBody).result
}

export function clientInvoke(store: MockStore, rawBody: unknown): ModelInvokeDebugResult | import('../debug/domain/vo/debug.vo.js').ClientInvokeDebugResult {
  const outcome = invokeClient(store, rawBody)
  return outcome.clientResult ?? outcome.result
}

function chunkText(text: string, size = 12): string[] {
  const chunks: string[] = []
  for (let index = 0; index < text.length; index += size) {
    chunks.push(text.slice(index, index + size))
  }
  return chunks.length > 0 ? chunks : ['']
}

async function* streamFromOutcome(
  store: MockStore,
  outcome: DebugOutcome,
  meta: ReturnType<typeof buildModelStreamMeta>
): AsyncGenerator<SseChunk> {
  store.assertOpen()
  if (!outcome.ok) {
    yield {
      event: 'debug-error',
      data: JSON.stringify({
        requestId: outcome.result.requestId,
        status: outcome.result.status,
        message: outcome.message ?? outcome.result.reply
      })
    }
    yield { data: '[DONE]' }
    return
  }
  for (const chunk of chunkText(outcome.result.reply)) {
    yield {
      data: JSON.stringify({ choices: [{ index: 0, delta: { content: chunk } }] })
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 8))
  }
  yield { event: 'debug-meta', data: JSON.stringify(meta) }
  yield { data: '[DONE]' }
}

export function streamModelInvoke(store: MockStore, rawBody: unknown): AsyncGenerator<SseChunk> {
  const outcome = invokeModel(store, rawBody)
  const meta = buildModelStreamMeta(store, outcome, rawBody)
  return streamFromOutcome(store, outcome, meta)
}

export function streamClientInvoke(store: MockStore, rawBody: unknown): AsyncGenerator<SseChunk> {
  const outcome = invokeClient(store, rawBody)
  const meta = buildClientStreamMeta(outcome, rawBody)
  return streamFromOutcome(store, outcome, meta)
}

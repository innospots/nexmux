import { createParser } from 'eventsource-parser'

export interface SseMessage {
  event?: string
  data: string
}

/**
 * Parse an upstream SSE byte stream into messages using eventsource-parser.
 * Yields events in order and stops cleanly on stream end.
 */
export async function* parseSseStream(
  stream: AsyncIterable<Uint8Array | string>,
  signal?: AbortSignal
): AsyncGenerator<SseMessage> {
  const queue: SseMessage[] = []
  const parser = createParser({
    onEvent: (event) => {
      queue.push({
        ...(event.event !== undefined ? { event: event.event } : {}),
        data: event.data
      })
    }
  })
  const decoder = new TextDecoder()
  for await (const chunk of stream) {
    if (signal?.aborted === true) break
    parser.feed(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true }))
    while (queue.length > 0) {
      yield queue.shift()!
    }
  }
}

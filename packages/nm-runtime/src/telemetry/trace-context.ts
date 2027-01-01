import { randomBytes } from 'node:crypto'

export interface TraceContext {
  traceId: string
  spanId: string
  parentSpanId: string | null
  sampled: boolean
  traceparent: string
  generated: boolean
}

const TRACEPARENT_PATTERN = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/
const ZERO_TRACE = '0'.repeat(32)
const ZERO_SPAN = '0'.repeat(16)

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(direct)) return direct[0]
  if (typeof direct === 'string') return direct
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    return Array.isArray(value) ? value[0] : value
  }
  return undefined
}

/** Parse a W3C traceparent header (version 00, non-zero trace/span ids). */
export function parseTraceparent(header: string | undefined | null): { traceId: string; parentSpanId: string; sampled: boolean; traceparent: string } | null {
  if (typeof header !== 'string') return null
  const value = header.trim().toLowerCase()
  const match = TRACEPARENT_PATTERN.exec(value)
  if (match === null) return null
  const [, version, traceId, parentSpanId, flags] = match
  if (version !== '00' || traceId === ZERO_TRACE || parentSpanId === ZERO_SPAN) return null
  const flagByte = Number.parseInt(flags!, 16)
  return { traceId: traceId!, parentSpanId: parentSpanId!, sampled: (flagByte & 1) === 1, traceparent: value }
}

/** Resolve inbound W3C trace context or generate a compatible one. */
export function resolveTraceContext(headers: Record<string, string | string[] | undefined>): TraceContext {
  const parsed = parseTraceparent(headerValue(headers, 'traceparent'))
  const spanId = randomBytes(8).toString('hex')
  if (parsed !== null) {
    return {
      traceId: parsed.traceId,
      spanId,
      parentSpanId: parsed.parentSpanId,
      sampled: parsed.sampled,
      traceparent: `00-${parsed.traceId}-${spanId}-${parsed.sampled ? '01' : '00'}`,
      generated: false
    }
  }
  const traceId = randomBytes(16).toString('hex')
  return {
    traceId,
    spanId,
    parentSpanId: null,
    sampled: true,
    traceparent: `00-${traceId}-${spanId}-01`,
    generated: true
  }
}

/** Build a traceparent for an outbound child span (same trace, new span id). */
export function childTraceparent(trace: TraceContext): string {
  const childSpan = randomBytes(8).toString('hex')
  return `00-${trace.traceId}-${childSpan}-${trace.sampled ? '01' : '00'}`
}

import { Decimal } from 'decimal.js'
import type { PriceTier, PriceTimeRule } from '../domain/model/price-book.model.js'

const TOKENS_PER_MILLION = new Decimal(1_000_000)
const DAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const

export interface PriceCalculationInput {
  tiers: PriceTier[]
  timeRules?: PriceTimeRule[]
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  at?: Date
  timezone?: string
}

export interface PriceCalculationResult {
  amount: string
  currencyScale: number
  tierIndex: number
  timeMultiplier: string
  breakdown: {
    input: string
    output: string
    cacheRead: string
    cacheWrite: string
  }
}

/** Deterministic Decimal.js pricing calculation (USD-like per-million-token prices). */
export function calculatePrice(input: PriceCalculationInput): PriceCalculationResult | null {
  if (input.tiers.length === 0) return null
  const tierIndex = resolveTierIndex(input.tiers, input.inputTokens)
  const tier = input.tiers[tierIndex]!
  const inputAmount = perMillion(tier.input, input.inputTokens)
  const outputAmount = perMillion(tier.output, input.outputTokens)
  const cacheReadAmount = perMillion(tier.cacheRead ?? '0', input.cacheReadTokens ?? 0)
  const cacheWriteAmount = perMillion(tier.cacheWrite ?? '0', input.cacheWriteTokens ?? 0)
  const timeMultiplier = resolveTimeMultiplier(input.timeRules ?? [], input.at ?? new Date(), input.timezone ?? 'UTC')
  const subtotal = inputAmount.plus(outputAmount).plus(cacheReadAmount).plus(cacheWriteAmount)
  const amount = subtotal.mul(timeMultiplier).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
    .toFixed(8)
  return {
    amount: amount,
    currencyScale: 8,
    tierIndex,
    timeMultiplier: timeMultiplier.toString(),
    breakdown: {
      input: inputAmount.toFixed(),
      output: outputAmount.toFixed(),
      cacheRead: cacheReadAmount.toFixed(),
      cacheWrite: cacheWriteAmount.toFixed()
    }
  }
}

function perMillion(price: string, tokens: number): Decimal {
  if (tokens <= 0) return new Decimal(0)
  return new Decimal(price).times(tokens).div(TOKENS_PER_MILLION)
}

function resolveTierIndex(tiers: PriceTier[], inputTokens: number): number {
  for (let index = 0; index < tiers.length; index += 1) {
    const upto = tiers[index]!.upto
    if (upto === null || inputTokens <= upto) return index
  }
  return tiers.length - 1
}

function resolveTimeMultiplier(rules: PriceTimeRule[], at: Date, timezone: string): Decimal {
  for (const rule of rules) {
    const local = localParts(at, timezone)
    if (!rule.days.map((day) => day.toUpperCase()).includes(local.day)) continue
    if (inWindow(local.time, rule.start, rule.end)) return new Decimal(rule.multiplier)
  }
  return new Decimal(1)
}

function localParts(at: Date, timezone: string): { day: string; time: string } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  const parts = formatter.formatToParts(at)
  const weekday = parts.find((part) => part.type === 'weekday')?.value.toUpperCase() ?? 'SUN'
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00'
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00'
  const day = DAY_KEYS.find((key) => weekday.startsWith(key)) ?? 'SUN'
  return { day, time: `${hour}:${minute}` }
}

function inWindow(time: string, start: string, end: string): boolean {
  if (start === end) return true
  if (start < end) return time >= start && time < end
  return time >= start || time < end
}

export interface CreditChargeResult {
  credits: string
  tierIndex: number
  timeMultiplier: string
  breakdown: {
    input: string
    output: string
    cacheRead: string
    cacheWrite: string
  }
  tokensPerCredit: {
    input: string
    output: string
    cacheRead: string | null
    cacheWrite: string | null
  }
}

/**
 * Credit-mode charge: tier `input` / `output` / cache fields represent
 * "tokens per 1 credit" (积分与 token 的换算比例). Credits consumed are
 * `tokens / tokensPerCredit`, summed across categories, then multiplied by the
 * matched time rule multiplier.
 */
export function calculateCreditCharge(input: PriceCalculationInput): CreditChargeResult | null {
  if (input.tiers.length === 0) return null
  const tierIndex = resolveTierIndex(input.tiers, input.inputTokens)
  const tier = input.tiers[tierIndex]!
  const tokensPerInput = new Decimal(tier.input)
  const tokensPerOutput = new Decimal(tier.output)
  if (tokensPerInput.lte(0) || tokensPerOutput.lte(0)) return null
  const inputCredits = perCredit(input.inputTokens, tokensPerInput)
  const outputCredits = perCredit(input.outputTokens, tokensPerOutput)
  const cacheReadCredits = tier.cacheRead === null
    ? new Decimal(0)
    : perCredit(input.cacheReadTokens ?? 0, new Decimal(tier.cacheRead))
  const cacheWriteCredits = tier.cacheWrite === null
    ? new Decimal(0)
    : perCredit(input.cacheWriteTokens ?? 0, new Decimal(tier.cacheWrite))
  const timeMultiplier = resolveTimeMultiplier(input.timeRules ?? [], input.at ?? new Date(), input.timezone ?? 'UTC')
  const subtotal = inputCredits.plus(outputCredits).plus(cacheReadCredits).plus(cacheWriteCredits)
  return {
    credits: subtotal.mul(timeMultiplier).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8),
    tierIndex,
    timeMultiplier: timeMultiplier.toString(),
    breakdown: {
      input: inputCredits.toFixed(8),
      output: outputCredits.toFixed(8),
      cacheRead: cacheReadCredits.toFixed(8),
      cacheWrite: cacheWriteCredits.toFixed(8)
    },
    tokensPerCredit: {
      input: tier.input,
      output: tier.output,
      cacheRead: tier.cacheRead,
      cacheWrite: tier.cacheWrite
    }
  }
}

function perCredit(tokens: number, tokensPerCredit: Decimal): Decimal {
  if (tokens <= 0) return new Decimal(0)
  return new Decimal(tokens).div(tokensPerCredit)
}

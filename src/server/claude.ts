import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import {
  AiItinerarySchema,
  AiRevisionSchema,
  AirportGuessSchema,
  type AiItinerary,
  type AiRevision,
  type Offers,
  type PlanInput,
} from '@/lib/schema'
import type { z } from 'zod'
import { env, isMock } from './env'
import { mockItinerary, mockRevision } from './fixtures/mock'
import { GENERATE_SYSTEM, REVISE_SYSTEM, buildGenerateMessage, buildReviseMessage, type ReviseArgs } from './prompts'

const PLAN_MODEL = 'claude-opus-5-5'
const LIGHT_MODEL = 'claude-haiku-5-5'
// adaptive thinking은 max_tokens 안에서 생각과 답을 함께 쓴다. 16000이면 규칙이 많을 때 답이 잘려서,
// 스트리밍으로 받으면서 32000까지 허용한다(비스트리밍은 SDK가 "Streaming is required"로 거부).
const PLAN_MAX_TOKENS = 32000
const IATA = /^[A-Z]{3}$/

/** 응답이 거절·잘림·형식 오류일 때. 파이프라인이 1회 재시도한다. */
export class ClaudeOutputError extends Error {}

/** max_tokens로 응답이 잘렸을 때. 같은 요청을 다시 보내도 또 잘리므로 재시도하지 않는다. */
export class ClaudeTruncatedError extends ClaudeOutputError {}

let client: Anthropic | null = null
function anthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: env().ANTHROPIC_API_KEY, maxRetries: 3 })
  return client
}

function checkStop(stopReason: string | null): void {
  if (stopReason === 'refusal') {
    throw new ClaudeOutputError('AI가 이 요청을 처리하지 않았어요. 요청 내용을 바꿔서 다시 시도해주세요.')
  }
  if (stopReason === 'max_tokens') {
    throw new ClaudeTruncatedError('일정이 너무 길어서 중간에 끊겼어요. 다시 시도해주세요.')
  }
}

type PlanRequest = { system: string; content: string }

/**
 * 일정용 구조화 출력을 스트리밍으로 받는다.
 * messages.parse는 응답이 잘려도 stop_reason을 보기 전에 JSON 파싱부터 하다가 AnthropicError를 던진다.
 * 그러면 잘림·형식 오류가 ClaudeOutputError로 분류되지 않아 재시도도 안내 문구도 없이 실패한다.
 * 그래서 파싱은 stop_reason을 확인한 뒤 직접 한다.
 */
async function requestPlan<S extends z.ZodType>(schema: S, { system, content }: PlanRequest): Promise<z.infer<S>> {
  const { type, schema: jsonSchema } = zodOutputFormat(schema)
  const message = await anthropic()
    .messages.stream({
      model: PLAN_MODEL,
      max_tokens: PLAN_MAX_TOKENS,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type, schema: jsonSchema } },
      system,
      messages: [{ role: 'user', content }],
    })
    .finalMessage()
  checkStop(message.stop_reason)

  const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new ClaudeOutputError('AI 응답 형식이 올바르지 않아요.')
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    console.warn('Claude 출력 검증 실패:', parsed.error.message)
    throw new ClaudeOutputError('AI 응답 형식이 올바르지 않아요.')
  }
  return parsed.data
}

export async function generateItinerary(input: PlanInput, offers: Offers): Promise<AiItinerary> {
  if (isMock()) return mockItinerary(input, offers)
  return requestPlan(AiItinerarySchema, { system: GENERATE_SYSTEM, content: buildGenerateMessage(input, offers) })
}

export async function reviseItinerary(args: ReviseArgs): Promise<AiRevision> {
  if (isMock()) return mockRevision(args)
  return requestPlan(AiRevisionSchema, { system: REVISE_SYSTEM, content: buildReviseMessage(args) })
}

export async function guessAirports(
  origin: string,
  destination: string,
): Promise<{ departureId: string; arrivalId: string }> {
  if (isMock()) return { departureId: 'ICN', arrivalId: 'KIX' }
  const response = await anthropic().messages.parse({
    model: LIGHT_MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low', format: zodOutputFormat(AirportGuessSchema) },
    messages: [
      {
        role: 'user',
        content: `출발지 "${origin}"에서 목적지 "${destination}"로 가는 여행입니다. 한국인 여행자가 가장 많이 쓰는 국제선 출발 공항과 도착 공항의 IATA 코드를 대문자 3글자로 알려주세요.`,
      },
    ],
  })
  checkStop(response.stop_reason)
  const out = response.parsed_output
  if (!out || !IATA.test(out.departureId) || !IATA.test(out.arrivalId)) {
    throw new ClaudeOutputError('공항 코드를 추정하지 못했어요. 직접 입력해주세요.')
  }
  return out
}

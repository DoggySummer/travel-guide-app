import { tripDates } from '@/lib/dates'
import { nameMatches, normalizeName } from '@/lib/names'
import type { AiItem, AiItinerary, Day, Item, Itinerary, Offers, PlaceInfo, PlanInput } from '@/lib/schema'

export type FinalizeContext = { input: PlanInput; offers: Offers; makeId: () => string }

// 공백을 뺀 절에서 찾는 제거 표현. 맨 '빼'만으로는 '빼곡' 같은 말과 구분이 안 되어 활용형으로만 찾는다.
const REMOVE_EXPRESSIONS = ['빼줘', '빼주', '빼고', '빼자', '삭제', '제외', '지워', '없애', '안갈']
// 제거하지 말라는 뜻의 표현. 제거 표현보다 먼저 확인한다.
const NEGATED_REMOVE_EXPRESSIONS = ['빼지마', '빼지말', '삭제하지마', '삭제하지말', '제외하지마', '제외하지말', '지우지마', '없애지마']

function normalizeTime(raw: string): string {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return '12:00'
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return '12:00'
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

function byTime(a: { time: string }, b: { time: string }): number {
  return a.time.localeCompare(b.time)
}

function nonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function fromMinutes(total: number): string {
  const t = Math.max(0, Math.min(23 * 60 + 59, total))
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

function stayName(input: PlanInput, offers: Offers, stay: Itinerary['stay']): string | null {
  if (stay.kind === 'booked' && input.stay.mode === 'booked') return input.stay.name
  if (stay.kind === 'offer') return offers.hotels.find((h) => h.offerId === stay.offerId)?.name ?? null
  return null
}

/**
 * 마지막 날이 공항(이동)으로 끝나는데 관광 뒤 숙소에 들르는 항목이 없으면, 짐을 찾는 숙소 항목을 이동 30분 전에 넣는다.
 * 체크아웃 후 짐을 들고 하루 종일 다니는 일정을 막는다.
 */
export function ensureLuggagePickup(days: Day[], hotelName: string | null, makeId: () => string): void {
  if (!hotelName || days.length < 2) return
  const last = days[days.length - 1]
  const items = last.items
  const finalItem = items[items.length - 1]
  if (!finalItem || finalItem.category !== '이동') return

  const firstActivity = items.findIndex((i) => i.category !== '숙소' && i.category !== '이동')
  if (firstActivity < 0 || firstActivity >= items.length - 1) return
  const hasPickup = items.slice(firstActivity + 1, -1).some((i) => i.category === '숙소')
  if (hasPickup) return

  items.push({
    id: makeId(),
    time: fromMinutes(toMinutes(finalItem.time) - 30),
    placeName: hotelName,
    category: '숙소',
    description: '맡겨 둔 짐을 찾아 공항으로 출발해요.',
    estCostKrw: 0,
    mustVisit: false,
  })
  items.sort(byTime)
}

function pickFlight(ai: AiItinerary, input: PlanInput, offers: Offers): { choice: Itinerary['flight']; krw: number } {
  if (input.flight.mode === 'booked') {
    return { choice: { kind: 'booked', offerId: null, reason: '' }, krw: input.flight.totalKrw }
  }
  if (input.flight.mode === 'none') return { choice: { kind: 'none', offerId: null, reason: '' }, krw: 0 }
  if (offers.flights.length === 0) return { choice: { kind: 'unavailable', offerId: null, reason: '' }, krw: 0 }

  const chosen = offers.flights.find((f) => f.offerId === ai.flightChoice.offerId)
  const offer = chosen ?? [...offers.flights].sort((a, b) => a.priceKrw - b.priceKrw)[0]
  return {
    choice: {
      kind: 'offer',
      offerId: offer.offerId,
      reason: chosen ? ai.flightChoice.reason : '가장 저렴한 항공편으로 골랐어요.',
    },
    krw: offer.priceKrw,
  }
}

function pickStay(ai: AiItinerary, input: PlanInput, offers: Offers): { choice: Itinerary['stay']; krw: number } {
  if (input.stay.mode === 'booked') {
    return { choice: { kind: 'booked', offerId: null, reason: '' }, krw: input.stay.totalKrw }
  }
  if (offers.hotels.length === 0) return { choice: { kind: 'unavailable', offerId: null, reason: '' }, krw: 0 }

  const chosen = offers.hotels.find((h) => h.offerId === ai.stayChoice.offerId)
  const offer = chosen ?? [...offers.hotels].sort((a, b) => a.totalPriceKrw - b.totalPriceKrw)[0]
  return {
    choice: {
      kind: 'offer',
      offerId: offer.offerId,
      reason: chosen ? ai.stayChoice.reason : '가장 저렴한 숙소로 골랐어요.',
    },
    krw: offer.totalPriceKrw,
  }
}

export function finalizeItinerary(ai: AiItinerary, ctx: FinalizeContext): Itinerary {
  const { input, offers, makeId } = ctx
  const aiByDate = new Map(ai.days.map((d) => [d.date, d]))

  const toItem = (it: AiItem): Item => ({
    ...it,
    id: makeId(),
    time: normalizeTime(it.time),
    estCostKrw: nonNegative(it.estCostKrw),
    mustVisit: it.mustVisit || input.mustVisit.some((name) => nameMatches(name, it.placeName)),
  })

  const days: Day[] = tripDates(input.startDate, input.endDate).map((date) => {
    const day = aiByDate.get(date)
    return { date, theme: day?.theme || '자유 일정', items: (day?.items ?? []).map(toItem).sort(byTime) }
  })

  const allItems = days.flatMap((d) => d.items)
  const missing = input.mustVisit.filter((name) => !allItems.some((i) => nameMatches(name, i.placeName)))
  const lastDay = days[days.length - 1]
  if (lastDay && missing.length > 0) {
    for (const name of missing) {
      lastDay.items.push({
        id: makeId(),
        time: '16:00',
        placeName: name,
        category: '랜드마크',
        description: '직접 고른 장소예요. 일정에 맞춰 들러보세요.',
        estCostKrw: 0,
        mustVisit: true,
      })
    }
    lastDay.items.sort(byTime)
  }

  const flight = pickFlight(ai, input, offers)
  const stay = pickStay(ai, input, offers)
  ensureLuggagePickup(days, stayName(input, offers, stay.choice), makeId)
  const foodKrw = nonNegative(ai.budget.foodKrw)
  const localTransportKrw = nonNegative(ai.budget.localTransportKrw)
  const extraKrw = nonNegative(ai.budget.extraKrw)

  return {
    title: ai.title.trim().slice(0, 20) || `${input.destination} 여행`,
    summary: ai.summary,
    flight: flight.choice,
    stay: stay.choice,
    days,
    budget: {
      flightKrw: flight.krw,
      stayKrw: stay.krw,
      foodKrw,
      localTransportKrw,
      extraKrw,
      totalKrw: flight.krw + stay.krw + foodKrw + localTransportKrw + extraKrw,
      notes: ai.budget.notes,
    },
  }
}

/** "Oriental Pearl Tower (동방명주)" → ["Oriental Pearl Tower (동방명주)", "Oriental Pearl Tower", "동방명주"] */
function nameVariants(placeName: string): string[] {
  const inner = [...placeName.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])
  const outer = placeName.replace(/\([^)]*\)/g, '').trim()
  return [placeName, outer, ...inner].filter(Boolean)
}

/**
 * 메시지를 절로 나눈다. 쉼표·마침표·줄바꿈, '그리고(는)', 그리고 '-고 ' 연결어미(예: "늘리고 ") 뒤에서 끊는다.
 * '-고'는 앞 절에 남겨서 "신천지 빼고 ..."의 '빼고'가 그 절에서 보이게 한다.
 */
function splitClauses(message: string): string[] {
  return message
    .split(/[,.，。\n]+|그리고는?|(?<=고)\s+/)
    .map((c) => c.replace(/\s+/g, ''))
    .filter(Boolean)
}

function userAskedToRemove(placeName: string, userMessage: string): boolean {
  const variants = nameVariants(placeName).map(normalizeName)
  return splitClauses(userMessage).some((clause) => {
    const text = normalizeName(clause)
    if (!variants.some((v) => v && text.includes(v))) return false
    if (NEGATED_REMOVE_EXPRESSIONS.some((w) => clause.includes(w))) return false
    return REMOVE_EXPRESSIONS.some((w) => clause.includes(w))
  })
}

export function protectMustVisit(prev: Itinerary, next: Itinerary, userMessage: string): Itinerary {
  const days = next.days.map((d) => ({ ...d, items: [...d.items] }))
  const nextItems = days.flatMap((d) => d.items)

  for (const prevDay of prev.days) {
    for (const item of prevDay.items) {
      if (!item.mustVisit) continue
      const kept = nextItems.filter((i) => nameMatches(i.placeName, item.placeName))
      if (kept.length > 0) {
        // AI가 남겼지만 mustVisit 플래그를 잃었다면 되돌린다 (제거 요청이 있었다면 AI의 값을 따른다)
        if (!userAskedToRemove(item.placeName, userMessage)) {
          for (const k of kept) {
            if (k.mustVisit) continue
            for (const d of days) {
              const di = d.items.indexOf(k)
              if (di >= 0) d.items[di] = { ...k, mustVisit: true }
            }
          }
        }
        continue
      }
      if (userAskedToRemove(item.placeName, userMessage)) continue
      const target = days.find((d) => d.date === prevDay.date) ?? days[days.length - 1]
      if (!target) continue
      target.items.push(item)
      target.items.sort(byTime)
    }
  }
  return { ...next, days }
}

export function inheritPlaces(prev: Itinerary, next: Itinerary): Itinerary {
  // 같은 장소가 여러 번 나올 수 있으므로(예: 첫날 체크인·마지막 날 체크아웃 숙소) 이름별로 기존 항목을 순서대로 하나씩 물려준다.
  const known = new Map<string, Item[]>()
  for (const item of prev.days.flatMap((d) => d.items)) {
    const key = normalizeName(item.placeName)
    known.set(key, [...(known.get(key) ?? []), item])
  }
  return {
    ...next,
    days: next.days.map((day) => ({
      ...day,
      items: day.items.map((item) => {
        const match = known.get(normalizeName(item.placeName))?.shift()
        if (!match) return item
        return { ...item, id: match.id, place: match.place }
      }),
    })),
  }
}

export function itemsNeedingPlaces(it: Itinerary): { key: string; placeName: string }[] {
  return it.days.flatMap((d) => d.items).filter((i) => !i.place).map((i) => ({ key: i.id, placeName: i.placeName }))
}

export function applyPlaces(it: Itinerary, places: Map<string, PlaceInfo>): Itinerary {
  return {
    ...it,
    days: it.days.map((day) => ({
      ...day,
      items: day.items.map((item) => {
        const place = places.get(item.id)
        return place ? { ...item, place } : item
      }),
    })),
  }
}

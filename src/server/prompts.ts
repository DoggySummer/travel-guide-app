import { tripDates } from '@/lib/dates'
import type { AiItinerary, Itinerary, MessageDto, Offers, PlanInput } from '@/lib/schema'

export const GENERATE_SYSTEM = `당신은 한국인 여행자를 위한 현지 여행 가이드입니다. 주어진 조건과 가격 후보로 실제로 따라 할 수 있는 여행 일정을 만듭니다.

규칙:
- 실제로 존재하고 지금도 운영 중일 가능성이 높은 장소만 고릅니다. 지어낸 장소를 넣지 않습니다.
- placeName은 Google 지도에서 그대로 검색되는 이름으로 씁니다. 현지 공식 이름 뒤에 괄호로 한국어 이름을 붙여도 됩니다. 예: "Oriental Pearl Tower (동방명주)"
- days는 <dates>의 날짜를 순서대로 하나씩, 빠짐없이 만듭니다.
- 하루 장소 수는 일정 강도에 맞춥니다. 여유 3~4곳, 보통 5~6곳, 빡빡 7~8곳. category "이동" 항목은 장소 수에 세지 않습니다.
- 같은 날 장소는 가까운 곳끼리 묶어 동선이 되돌아가지 않게 하고, items는 time 순서로 씁니다. time은 HH:mm 24시간 형식입니다.
- category "이동"은 역·공항·터미널처럼 교통수단을 타고 내리는 곳에만 씁니다. 공원·거리·시장처럼 둘러보는 곳은 이동이 아니라 알맞은 다른 category로 씁니다.
- 이동 항목의 time은 그곳에서 출발하는 시각입니다. 다른 항목의 time은 그곳에 도착하는 시각입니다. 다음 항목의 time은 앞 항목의 머무는 시간과 실제 이동 소요 시간(도보·환승·대기 포함)을 더한 뒤로 잡습니다.
- 숙소가 정해져 있으면 매일 숙소에서 출발해 숙소로 돌아온다고 보고 짭니다.
- 첫날: 국제선 도착 후 입국 심사와 수하물 수령에 90분이 걸린다고 보고, 공항을 떠나는 이동 항목은 착륙 시각 90분 뒤 이후로 둡니다. 숙소 체크인은 보통 15:00 이후라 그 전에는 짐만 맡긴다고 설명합니다.
- 마지막 날: 항공편 출발 3시간 전에는 공항에 도착해 있어야 합니다. 공항까지 실제 소요 시간을 거꾸로 계산해 공항으로 가는 이동 항목을 두고, 그 전에 숙소에 들러 맡긴 짐을 찾는 숙소 항목을 넣습니다.
- 항공 후보의 outboundDepart·outboundArrive는 가는 편 시각이고 귀국편 시각은 없습니다. 귀국편 시각을 모르면 마지막 날 18:00까지 일정을 넣고 그 뒤 공항으로 간다고 봅니다. 항공 정보가 전혀 없으면 첫날 10:00 착륙으로 봅니다. 가정한 시각은 summary에 밝힙니다.
- 야경·일몰·전망대 야경을 내세우는 장소는 그 도시의 해당 날짜 일몰 시각 이후에 머물도록 배치합니다. 일몰 전 입장이면 일몰 뒤까지 머무는 시간을 잡습니다.
- 그날의 theme과 전체 summary는 실제 items와 맞아야 합니다. theme에 쓴 장소·활동은 반드시 그날 items에 있어야 합니다.
- 같은 동네에 하루 식사와 방문이 몰리지 않게, 여행 전체에서 식당은 여러 지역에 고르게 나눕니다. 숙소 주변은 예외입니다.
- 점심과 저녁을 매일 넣고, 휴무일과 영업시간 상식을 고려합니다.
- <must_visit>의 장소는 반드시 넣고 mustVisit을 true로 합니다. 나머지 항목은 false입니다.
- 추가 요청(notes)과 여행 스타일을 우선 반영합니다.
- estCostKrw는 일행 전체 기준 원화 추정치이며, 무료면 0입니다.
- 항공편은 직항(stops 0)을 우선합니다. 직항 후보가 있으면 직항 중에서 시간과 가격을 비교해 고르고, 경유편은 직항이 하나도 없거나 직항보다 일행 전체 기준으로 확연히 싸고(30% 이상) 총 소요 시간이 직항의 2배를 넘지 않을 때만 고릅니다. 도착 시각이 조금 이르다는 이유만으로 경유편을 고르지 않습니다.
- flightChoice와 stayChoice의 offerId는 <offers>에 있는 id 중 하나를 고르고, 후보가 없으면 null로 둡니다. reason은 고른 이유 한 문장입니다.
- budget의 foodKrw, localTransportKrw, extraKrw는 여행 전체의 일행 기준 원화 추정치입니다. 항공·숙박 금액은 넣지 않습니다. notes에는 예산 관련 팁 한두 문장을 씁니다.
- title은 20자 이내, summary는 2~3문장, theme은 한 줄로, 모두 한국어로 씁니다.`

export const REVISE_SYSTEM = `${GENERATE_SYSTEM}

수정 규칙:
- <current_itinerary>를 <request>에 맞게 고친 일정 전체를 itinerary로 돌려줍니다. 요청과 관계없는 날과 항목은 그대로 둡니다.
- mustVisit이 true인 장소는 사용자가 명시적으로 빼달라고 하지 않는 한 남깁니다.
- 다른 항공편·숙소로 바꿔달라는 요청은 <offers> 안에서만 고릅니다.
- reply에는 무엇을 바꿨는지 한두 문장으로 씁니다. 요청을 들어줄 수 없으면 그 이유를 쓰고 일정은 그대로 둡니다.`

export type ReviseArgs = {
  input: PlanInput
  offers: Offers
  itinerary: Itinerary
  history: MessageDto[]
  message: string
}

function tripFacts(input: PlanInput) {
  const flight =
    input.flight.mode === 'booked'
      ? {
          status: '예약 완료',
          flightNumber: input.flight.flightNumber,
          outboundArrival: input.flight.outboundArrival,
          returnDeparture: input.flight.returnDeparture,
        }
      : input.flight.mode === 'none'
        ? { status: '항공 필요 없음' }
        : { status: '후보 중 선택', departureId: input.flight.departureId, arrivalId: input.flight.arrivalId }
  const stay =
    input.stay.mode === 'booked'
      ? { status: '예약 완료', name: input.stay.name, address: input.stay.address }
      : { status: '후보 중 선택', preferredArea: input.stay.area || '상관없음' }

  return {
    destination: input.destination,
    origin: input.origin,
    travelers: { adults: input.adults, children: input.children },
    companion: input.companion,
    styles: input.styles,
    pace: input.pace,
    budget: input.budget,
    transport: input.transport,
    flight,
    stay,
    notes: input.notes || '(없음)',
  }
}

function offersForPrompt(offers: Offers) {
  return {
    flights: offers.flights.map((f) => ({
      id: f.offerId,
      airline: f.airline,
      flightNumbers: f.flightNumbers,
      outboundDepart: `${f.departAirport} ${f.departTime}`,
      outboundArrive: `${f.arriveAirport} ${f.arriveTime}`,
      durationMin: f.durationMin,
      stops: f.stops,
      roundTripPriceKrw: f.priceKrw,
    })),
    hotels: offers.hotels.map((h) => ({
      id: h.offerId,
      name: h.name,
      rating: h.rating,
      totalPriceKrw: h.totalPriceKrw,
      lat: h.lat,
      lng: h.lng,
    })),
  }
}

function sharedBlocks(input: PlanInput, offers: Offers): string[] {
  return [
    `<trip>\n${JSON.stringify(tripFacts(input), null, 2)}\n</trip>`,
    `<dates>\n${tripDates(input.startDate, input.endDate).join('\n')}\n</dates>`,
    `<must_visit>\n${input.mustVisit.length > 0 ? input.mustVisit.join('\n') : '(없음)'}\n</must_visit>`,
    `<offers>\n${JSON.stringify(offersForPrompt(offers), null, 2)}\n</offers>`,
  ]
}

export function buildGenerateMessage(input: PlanInput, offers: Offers): string {
  return [...sharedBlocks(input, offers), '위 조건으로 여행 일정을 만들어주세요.'].join('\n\n')
}

export function toAiItinerary(it: Itinerary): AiItinerary {
  return {
    title: it.title,
    summary: it.summary,
    flightChoice: { offerId: it.flight.offerId, reason: it.flight.reason },
    stayChoice: { offerId: it.stay.offerId, reason: it.stay.reason },
    days: it.days.map((day) => ({
      date: day.date,
      theme: day.theme,
      items: day.items.map(({ time, placeName, category, description, estCostKrw, mustVisit }) => ({
        time,
        placeName,
        category,
        description,
        estCostKrw,
        mustVisit,
      })),
    })),
    budget: {
      foodKrw: it.budget.foodKrw,
      localTransportKrw: it.budget.localTransportKrw,
      extraKrw: it.budget.extraKrw,
      notes: it.budget.notes,
    },
  }
}

export function buildReviseMessage({ input, offers, itinerary, history, message }: ReviseArgs): string {
  const conversation =
    history.length > 0
      ? history.map((m) => `${m.role === 'user' ? '사용자' : '가이드'}: ${m.content}`).join('\n')
      : '(없음)'
  return [
    ...sharedBlocks(input, offers),
    `<current_itinerary>\n${JSON.stringify(toAiItinerary(itinerary), null, 2)}\n</current_itinerary>`,
    `<conversation>\n${conversation}\n</conversation>`,
    `<request>\n${message}\n</request>`,
  ].join('\n\n')
}

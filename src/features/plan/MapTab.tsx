'use client'

import { APIProvider, AdvancedMarker, Map, useMap, useMapsLibrary } from '@vis.gl/react-google-maps'
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { CategoryTag } from '@/components/CategoryTag'
import { Sheet } from '@/components/Sheet'
import { CATEGORY_PIN_COLOR, ROUTE_COLOR } from '@/lib/categories'
import { formatKrw } from '@/lib/format'
import type { Item, Itinerary } from '@/lib/schema'
import { DayChips } from './DayChips'

const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? ''
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || 'DEMO_MAP_ID'

// ── Google 지도 오류 수집 ─────────────────────────────────────
// Google Maps는 키·결제·도메인 문제를 콘솔에만 남긴다. 모바일에서는 콘솔을 볼 수 없어서
// 콘솔 메시지 중 Google Maps 것만 모아 지도 아래에 보여준다.
const MAPS_ISSUE_HINTS: Record<string, string> = {
  RefererNotAllowedMapError: 'Google Cloud → 사용자 인증 정보 → 이 키의 웹사이트 제한에 https://travel-guide-app-nu.vercel.app/* 를 추가하세요.',
  ApiNotActivatedMapError: 'Google Cloud → API 및 서비스에서 "Maps JavaScript API"를 사용 설정하세요.',
  ApiTargetBlockedMapError: '이 키의 API 제한 목록에 "Maps JavaScript API"를 추가하세요.',
  BillingNotEnabledMapError: '이 키가 속한 Google Cloud 프로젝트에 결제 계정을 연결하세요.',
  InvalidKeyMapError: 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY 값이 틀렸어요. Vercel 환경변수를 확인하고 다시 배포하세요.',
  MissingKeyMapError: 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY가 비어 있어요. Vercel 환경변수에 넣고 다시 배포하세요.',
  ExpiredKeyMapError: '키가 만료됐거나 잘못됐어요. 새 키를 발급해 Vercel 환경변수를 바꾸고 다시 배포하세요.',
  DeletedApiProjectMapError: '키가 속한 Google Cloud 프로젝트가 삭제됐어요. 새 프로젝트에서 키를 발급하세요.',
}

const mapsIssues: string[] = []
const issueListeners = new Set<() => void>()

function recordMapsIssue(text: string) {
  if (mapsIssues.includes(text)) return
  mapsIssues.push(text)
  issueListeners.forEach((fn) => fn())
}

if (typeof window !== 'undefined' && !(window as { __mapsIssueHook?: boolean }).__mapsIssueHook) {
  ;(window as { __mapsIssueHook?: boolean }).__mapsIssueHook = true
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      const text = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')
      const match = text.match(/Google Maps JavaScript API (?:error|warning): (\w+)/)
      if (match) recordMapsIssue(match[1])
      original(...args)
    }
  }
  ;(window as { gm_authFailure?: () => void }).gm_authFailure = () => recordMapsIssue('AuthFailure')
}

function MapsIssues() {
  const [issues, setIssues] = useState<string[]>(() => [...mapsIssues])
  useEffect(() => {
    const update = () => setIssues([...mapsIssues])
    issueListeners.add(update)
    update()
    return () => {
      issueListeners.delete(update)
    }
  }, [])
  if (issues.length === 0) return null
  return (
    <div className="mt-2 rounded-card border border-hairline bg-surface p-3">
      <p className="text-label font-semibold text-ink">Google 지도 오류</p>
      <ul className="mt-1 space-y-1">
        {issues.map((code) => (
          <li key={code} className="text-label text-body">
            <span className="font-semibold">{code}</span>
            {MAPS_ISSUE_HINTS[code] ? ` — ${MAPS_ISSUE_HINTS[code]}` : ''}
          </li>
        ))}
      </ul>
    </div>
  )
}

type Stop = { item: Item; order: number; lat: number; lng: number }

function RouteLine({ stops }: { stops: Stop[] }) {
  const map = useMap()
  const maps = useMapsLibrary('maps')
  useEffect(() => {
    if (!map || !maps || stops.length < 2) return
    const line = new maps.Polyline({
      map,
      path: stops.map((s) => ({ lat: s.lat, lng: s.lng })),
      strokeColor: ROUTE_COLOR,
      strokeOpacity: 0.7,
      strokeWeight: 2,
    })
    return () => line.setMap(null)
  }, [map, maps, stops])
  return null
}

function FitBounds({ stops }: { stops: Stop[] }) {
  const map = useMap()
  const core = useMapsLibrary('core')
  useEffect(() => {
    if (!map || !core || stops.length < 2) return
    const bounds = new core.LatLngBounds()
    for (const s of stops) bounds.extend({ lat: s.lat, lng: s.lng })
    map.fitBounds(bounds, 48)
  }, [map, core, stops])
  return null
}

/**
 * 지도가 첫 렌더(idle)를 마친 뒤에만 children을 그린다.
 * 지도 내부가 준비되기 전에 AdvancedMarker를 붙이면 Google Maps 쪽에서
 * "Cannot read properties of undefined (reading 'getRootNode')"가 간헐적으로 난다.
 */
function WhenMapReady({ children }: { children: ReactNode }) {
  const map = useMap()
  const [readyMap, setReadyMap] = useState<google.maps.Map | null>(null)
  useEffect(() => {
    if (!map) return
    const listener = google.maps.event.addListenerOnce(map, 'idle', () => setReadyMap(map))
    return () => listener.remove()
  }, [map])
  return map && readyMap === map ? <>{children}</> : null
}

/** 지도에서 예외가 나도 페이지 전체가 죽지 않게 지도 영역만 대체 화면으로 바꾼다. */
class MapErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('지도 렌더 오류', error)
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-content text-muted">지도를 불러오지 못했어요.</p>
          <button
            type="button"
            onClick={() => this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))}
            className="min-h-11 rounded-card border border-hairline bg-surface px-4 text-label font-semibold text-body"
          >
            다시 불러오기
          </button>
        </div>
      )
    }
    return <div key={this.state.attempt} className="h-full w-full">{this.props.children}</div>
  }
}

export function MapTab({
  itinerary,
  dayIndex,
  onDayChange,
}: {
  itinerary: Itinerary
  dayIndex: number
  onDayChange: (i: number) => void
}) {
  const day = itinerary.days[dayIndex]
  const [selected, setSelected] = useState<Stop | null>(null)

  const stops = useMemo<Stop[]>(
    () =>
      day.items.flatMap((item, i) =>
        item.place?.status === 'verified' && item.place.lat !== undefined && item.place.lng !== undefined
          ? [{ item, order: i + 1, lat: item.place.lat, lng: item.place.lng }]
          : [],
      ),
    [day],
  )
  const hidden = day.items.length - stops.length

  const changeDay = (i: number) => {
    setSelected(null)
    onDayChange(i)
  }

  return (
    <section className="px-4">
      <DayChips days={itinerary.days} index={dayIndex} onChange={changeDay} />

      <div className="mt-3 h-[55dvh] overflow-hidden rounded-card border border-hairline bg-chip">
        {!API_KEY ? (
          <p className="flex h-full items-center justify-center px-6 text-center text-content text-muted">
            지도 키가 설정되지 않았어요. NEXT_PUBLIC_GOOGLE_MAPS_API_KEY를 확인해주세요.
          </p>
        ) : stops.length === 0 ? (
          <p className="flex h-full items-center justify-center px-6 text-center text-content text-muted">
            이날은 지도에 표시할 장소가 없어요.
          </p>
        ) : (
          <MapErrorBoundary>
          <APIProvider apiKey={API_KEY} language="ko" region="KR">
            <Map
              key={day.date}
              mapId={MAP_ID}
              defaultCenter={{ lat: stops[0].lat, lng: stops[0].lng }}
              defaultZoom={14}
              gestureHandling="greedy"
              disableDefaultUI
              clickableIcons={false}
              className="h-full w-full"
            >
              <WhenMapReady>
              {stops.map((stop) => (
                <AdvancedMarker
                  key={stop.item.id}
                  position={{ lat: stop.lat, lng: stop.lng }}
                  title={stop.item.placeName}
                  onClick={() => setSelected(stop)}
                >
                  <span
                    className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-surface text-label font-bold text-surface"
                    style={{ backgroundColor: CATEGORY_PIN_COLOR[stop.item.category] }}
                  >
                    {stop.order}
                  </span>
                </AdvancedMarker>
              ))}
              <RouteLine stops={stops} />
              </WhenMapReady>
              <FitBounds stops={stops} />
            </Map>
          </APIProvider>
          </MapErrorBoundary>
        )}
      </div>

      <MapsIssues />

      {hidden > 0 && (
        <p className="mt-2 text-label text-muted">위치를 확인하지 못한 장소 {hidden}곳은 지도에 표시하지 않았어요.</p>
      )}

      <Sheet open={selected !== null} onClose={() => setSelected(null)} title={selected?.item.placeName ?? ''}>
        {selected && (
          <div className="pb-2">
            <div className="flex items-center gap-2">
              <span className="text-content font-semibold text-ink">
                {selected.order}번째 · {selected.item.time}
              </span>
              <CategoryTag category={selected.item.category} />
            </div>
            <p className="mt-2 text-content text-body">{selected.item.description}</p>
            <p className="mt-1 text-label text-muted">
              {selected.item.estCostKrw > 0 ? `예상 ${formatKrw(selected.item.estCostKrw)}` : '무료'}
              {selected.item.place?.rating ? ` · 평점 ${selected.item.place.rating.toFixed(1)}` : ''}
            </p>
            {selected.item.place?.mapsUrl && (
              <a
                href={selected.item.place.mapsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex min-h-11 items-center text-label font-semibold text-ink underline underline-offset-4"
              >
                Google 지도에서 길찾기
              </a>
            )}
          </div>
        )}
      </Sheet>
    </section>
  )
}

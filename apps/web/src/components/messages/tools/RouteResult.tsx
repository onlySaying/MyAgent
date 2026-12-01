import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { ToolBlockData } from './ToolBlock'

// route Tool(동선 정리)의 지도 카드입니다. 칩 아래에 바로 보인다.
//   서버 결과 첫 줄 "지도: /routes/{id}.json"의 좌표(카카오 길찾기가 준 실제 도로 경로)를 그린다
//   바탕 지도는 OpenStreetMap(키 없음). 장소마다 A·B·C 표시, 구간마다 색을 바꿔 선을 긋고, 선을 누르면 시간·거리
//   지도 아래에 구간 요약(몇 분, 몇 km)과 카카오맵 길찾기 링크

interface RouteData {
  stops: { name: string; lat: number; lng: number }[]
  legs: { coords: [number, number][]; min: number; km: number }[]
}

const COLORS = ['#38bdf8', '#f472b6', '#a3e635', '#fbbf24', '#c084fc', '#fb7185', '#34d399']

export function RouteResult({ block }: { block: ToolBlockData }) {
  const box = useRef<HTMLDivElement>(null)
  const [data, setData] = useState<RouteData>()
  const [failed, setFailed] = useState(false)
  const url = block.result && !block.isError ? block.result.split('\n').find((l) => l.startsWith('지도: '))?.slice(4).trim() : undefined

  useEffect(() => {
    if (!url) return
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: RouteData) => setData(d))
      .catch(() => setFailed(true))
  }, [url])

  useEffect(() => {
    if (!data || !box.current) return
    const map = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map)
    const bounds = L.latLngBounds([])
    data.legs.forEach((leg, i) => {
      if (leg.coords.length < 2) return
      const line = L.polyline(leg.coords, { color: COLORS[i % COLORS.length], weight: 5, opacity: 0.9 }).addTo(map)
      line.bindTooltip(`${i + 1}구간 · 약 ${leg.min}분 · ${leg.km.toFixed(1)}km`)
      bounds.extend(line.getBounds())
    })
    data.stops.forEach((s, i) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;border-radius:12px;background:#0f1115;border:2px solid ${COLORS[Math.max(0, i - 1) % COLORS.length]};color:#fff;font:600 12px/20px sans-serif;text-align:center">${String.fromCharCode(65 + i)}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      })
      L.marker([s.lat, s.lng], { icon }).addTo(map).bindTooltip(`${String.fromCharCode(65 + i)}. ${s.name}`)
      bounds.extend([s.lat, s.lng])
    })
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24] })
    return () => {
      map.remove()
    }
  }, [data])

  if (!url) return null
  if (failed) return <div className="text-xs text-white/40">지도를 불러오지 못했어요.</div>
  const last = data?.stops.at(-1)
  const first = data?.stops[0]
  const kakao = first && last ? `https://map.kakao.com/link/to/${encodeURIComponent(last.name)},${last.lat},${last.lng}` : undefined
  const total = data?.legs.reduce((a, l) => a + l.min, 0) ?? 0

  return (
    <div className="w-full max-w-full overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04]">
      <div ref={box} className="h-56 w-full bg-[#1b1d22] sm:h-72" />
      {data && (
        <div className="space-y-1 px-3 py-2 text-xs text-white/70">
          {data.legs.map((leg, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="inline-block h-2 w-4 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
              <span className="truncate">
                {String.fromCharCode(65 + i)} {data.stops[i]?.name} → {String.fromCharCode(66 + i)} {data.stops[i + 1]?.name}
              </span>
              <span className="ml-auto shrink-0 text-white/50">
                {leg.min}분 · {leg.km.toFixed(1)}km
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between pt-1 text-white/50">
            <span>차 기준 합계 약 {total}분</span>
            {kakao && (
              <a href={kakao} target="_blank" rel="noreferrer" className="rounded-full bg-yellow-400 px-2.5 py-0.5 font-medium text-black hover:bg-yellow-300">
                카카오맵에서 길찾기
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

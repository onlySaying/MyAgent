import type { GoogleOAuth } from '../auth/google-oauth.service.js';

// 서버가 직접 받아 오는 정보(아침 브리핑·조건 알림에서 같이 쓴다). Model을 부르지 않는다.

// 한글 지명은 Open-Meteo 검색이 안 돼서(서울 → 결과 없음) 자주 쓰는 곳은 영어 이름으로 바꿔 찾는다
const CITY: Record<string, string> = {
  서울: 'Seoul', 부산: 'Busan', 인천: 'Incheon', 대구: 'Daegu', 대전: 'Daejeon', 광주: 'Gwangju', 울산: 'Ulsan', 세종: 'Sejong',
  수원: 'Suwon', 성남: 'Seongnam', 고양: 'Goyang', 용인: 'Yongin', 창원: 'Changwon', 청주: 'Cheongju', 전주: 'Jeonju', 제주: 'Jeju', 춘천: 'Chuncheon', 포항: 'Pohang',
};

export interface Forecast {
  place: string;
  now: number;
  days: { date: string; sky: string; min: number; max: number; rain: number }[]; // 오늘, 내일
}

export async function forecast(location: string): Promise<Forecast> {
  const name = CITY[location] ?? location;
  const g = (await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=ko`, { signal: AbortSignal.timeout(10_000) })).json()) as {
    results?: { latitude: number; longitude: number; name: string }[];
  };
  const at = g.results?.[0];
  if (!at) throw new Error(`지역을 못 찾음: ${location}`);
  const q = `latitude=${at.latitude}&longitude=${at.longitude}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&current=temperature_2m&timezone=Asia%2FSeoul&forecast_days=2`;
  const w = (await (await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(10_000) })).json()) as {
    current: { temperature_2m: number };
    daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[]; weather_code: number[] };
  };
  const d = w.daily;
  return {
    place: at.name,
    now: w.current.temperature_2m,
    days: d.time.map((date, i) => ({ date, sky: sky(d.weather_code[i]), min: d.temperature_2m_min[i], max: d.temperature_2m_max[i], rain: d.precipitation_probability_max[i] })),
  };
}

export function describeToday(f: Forecast): string {
  const t = f.days[0];
  return `${f.place}, ${t.sky}, 지금 ${f.now}°C, 최저 ${t.min}°C / 최고 ${t.max}°C, 비 올 확률 ${t.rain}%`;
}

function sky(code: number): string {
  // WMO 날씨 코드 → 한국어
  if (code === 0) return '맑음';
  if (code <= 3) return '구름 조금~많음';
  if (code <= 48) return '안개';
  if (code <= 57) return '이슬비';
  if (code <= 67) return '비';
  if (code <= 77) return '눈';
  if (code <= 82) return '소나기';
  if (code <= 86) return '눈보라';
  return '뇌우';
}

export async function news(): Promise<string> {
  // Google 뉴스 한국 주요 기사(RSS, 키 없음). 제목만 8개
  const xml = await (await fetch('https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko', { signal: AbortSignal.timeout(10_000) })).text();
  const titles = [...xml.matchAll(/<item>[\s\S]*?<title>([^<]+)<\/title>/g)].map((m) => decodeXml(m[1])).slice(0, 8);
  if (!titles.length) throw new Error('기사 없음');
  return titles.map((t) => `- ${t}`).join('\n');
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

export interface MailHit {
  id: string;
  from: string;
  subject: string;
}

export async function mailSearch(google: GoogleOAuth, query: string, max = 10): Promise<MailHit[]> {
  // Gmail 기본 API. 보낸 사람·제목만(본문은 읽지 않는다)
  const token = await google.token();
  if (!token) throw new Error('Google 로그인 안 됨');
  const H = { authorization: `Bearer ${token}` };
  const api = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const list = (await (await fetch(`${api}?q=${encodeURIComponent(query)}&maxResults=${max}`, { headers: H, signal: AbortSignal.timeout(15_000) })).json()) as { messages?: { id: string }[] };
  return Promise.all(
    (list.messages ?? []).map(async ({ id }) => {
      const m = (await (await fetch(`${api}/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`, { headers: H, signal: AbortSignal.timeout(15_000) })).json()) as {
        payload?: { headers?: { name: string; value: string }[] };
      };
      const h = m.payload?.headers ?? [];
      const v = (n: string) => h.find((x) => x.name.toLowerCase() === n)?.value ?? '';
      return { id, from: v('from'), subject: v('subject') || '(제목 없음)' };
    }),
  );
}

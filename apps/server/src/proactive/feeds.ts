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

// 뉴스: 큰 사건(대형 방송사 여럿이 다룬 것) + 관심 분야별 1개씩. Google 뉴스 RSS(키 없음)
// Google 뉴스는 같은 사건의 기사를 묶어서 주고, 묶음 안에 어느 언론사가 다뤘는지가 나온다.
// 대형 방송사가 2곳 이상 들어 있으면 "큰 사건"으로 본다(묶음에는 최대 5곳만 보이므로 2곳이면 충분히 크게 다룬 것)
const BROADCASTERS = ['KBS', 'MBC', 'SBS', 'JTBC', 'YTN', '연합뉴스TV', 'MBN', '채널A', 'TV조선'];
const TOPIC: Record<string, string> = { IT: 'TECHNOLOGY', 과학: 'SCIENCE', 경제: 'BUSINESS', 스포츠: 'SPORTS', 연예: 'ENTERTAINMENT', 건강: 'HEALTH', 세계: 'WORLD' };
const RSS = 'hl=ko&gl=KR&ceid=KR:ko';

interface Story {
  title: string;
  sources: string[]; // 묶음 안 언론사
  related: string[]; // 묶음 안 다른 기사 제목(무슨 일인지 감을 잡게)
}

async function feed(url: string): Promise<Story[]> {
  const xml = await (await fetch(url, { signal: AbortSignal.timeout(10_000) })).text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const it = m[1];
    const title = decodeXml(it.match(/<title>([^<]*)<\/title>/)?.[1] ?? '');
    const desc = decodeXml(it.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '');
    const sources = [...desc.matchAll(/<font color="#6f6f6f">([^<]*)<\/font>/g)].map((x) => x[1]);
    const related = [...desc.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((x) => x[1]).filter((t) => t && !title.startsWith(t)).slice(0, 3);
    return { title, sources: sources.length ? sources : [it.match(/<source[^>]*>([^<]*)<\/source>/)?.[1] ?? ''], related };
  });
}

const casters = (s: Story) => BROADCASTERS.filter((b) => s.sources.some((x) => x.includes(b)));

export async function news(topics: string[] = ['IT', '게임', '경제']): Promise<string> {
  const top = await feed(`https://news.google.com/rss?${RSS}`);
  const big = top.filter((s) => casters(s).length >= 2).slice(0, 3);
  const out: string[] = [];
  for (const s of big) out.push(`[큰 사건 · 방송사 ${casters(s).join('·')} 등 ${s.sources.length}곳] ${s.title}${s.related.length ? `\n  관련 기사: ${s.related.join(' / ')}` : ''}`);
  const seen = new Set(out.map((l) => l));
  for (const t of topics) {
    const url = TOPIC[t] ? `https://news.google.com/rss/headlines/section/topic/${TOPIC[t]}?${RSS}` : `https://news.google.com/rss/search?q=${encodeURIComponent(`${t} when:1d`)}&${RSS}`;
    const list = await feed(url).catch(() => [] as Story[]);
    const pick = list.find((s) => !big.some((b) => b.title === s.title));
    if (pick && !seen.has(pick.title)) out.push(`[${t}] ${pick.title}${pick.related.length ? `\n  관련 기사: ${pick.related.join(' / ')}` : ''}`);
  }
  if (!out.length) throw new Error('기사 없음');
  return out.join('\n');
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

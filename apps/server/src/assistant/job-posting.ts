import { createDocument } from '@mixmark-io/domino';

export const fieldNames = {
  deadline: '마감',
  required: '자격 요건',
  preferred: '우대 사항',
  duties: '담당 업무',
  status: '모집 상태',
} as const;
export type Field = keyof typeof fieldNames;
export interface Posting {
  title: string;
  company: string;
  deadline: string[];
  required: string[];
  preferred: string[];
  duties: string[];
  status: string[];
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const clean = (s: string) =>
  tidy(s)
    .replace(/^[•·▪◦*–-]\s*/, '')
    .trim();
const closed =
  /(?:해당\s*)?(?:채용|지원|접수|모집|공고)(?:이|가|는|은)?\s*(?:이미\s*)?(?:종료되었|종료된|마감되었|마감된|마감되었습니다|종료되었습니다)|^(?:접수\s*종료|모집\s*종료|채용\s*종료|마감된 공고|application[s]? (?:are )?closed|this job is no longer available)[.!]?$/i;
const sectionRules: [Field, RegExp][] = [
  [
    'required',
    /^(?:자격\s*(?:요건|조건)|지원\s*(?:자격|요건)|필수(?:\s*(?:요건|조건|역량|사항|자격))?|이런 경험을 가진 분과 함께 성장하고 싶습니다|requirements|required qualifications|minimum qualifications|qualifications|what you(?:’|')ll need)$/i,
  ],
  [
    'preferred',
    /^(?:우대\s*(?:요건|사항|조건|자격)|이런 경험들이 있다면 저희가 찾는 그 분입니다|preferred qualifications|preferred|nice to have|bonus points)$/i,
  ],
  [
    'duties',
    /^(?:담당\s*(?:업무|직무)|주요\s*(?:업무|역할)|직무\s*내용|업무\s*내용|이런 일을 하게 됩니다|이런 업무를 담당하실 예정이에요|responsibilities|what you(?:’|')ll do|your role)$/i,
  ],
  [
    'deadline',
    /^(?:지원\s*기간|모집\s*기간|접수\s*기간|지원\s*마감(?:일)?|공고\s*마감(?:일)?|마감일|마감기한|application deadline|closing date)$/i,
  ],
];
function section(label: string) {
  const s = clean(label)
    .replace(/^[#[【■\s]+|[\]】\s!?.:：]+$/g, '')
    .trim();
  return sectionRules.find(([, re]) => re.test(s))?.[0];
}
const boundary =
  /^(?:채용\s*절차|전형\s*(?:절차|과정)|근무\s*(?:지역|지|시간|조건)|고용\s*형태|복리\s*후생|혜택|기술 스택|태그|지원 방법|제출 서류|채용 정보로 돌아가기|about us|benefits|how to apply|apply now|compensation)(?:$|\s|[:：])/i;
function bodyLines(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? '';
  if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return '';
  const tag = node.nodeName.toLowerCase();
  if (
    [
      'script',
      'style',
      'noscript',
      'nav',
      'form',
      'footer',
      'header',
      'aside',
      'button',
      'svg',
      'iframe',
      'template',
    ].includes(tag)
  )
    return '';
  if (tag === 'br') return '\n';
  const inner = Array.from(node.childNodes).map(bodyLines).join('');
  if (/^h[1-6]$/.test(tag)) return '\n# ' + inner.trim() + '\n';
  return /^(p|div|li|tr|dl|dt|dd|section|article|ul|ol|main)$/.test(tag) ? '\n' + inner + '\n' : inner;
}
function readSections(text: string, p: Posting) {
  let active: Field | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = clean(raw);
    if (!line) continue;
    const value = line.replace(/^#+\s*/, '');
    if (closed.test(value)) {
      p.status = ['마감'];
      active = undefined;
      continue;
    }
    if (/^(?:모집\s*중|접수\s*중|채용\s*중|currently accepting applications)[.!]?$/i.test(value)) {
      if (!p.status.includes('마감')) p.status = ['접수 중'];
      active = undefined;
      continue;
    }
    if (/^(?:본\s*공고는?\s*)?(?:상시\s*채용|채용\s*시\s*마감)(?:\s*(?:입니다|으로|이며|[.!]|$))/.test(value))
      p.deadline.push(value);
    const colon = value.search(/[:：]/);
    const key = section(value) ?? (colon > 0 ? section(value.slice(0, colon)) : undefined);
    if (key) {
      active = key;
      if (colon > 0 && value.slice(colon + 1).trim()) p[key].push(clean(value.slice(colon + 1)));
      continue;
    }
    if (line.startsWith('# ') || boundary.test(value)) {
      active = undefined;
      continue;
    }
    if (active) {
      // A site countdown changes daily without the employer changing the closing date.
      const content = active === 'deadline' ? value.replace(/\bD\s*[-+]\s*\d+\b/gi, '').trim() : value;
      if (
        content &&
        active === 'deadline' &&
        !/\d|채용\s*시|상시|채용\s*완료|until|open until|rolling/i.test(content)
      ) {
        active = undefined;
        continue;
      }
      if (content) p[active].push(content);
    }
  }
}
const empty = (title: string, company = ''): Posting => ({
  title,
  company,
  deadline: [],
  required: [],
  preferred: [],
  duties: [],
  status: [],
});
function finish(p: Posting) {
  for (const f of Object.keys(fieldNames) as Field[]) p[f] = [...new Set(p[f].map(clean).filter(Boolean))];
  if (
    !p.title ||
    !(p.required.length || p.duties.length || p.preferred.length || p.deadline.length || p.status.length)
  )
    throw Error('공고 제목과 항목을 읽지 못했어요. 공개 상세 링크나 자격 요건이 포함된 본문을 주세요.');
  return p;
}
export function pastedPosting(text: string, title?: string) {
  const p = empty(title?.trim() || clean(text.split(/\r?\n/).find((l) => l.trim()) ?? ''));
  readSections(text, p);
  return finish(p);
}
type JsonRecord = Record<string, unknown>;
function jobNodes(value: unknown): JsonRecord[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(jobNodes);
  const obj = value as JsonRecord;
  if ([obj['@type']].flat().some((t) => typeof t === 'string' && /(?:^|\/)JobPosting$/i.test(t))) return [obj];
  return jobNodes(obj['@graph']);
}
function fragments(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(fragments);
  if (typeof value !== 'string') return [];
  return bodyLines(createDocument(value).body).split(/\r?\n/).map(clean).filter(Boolean);
}
export function parsePosting(html: string) {
  const doc = createDocument(html);
  const jobs: JsonRecord[] = [];
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      jobs.push(...jobNodes(JSON.parse(script.textContent ?? '')));
    } catch {
      continue;
    }
  }
  if (jobs.length > 1) throw Error('여러 공고가 있는 목록이에요. 한 공고의 상세 링크를 주세요.');
  const data = jobs[0];
  const title = tidy(String(data?.title ?? doc.querySelector('h1')?.textContent ?? doc.title ?? ''));
  const org = data?.hiringOrganization as JsonRecord | undefined;
  const p = empty(title, typeof org?.name === 'string' ? tidy(org.name) : '');
  const main = doc.querySelector('main') ?? doc.querySelector('article') ?? doc.body;
  if (main) readSections(bodyLines(main), p);
  if (data) {
    if (typeof data.validThrough === 'string') p.deadline = [data.validThrough];
    for (const [field, value] of [
      ['required', data.qualifications],
      ['preferred', data.preferredQualifications],
      ['duties', data.responsibilities],
    ] as const) {
      const rows = fragments(value);
      if (!p[field].length && rows.length) p[field] = rows;
    }
    if (typeof data.description === 'string') {
      const extra = empty(title);
      readSections(bodyLines(createDocument(data.description).body), extra);
      for (const field of Object.keys(fieldNames) as Field[]) if (!p[field].length) p[field] = extra[field];
    }
  }
  return finish(p);
}

// 밖에서 접속 보안 시험(실시간 동기화 C단계).
// tailscale serve가 붙이는 헤더(X-Forwarded-For)를 직접 붙여서 "밖에서 온 요청"을 흉내 냅니다.
// 사용법: node scripts/test-auth.mjs   (서버가 켜져 있어야 한다. memory.db에 시험 기기를 하나 만들고 마지막에 해제한다)

import WebSocket from 'ws'; // 헤더(Origin, Cookie)를 직접 붙이려고 Node 내장 WebSocket 대신 ws 패키지

const BASE = 'http://127.0.0.1:55558';
const REMOTE = { 'X-Forwarded-For': '100.101.102.103', 'X-Forwarded-Proto': 'https' };
let pass = 0;
let failed = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`);
};

function ws(headers, onOpen, ms = 1500) {
  // 결과: { code } 닫힌 이유, 또는 { messages } hello 뒤 받은 것
  return new Promise((resolve) => {
    const s = new WebSocket(`${BASE.replace('http', 'ws')}/ws`, { headers });
    const got = [];
    s.on('open', () => onOpen?.(s));
    s.on('message', (d) => got.push(JSON.parse(String(d))));
    s.on('close', (code) => resolve({ code, got }));
    setTimeout(() => s.close(), ms);
  });
}
const send = (s, type, data) => s.send(JSON.stringify({ type, id: 1, data }));

// 1. HTTP: 쿠키 없는 밖의 요청
let r = await fetch(`${BASE}/`, { headers: { ...REMOTE, accept: 'text/html' }, redirect: 'manual' });
check('밖에서 / → /pair로 보냄', r.status === 302 && r.headers.get('location') === '/pair', `${r.status} ${r.headers.get('location')}`);
r = await fetch(`${BASE}/assets/x.js`, { headers: REMOTE });
check('밖에서 정적 파일 → 401', r.status === 401, String(r.status));
r = await fetch(`${BASE}/images/abc`, { headers: REMOTE, redirect: 'manual' });
check('밖에서 이미지 → 401', r.status === 401, String(r.status));
r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { ...REMOTE, 'content-type': 'application/json' }, body: '{}' });
check('밖에서 /mcp → 403 (쿠키가 있어도 PC에서만)', r.status === 403, String(r.status));
r = await fetch(`${BASE}/pair?code=ABCD2345`, { headers: { ...REMOTE, accept: 'text/html' } });
const pairHtml = await r.text();
check('밖에서 /pair는 코드 입력 페이지(React 화면 아님)', r.status === 200 && pairHtml.includes('name="code"') && pairHtml.includes('ABCD2345'), String(r.status));
// 처음엔 200만 봤다가 놓쳤다: React 화면이 /pair를 가로채 흰 화면이 됐다(실제 iPhone에서 발견)
r = await fetch(`${BASE}/`, { redirect: 'manual' });
check('이 PC에서 / → 200 (기기 추가 없이)', r.status === 200, String(r.status));

// 2. WebSocket
let w = await ws(REMOTE);
check('밖에서 쿠키 없이 WebSocket → 4401', w.code === 4401, String(w.code));
w = await ws({ Origin: 'https://evil.example' });
check('이 PC라도 다른 사이트 Origin → 4403', w.code === 4403, String(w.code));
w = await ws({ Origin: 'http://127.0.0.1:55558', Host: '127.0.0.1:55558' }, (s) => send(s, 'hello', { client: 'web' }));
check('우리 화면 Origin은 허용', w.got.some((m) => m.type === 'welcome' && m.data.local === true));

// 3. 페어링: PC에서 코드 → 밖에서 /pair에 제출 → 쿠키
w = await ws({}, (s) => {
  send(s, 'hello', { client: 'bench' });
  setTimeout(() => send(s, 'pair.create'), 200);
});
const code = w.got.find((m) => m.type === 'pair.code')?.data.code;
check('PC에서 코드 만들기', /^[A-Z2-9]{8}$/.test(code ?? ''), code);

const form = (c) => new URLSearchParams({ code: c, name: '시험 iPhone' });
r = await fetch(`${BASE}/pair`, { method: 'POST', headers: { ...REMOTE, Origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: form(code), redirect: 'manual' });
check('다른 사이트에서 /pair 제출 → 403 (코드는 그대로)', r.status === 403, String(r.status));
r = await fetch(`${BASE}/pair`, { method: 'POST', headers: { ...REMOTE, 'content-type': 'application/x-www-form-urlencoded' }, body: form(code.toLowerCase()), redirect: 'manual' });
const setCookie = r.headers.get('set-cookie') ?? '';
const cookie = setCookie.split(';')[0];
check('코드 제출 → 쿠키 + / 로', r.status === 302 && cookie.startsWith('myagent_device='), `${r.status}`);
check('쿠키 속성 HttpOnly·SameSite=Strict·Secure', /HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie) && /Secure/.test(setCookie));
r = await fetch(`${BASE}/pair`, { method: 'POST', headers: { ...REMOTE, 'content-type': 'application/x-www-form-urlencoded' }, body: form(code), redirect: 'manual' });
check('같은 코드 두 번째 → 거절(1회용)', r.status === 400, String(r.status));

r = await fetch(`${BASE}/`, { headers: { ...REMOTE, cookie }, redirect: 'manual' });
check('쿠키로 밖에서 / → 200', r.status === 200, String(r.status));
r = await fetch(`${BASE}/`, { headers: { ...REMOTE, accept: 'text/html', cookie: cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }, redirect: 'manual' });
check('비밀값 한 글자 바꾼 쿠키 → 거절', r.status === 302, String(r.status));

let remote;
const remoteDone = ws({ ...REMOTE, cookie }, (s) => {
  remote = s;
  send(s, 'hello', { client: 'web' });
  setTimeout(() => send(s, 'pair.create'), 200);
}, 8000); // 해제될 때까지 붙어 있는다

// 4. 해제: PC에서 목록 → 시험 기기 해제 → 밖의 연결이 4401로 끊김
await new Promise((res) => setTimeout(res, 500));
w = await ws({}, (s) => {
  send(s, 'hello', { client: 'bench' });
  setTimeout(() => send(s, 'pair.list'), 200);
});
const dev = w.got.find((m) => m.type === 'pair.devices')?.data.devices.find((d) => d.name === '시험 iPhone');
check('PC에서 목록에 보임', !!dev);
await ws({}, (s) => {
  send(s, 'hello', { client: 'bench' });
  setTimeout(() => send(s, 'pair.revoke', { id: dev.id }), 200);
});
const rr = await remoteDone;
check('밖의 연결: welcome.local=false', rr.got.some((m) => m.type === 'welcome' && m.data.local === false));
check('밖의 연결에서 기기 추가 시도 → 거절', rr.got.some((m) => m.type === 'error' && /서버 PC/.test(m.data.message)));
check('해제하자 밖의 연결이 4401로 끊김', rr.code === 4401, String(rr.code));
r = await fetch(`${BASE}/`, { headers: { ...REMOTE, accept: 'text/html', cookie }, redirect: 'manual' });
check('해제한 쿠키 → 다시 /pair로', r.status === 302, String(r.status));

// 5. 틀린 코드 10번 → 막힘 (다른 주소로 시험)
const BAD = { 'X-Forwarded-For': '100.64.9.9' };
let last;
for (let i = 0; i < 11; i++)
  last = await fetch(`${BASE}/pair`, { method: 'POST', headers: { ...BAD, 'content-type': 'application/x-www-form-urlencoded' }, body: form('WRONGCDE') });
const body = await last.text();
check('틀린 코드 10번 넘으면 막힘', /너무 많습니다/.test(body));

console.log(`\n${pass}개 통과, ${failed}개 실패`);
void remote;

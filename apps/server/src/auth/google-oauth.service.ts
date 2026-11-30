import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import { Runtime } from '../core/runtime.js';

// Google 로그인(OAuth 2.0)입니다. Google 캘린더·Tasks·Gmail MCP Server에 붙을 때 씁니다.
// 권한(SCOPES)이 늘면 예전 토큰에는 새 권한이 없다 → 로그인 안 된 것으로 보고 다시 로그인을 받는다
//
//   ~/.myagent/google-oauth.json   Google Cloud에서 받은 클라이언트(데스크톱 앱) JSON. 주인님이 넣는다. git에 안 올라감
//   ~/.myagent/google-tokens.json  로그인 뒤 받은 토큰(access + refresh). 여기도 git 밖
//
// 처음 한 번:
//   PC 화면 설정 → "Google 로그인" → /oauth/google/start → Google 동의 화면 → /oauth/google/callback?code=… → 토큰 저장
// 그 뒤:
//   access token은 1시간짜리. 만료 1분 전이면 refresh token으로 새로 받는다(주인님은 다시 로그인하지 않는다)
//
// 보안
//   - PKCE: 로그인 시작 때 만든 비밀값(code_verifier)의 해시만 Google에 보내고, 코드를 바꿀 때 원본을 보낸다.
//     중간에서 코드를 가로채도 토큰으로 못 바꾼다
//   - state: 우리가 시작한 로그인의 답인지 확인한다(다른 사이트가 우리 콜백을 부르는 것을 막음)
//   - 로그인 시작·콜백은 이 PC에서만(컨트롤러가 확인)

const SCOPES = [
  // 캘린더 MCP가 요구하는 것(Google 문서 그대로)
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.freebusy',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  // Tasks MCP
  'https://www.googleapis.com/auth/tasks.readonly',
  'https://www.googleapis.com/auth/tasks',
  // Gmail MCP(공식). 읽기·검색, 초안 만들기, 라벨(읽음 표시 등). 보내기 권한(gmail.send)은 받지 않는다: 보내기는 주인님이 Gmail에서
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
];

interface ClientFile {
  installed?: { client_id: string; client_secret: string; auth_uri: string; token_uri: string };
}

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number; // ms
  scope?: string;
}

@Injectable()
export class GoogleOAuth {
  private readonly log = new Logger(GoogleOAuth.name);
  private readonly clientFile = path.join(AgentPaths.userConfigDir, 'google-oauth.json');
  private readonly tokenFile = path.join(AgentPaths.userConfigDir, 'google-tokens.json');
  private readonly pending = new Map<string, { verifier: string; at: number }>(); // state → PKCE 원본
  private readonly loginListeners = new Set<() => void>();
  private refreshing?: Promise<string | undefined>;

  get configured(): boolean {
    return !!this.client();
  }

  get loggedIn(): boolean {
    const t = this.readTokens();
    if (!t?.refresh_token) return false;
    const granted = new Set((t.scope ?? '').split(' '));
    return SCOPES.every((s) => granted.has(s)); // 새 권한(예: Gmail)이 추가됐으면 다시 로그인
  }

  get loginUrl(): string {
    return `http://localhost:${Runtime.port}/oauth/google/start`;
  }

  private get redirectUri(): string {
    // 데스크톱 앱 클라이언트는 localhost의 어느 포트·경로로든 돌아올 수 있다(Google의 loopback 규칙)
    return `http://localhost:${Runtime.port}/oauth/google/callback`;
  }

  onLogin(listener: () => void): () => void {
    this.loginListeners.add(listener);
    return () => this.loginListeners.delete(listener);
  }

  startUrl(): string | { error: string } {
    const c = this.client();
    if (!c) return { error: `${this.clientFile}이 없습니다. Google Cloud에서 받은 클라이언트 JSON을 이 이름으로 넣어 주세요.` };
    const state = randomBytes(16).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    this.pending.set(state, { verifier, at: Date.now() });
    for (const [k, v] of this.pending) if (Date.now() - v.at > 10 * 60_000) this.pending.delete(k); // 10분 지난 시작은 버린다
    const q = new URLSearchParams({
      client_id: c.client_id,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline', // refresh token을 받는다(1시간마다 다시 로그인하지 않게)
      prompt: 'consent', //      전에 허락한 적이 있어도 refresh token을 다시 받는다
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    return `${c.auth_uri}?${q}`;
  }

  async finish(code: string, state: string): Promise<{ ok: true } | { error: string }> {
    const c = this.client();
    const p = this.pending.get(state);
    if (!c) return { error: '클라이언트 파일이 없습니다.' };
    if (!p) return { error: '알 수 없는 로그인입니다. 설정에서 다시 시작해 주세요.' };
    this.pending.delete(state);
    const r = await fetch(c.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.client_id,
        client_secret: c.client_secret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: p.verifier,
      }),
    });
    const j = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error_description?: string; error?: string };
    if (!r.ok || !j.access_token) return { error: j.error_description ?? j.error ?? `HTTP ${r.status}` };
    this.saveTokens({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000, scope: j.scope });
    this.log.log(`Google 로그인 완료(권한: ${(j.scope ?? '').split(' ').length}개)`);
    for (const l of this.loginListeners) l();
    return { ok: true };
  }

  async token(): Promise<string | undefined> {
    // MCP SDK가 요청마다 부른다(AuthProvider.token). 만료가 가까우면 새로 받는다
    const t = this.readTokens();
    if (!t) return undefined;
    if (t.expires_at - Date.now() > 60_000) return t.access_token;
    return this.refresh();
  }

  async refresh(): Promise<string | undefined> {
    // 동시에 여러 요청이 만료를 보면 갱신은 한 번만
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async doRefresh(): Promise<string | undefined> {
    const c = this.client();
    const t = this.readTokens();
    if (!c || !t?.refresh_token) return undefined;
    const r = await fetch(c.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' }),
    });
    const j = (await r.json()) as { access_token?: string; expires_in?: number; error?: string };
    if (!r.ok || !j.access_token) {
      this.log.warn(`Google 토큰 갱신 실패: ${j.error ?? r.status}. 설정에서 다시 로그인해 주세요.`);
      if (j.error === 'invalid_grant') fs.rmSync(this.tokenFile, { force: true }); // 권한을 취소했거나 만료됨 → 다시 로그인
      return undefined;
    }
    this.saveTokens({ ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000 });
    return j.access_token;
  }

  private client(): ClientFile['installed'] | undefined {
    try {
      return (JSON.parse(fs.readFileSync(this.clientFile, 'utf8')) as ClientFile).installed;
    } catch {
      return undefined;
    }
  }

  private readTokens(): Tokens | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.tokenFile, 'utf8')) as Tokens;
    } catch {
      return undefined;
    }
  }

  private saveTokens(t: Tokens): void {
    fs.writeFileSync(this.tokenFile, JSON.stringify(t, null, 2), { mode: 0o600 });
  }
}

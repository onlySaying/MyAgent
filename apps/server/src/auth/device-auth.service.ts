import { Inject, Injectable, Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import { REDIS, type RedisClient } from '../realtime/redis-client.js';

// 밖에서 접속하는 기기의 인증입니다. (실시간 동기화 C단계, docs/design/realtime-redis.md 4절)
//
// 누가 "이 PC"인가
//   서버는 127.0.0.1에만 열려 있다. 밖(iPhone·iPad)에서 오는 요청은 tailscale serve가 받아 127.0.0.1로 넘겨 준다.
//   그래서 주소만 보면 전부 이 PC에서 온 것처럼 보인다. tailscale serve는 넘겨 줄 때 X-Forwarded-For와
//   Tailscale-User-Login 헤더를 붙이므로, 이 헤더가 있으면 "밖"으로 본다(이 PC의 다른 프로그램은 이미 믿는 대상이다).
//
// 밖에서 온 요청은 기기 쿠키가 있어야 한다
//   쿠키 = "<기기 id>.<비밀값>". DB에는 비밀값의 SHA-256만 둔다. HttpOnly(화면의 JS가 못 읽음), SameSite=Strict
//   쿠키 하나로 화면(HTML/JS), 이미지(/images), WebSocket을 모두 인증한다(<img>에는 헤더를 붙일 수 없어서 쿠키가 맞다)
//
// 페어링(기기 추가)
//   PC 화면에서 "기기 추가" → 1회용 코드(8자, 30분) → 새 기기에서 /pair에 코드 입력 → 쿠키를 받는다
//   코드는 Redis pair:{코드} EX 1800에 두고 GETDEL로 꺼낸다(한 번 쓰면 사라짐, TTL이 딱 맞는 자리). Redis가 없으면 메모리
//   코드를 만들 수 있는 것은 이 PC 화면뿐이다(폰을 잃어버려도 그 폰으로 기기를 더 늘릴 수 없다)
//
// 같은 PC의 다른 사이트(Origin 검사)
//   브라우저는 다른 사이트에서도 ws://127.0.0.1로 연결을 열 수 있다. "이 PC니까 믿는다"만으로는
//   악성 사이트가 노이·시안에게 일을 시킬 수 있었다. 브라우저가 붙이는 Origin이 우리 화면이 아니면 거절한다

export const DEVICE_COOKIE = 'myagent_device';
const CODE_TTL_SEC = 1800; // 코드 수명 30분. 5분이면 폰에서 Tailscale 켜고 QR 찍는 사이에 끝나 버렸다
const FAIL_WINDOW_SEC = 300; // 틀린 코드를 세는 창(코드 수명과 따로 둔다)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 글자(0, O, 1, I) 뺌. 32글자 × 8자리 = 40비트
const MAX_FAILS = 10; //       5분 동안 한 주소에서 틀린 코드 10번이면 막는다
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173']; // Vite 개발 서버

export type AuthResult = { local: true } | { local: false; deviceId: string; name: string };

type Req = Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } };

@Injectable()
export class DeviceAuth {
  private readonly log = new Logger(DeviceAuth.name);
  private readonly memCodes = new Map<string, number>(); //  Redis가 없을 때: 코드 → 만료 시각
  private readonly memFails = new Map<string, { n: number; until: number }>();
  private tailnetUrl?: string | null;

  constructor(
    private readonly repo: MemoryRepository,
    @Inject(REDIS) private readonly redis: RedisClient | null,
  ) {}

  // ── 누구인가 ──

  isLocal(req: Req): boolean {
    const a = req.socket.remoteAddress ?? '';
    const loopback = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
    const h = req.headers;
    return loopback && !h['x-forwarded-for'] && !h['tailscale-user-login'] && !h['x-forwarded-host'];
  }

  clientIp(req: Req): string {
    const f = req.headers['x-forwarded-for'];
    return (Array.isArray(f) ? f[0] : f)?.split(',')[0].trim() || req.socket.remoteAddress || '?';
  }

  originAllowed(req: Req): boolean {
    // Origin이 없으면 브라우저가 아니다(측정 스크립트, Teammate). 브라우저면 우리 화면의 주소여야 한다
    const origin = req.headers.origin;
    if (!origin) return true;
    if (DEV_ORIGINS.includes(origin)) return true;
    const host = req.headers['x-forwarded-host'] ?? req.headers.host;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  authorize(req: Req): AuthResult | null {
    if (this.isLocal(req)) return { local: true };
    const raw = parseCookies(req.headers.cookie)[DEVICE_COOKIE];
    const [id, secret] = raw?.split('.') ?? [];
    if (!id || !secret) return null;
    const row = this.repo.pairedDevice(id);
    if (!row) return null; // 없거나 해제됨
    const a = Buffer.from(sha256(secret), 'hex');
    const b = Buffer.from(row.tokenHash, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null; // 비교 시간으로 맞는 글자 수를 알아내지 못하게
    return { local: false, deviceId: row.id, name: row.name };
  }

  touch(deviceId: string): void {
    this.repo.touchPairedDevice(deviceId);
  }

  // ── 페어링 ──

  async createCode(): Promise<{ code: string; expiresAt: string; url?: string }> {
    const bytes = randomBytes(8);
    const code = [...bytes].map((b) => CODE_ALPHABET[b % 32]).join('');
    if (this.redis) await this.redis.set(`pair:${code}`, '1', { expiration: { type: 'EX', value: CODE_TTL_SEC } });
    else this.memCodes.set(code, Date.now() + CODE_TTL_SEC * 1000);
    const base = await this.tailnetBase();
    return { code, expiresAt: new Date(Date.now() + CODE_TTL_SEC * 1000).toISOString(), url: base ? `${base}/pair?code=${code}` : undefined };
  }

  async redeem(code: string, name: string, ip: string): Promise<{ cookie: string; deviceId: string } | { error: string }> {
    if (await this.blocked(ip)) return { error: '틀린 코드가 너무 많습니다. 5분 뒤 다시 해 주세요.' };
    const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    let ok = false;
    if (this.redis) ok = (await this.redis.getDel(`pair:${c}`)) !== null; // 꺼내면서 지운다: 같은 코드로 두 기기가 붙지 못한다
    else {
      const until = this.memCodes.get(c);
      this.memCodes.delete(c);
      ok = !!until && until > Date.now();
    }
    if (!ok) {
      await this.fail(ip);
      return { error: '코드가 틀렸거나 30분이 지났습니다. PC에서 새 코드를 받아 주세요.' };
    }
    const deviceId = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    this.repo.addPairedDevice(deviceId, name.trim().slice(0, 32) || '기기', sha256(secret));
    this.log.log(`기기 페어링: ${name} (${ip})`);
    return { cookie: `${deviceId}.${secret}`, deviceId };
  }

  private async blocked(ip: string): Promise<boolean> {
    if (this.redis) return Number((await this.redis.get(`pairfail:${ip}`)) ?? 0) >= MAX_FAILS;
    const f = this.memFails.get(ip);
    return !!f && f.until > Date.now() && f.n >= MAX_FAILS;
  }

  private async fail(ip: string): Promise<void> {
    if (this.redis) {
      const n = await this.redis.incr(`pairfail:${ip}`);
      if (n === 1) await this.redis.expire(`pairfail:${ip}`, FAIL_WINDOW_SEC); // 첫 실패부터 5분 창
      return;
    }
    const f = this.memFails.get(ip);
    if (!f || f.until < Date.now()) this.memFails.set(ip, { n: 1, until: Date.now() + FAIL_WINDOW_SEC * 1000 });
    else f.n++;
  }

  private tailnetBase(): Promise<string | null> {
    // tailscale serve 주소(https://<PC>.<tailnet>.ts.net). tailscale이 없으면 null → 화면은 코드만 보여 준다
    if (this.tailnetUrl !== undefined) return Promise.resolve(this.tailnetUrl);
    return new Promise((resolve) => {
      // 서버가 Tailscale 설치 전에 켜졌으면 PATH에 없다. Windows는 설치 경로를 직접 쓴다
      const exe = process.platform === 'win32' ? path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale';
      execFile(exe, ['status', '--json'], { timeout: 3000, windowsHide: true }, (err, out) => {
        let url: string | null = null;
        if (!err) {
          try {
            const dns = (JSON.parse(out) as { Self?: { DNSName?: string } }).Self?.DNSName?.replace(/\.$/, '');
            if (dns) url = `https://${dns}`;
          } catch {
            /* 모르면 null */
          }
        }
        if (url) this.tailnetUrl = url; // 찾았을 때만 기억한다(설치 전에 물었으면 다음에 다시 묻는다)
        resolve(url);
      });
    });
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header?.split(';') ?? []) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

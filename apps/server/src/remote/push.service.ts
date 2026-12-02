import { Body, Controller, Delete, Get, HttpException, Injectable, Logger, Post } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { AgentPaths } from '../core/agent-paths.js';

// 휴대폰 푸시 알림(웹 푸시)입니다. 화면을 꺼 둬도 아침 브리핑·조건 알림·일정 알림이 휴대폰에 온다.
//   아이폰: 홈 화면에 추가한 웹 앱에서 "알림 켜기"를 누르면(iOS 16.4+) 구독이 서버에 저장된다
//   서버는 VAPID 키로 서명해 Apple·Google 푸시 서버에 보낸다(내용은 암호화돼서 푸시 서버는 못 읽는다)
//   화면을 보고 있으면 서비스 워커가 알림을 띄우지 않는다(public/sw.js)
//
// ~/.myagent/vapid.json  : 서명 키(처음 켤 때 만든다, 저장소 밖)
// ~/.myagent/push-subs.json : 구독 목록(기기마다). 410·404(구독 해지됨)이 오면 지운다

const VAPID_FILE = path.join(AgentPaths.userConfigDir, 'vapid.json');
const SUBS_FILE = path.join(AgentPaths.userConfigDir, 'push-subs.json');

interface Sub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  name?: string;
  at: string;
}

@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);
  readonly publicKey: string;

  constructor() {
    let keys: { publicKey: string; privateKey: string };
    try {
      keys = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as typeof keys;
    } catch {
      keys = webpush.generateVAPIDKeys();
      fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2), { mode: 0o600 });
    }
    this.publicKey = keys.publicKey;
    // 애플 푸시 서버는 연락처가 localhost면 403(BadJwtToken)으로 거절한다. 개인 주소는 넣지 않는다(PUSH_SUBJECT로 바꿀 수 있다)
    webpush.setVapidDetails(process.env.PUSH_SUBJECT ?? 'mailto:noreply@example.com', keys.publicKey, keys.privateKey);
  }

  get count(): number {
    return this.read().length;
  }

  subscribe(sub: Sub): void {
    const list = this.read().filter((s) => s.endpoint !== sub.endpoint);
    this.save([...list, sub]);
    this.log.log(`푸시 구독: ${sub.name ?? '기기'} (총 ${list.length + 1})`);
  }

  unsubscribe(endpoint: string): void {
    this.save(this.read().filter((s) => s.endpoint !== endpoint));
  }

  // 모든 구독 기기에 보낸다. tag가 같으면 휴대폰에서 앞 알림을 바꿔 쓴다(같은 일로 여러 개 쌓이지 않게)
  async send(title: string, body: string, opts: { tag?: string; url?: string } = {}): Promise<number> {
    const subs = this.read();
    if (!subs.length) return 0;
    const payload = JSON.stringify({ title, body: body.slice(0, 300), tag: opts.tag, url: opts.url ?? '/' });
    let ok = 0;
    const dead: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 3600, urgency: 'normal' });
          ok++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) dead.push(s.endpoint);
          else this.log.warn(`푸시 실패(${s.name ?? '기기'}): ${code ?? ''} ${(e as Error).message} ${String((e as { body?: string }).body ?? '').slice(0, 120)}`);
        }
      }),
    );
    if (dead.length) this.save(this.read().filter((s) => !dead.includes(s.endpoint)));
    return ok;
  }

  private read(): Sub[] {
    try {
      return JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')) as Sub[];
    } catch {
      return [];
    }
  }

  private save(list: Sub[]): void {
    fs.writeFileSync(SUBS_FILE, JSON.stringify(list, null, 2), { mode: 0o600 });
  }
}

// 화면이 부르는 주소(기기 인증 뒤, main.ts). 구독 저장·해지, 공개 키, 시험 알림
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  key(): { publicKey: string; subscribed: number } {
    return { publicKey: this.push.publicKey, subscribed: this.push.count };
  }

  @Post('subscribe')
  subscribe(@Body() body: { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; name?: string }): { ok: true } {
    const s = body?.subscription;
    if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw new HttpException('bad subscription', 400);
    this.push.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, name: body.name?.slice(0, 40), at: new Date().toISOString() });
    return { ok: true };
  }

  @Delete('subscribe')
  unsubscribe(@Body() body: { endpoint?: string }): { ok: true } {
    if (body?.endpoint) this.push.unsubscribe(body.endpoint);
    return { ok: true };
  }

  @Post('test')
  async test(): Promise<{ sent: number }> {
    return { sent: await this.push.send('노이', '알림 시험이에요! 이게 보이면 푸시 알림이 잘 와요.', { tag: 'test' }) };
  }
}

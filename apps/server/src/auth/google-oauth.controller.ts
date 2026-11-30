import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { DeviceAuth } from './device-auth.service.js';
import { GoogleOAuth } from './google-oauth.service.js';

// Google 로그인 시작과 돌아오는 곳. 이 PC에서만 열린다(밖의 기기에서 주인님 Google 계정을 연결하지 못하게).

type Res = { status: (n: number) => Res; type: (t: string) => Res; send: (s: string) => void; redirect: (u: string) => void };
type Req = IncomingMessage & { socket: { remoteAddress?: string } };

const page = (title: string, body: string) =>
  `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font-family:system-ui;background:#0f1117;color:#e6e6e6;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">` +
  `<div style="max-width:420px;padding:24px;border:1px solid #ffffff1a;border-radius:14px;background:#151820"><h2 style="margin-top:0">${title}</h2><p>${body}</p></div></body></html>`;

@Controller('oauth/google')
export class GoogleOAuthController {
  constructor(
    private readonly google: GoogleOAuth,
    private readonly auth: DeviceAuth,
  ) {}

  @Get('start')
  start(@Req() req: Req, @Res() res: Res): void {
    if (!this.auth.isLocal(req)) return void res.status(403).type('html').send(page('PC에서만', 'Google 연결은 서버 PC에서만 할 수 있습니다.'));
    const url = this.google.startUrl();
    if (typeof url !== 'string') return void res.status(400).type('html').send(page('준비가 안 됐어요', url.error));
    res.redirect(url);
  }

  @Get('callback')
  async callback(@Req() req: Req, @Query('code') code: string | undefined, @Query('state') state: string | undefined, @Query('error') error: string | undefined, @Res() res: Res): Promise<void> {
    if (!this.auth.isLocal(req)) return void res.status(403).type('html').send(page('PC에서만', 'Google 연결은 서버 PC에서만 할 수 있습니다.'));
    if (error || !code || !state) return void res.status(400).type('html').send(page('연결하지 않았어요', `Google이 돌려준 답: ${(error ?? '코드 없음').replace(/[<>&]/g, '')}`));
    const r = await this.google.finish(code, state);
    if ('error' in r) return void res.status(400).type('html').send(page('연결 실패', r.error.replace(/[<>&]/g, '')));
    res.type('html').send(page('Google 연결 완료', '이제 노이·시안이 캘린더와 할 일을 볼 수 있어요. 이 창은 닫아도 됩니다.'));
  }
}

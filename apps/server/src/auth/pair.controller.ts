import { Body, Controller, Get, Post, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { DEVICE_COOKIE, DeviceAuth } from './device-auth.service.js';

// 새 기기가 코드를 넣는 페이지입니다(/pair). 인증 전에도 열려야 해서 React 화면과 따로, 서버가 HTML을 바로 만듭니다.
// 쿠키를 받으면 / 로 보내고, 그다음부터는 평소 화면이 열린다.

type Res = {
  status: (n: number) => Res;
  type: (t: string) => Res;
  send: (s: string) => void;
  setHeader: (k: string, v: string) => void;
  redirect: (url: string) => void;
};
type Req = IncomingMessage & { socket: { remoteAddress?: string } };

@Controller('pair')
export class PairController {
  constructor(private readonly auth: DeviceAuth) {}

  @Get()
  page(@Query('code') code: string | undefined, @Res() res: Res): void {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(page(code ?? ''));
  }

  @Post()
  async redeem(@Req() req: Req, @Body() body: { code?: string; name?: string }, @Res() res: Res): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    if (!this.auth.originAllowed(req)) return void res.status(403).type('html').send(page('', '다른 사이트에서 보낸 요청은 받지 않습니다.'));
    const r = await this.auth.redeem(String(body.code ?? ''), String(body.name ?? ''), this.auth.clientIp(req));
    if ('error' in r) return void res.status(400).type('html').send(page(String(body.code ?? ''), r.error));
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''; // tailscale serve(HTTPS)로 들어왔으면 HTTPS에서만 보내게
    res.setHeader('Set-Cookie', `${DEVICE_COOKIE}=${r.cookie}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict${secure}`);
    // 1년. HttpOnly: 화면의 JS가 읽지 못한다(혹시 XSS가 있어도 토큰은 못 훔친다). SameSite=Strict: 다른 사이트에서 오는 요청에는 안 붙는다
    res.redirect('/');
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function page(code: string, error?: string): string {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MyAgent 기기 연결</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#e6e6e6;font-family:system-ui,-apple-system,sans-serif}
  form{width:min(90vw,360px);display:flex;flex-direction:column;gap:12px;padding:24px;border:1px solid #ffffff1a;border-radius:14px;background:#151820}
  h1{margin:0 0 4px;font-size:20px} p{margin:0;color:#ffffff99;font-size:14px;line-height:1.5}
  label{font-size:13px;color:#ffffff80} input{font-size:18px;padding:10px 12px;border-radius:8px;border:1px solid #ffffff26;background:#0f1117;color:#fff}
  #code{letter-spacing:4px;text-transform:uppercase;font-family:ui-monospace,monospace}
  button{font-size:16px;padding:12px;border:0;border-radius:8px;background:#0ea5e9;color:#fff;font-weight:600}
  .err{color:#f87171}
</style></head>
<body><form method="post" action="/pair">
  <h1>노이·시안에 이 기기 연결</h1>
  <p>PC 화면의 설정 → <b>기기 추가</b>에 나온 8자리 코드를 넣어 주세요. 코드는 30분 동안 한 번만 쓸 수 있습니다.</p>
  ${error ? `<p class="err">${esc(error)}</p>` : ''}
  <label for="code">코드</label>
  <input id="code" name="code" value="${esc(code)}" maxlength="12" autocomplete="one-time-code" required>
  <label for="name">이 기기 이름</label>
  <input id="name" name="name" maxlength="32" required>
  <button type="submit">연결</button>
</form>
<script>
  // 기기 이름 짐작(화면의 device.ts와 같은 규칙)
  var ua = navigator.userAgent, n = 'PC';
  if (/iPhone/.test(ua)) n = 'iPhone';
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) n = 'iPad';
  else if (/Android/.test(ua)) n = /Mobile/.test(ua) ? 'Android 폰' : 'Android 태블릿';
  document.getElementById('name').value = n;
</script>
</body></html>`;
}

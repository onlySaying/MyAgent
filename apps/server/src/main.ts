import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AppModule } from './app.module.js';
import { GatewayModule } from './gateway/gateway.module.js';
import { AgentPaths } from './core/agent-paths.js';
import { AgentSettings } from './core/agent-settings.js';
import { Runtime } from './core/runtime.js';
import { workboardGateway } from './shared-work/gateway.js';
import { DeviceAuth } from './auth/device-auth.service.js';
import { VOICE_CACHE } from './voice/tts.service.js';
import { OFFICE_DIR } from './tool/tools/office.tool.js';
import { ROUTE_DIR } from './tool/tools/route.tool.js';

// 서버 시작점입니다. (교재 6장 Program.cs → 8.2절: 작업 폴더와 포트)
//
// 실행 인자:
//   --workspace <폴더>   작업 폴더. 없으면 저장소의 Workspace 폴더(개발용 기본값)
//   --port <번호>        포트. 없으면 작업 폴더 settings.json의 ports.agent (기본 55558)
// settings.json과 tsconfig.json은 시작할 때 한 번 읽습니다. 고친 뒤에는 서버를 다시 시작하세요.

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: { workspace: { type: 'string' }, port: { type: 'string' }, role: { type: 'string' }, node: { type: 'string' } },
  strict: false,
});

AgentPaths.initialize((args.workspace as string | undefined) ?? process.env.MYAGENT_WORKSPACE ?? path.resolve(here, '../../../Workspace'));
Runtime.initialize(process.env.MYAGENT_TEAMMATE);
Runtime.setRole((args.role as string | undefined) ?? process.env.MYAGENT_ROLE, (args.node as string | undefined) ?? process.env.MYAGENT_NODE);
// 실시간 동기화 D단계: --role gateway --node gw1 --port 55559 이면 노이·시안 없이 연결만 받는 게이트웨이로 켠다
// Team Lead가 이 프로세스를 Teammate로 띄웠으면 환경 변수에 팀 정보가 있다(교재 18장).

const HOST = process.env.HOST ?? '127.0.0.1';
// 지금은 이 PC에서만 접속한다. iPad·iPhone을 붙일 때 Tailscale 주소로 넓힌다.

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(Runtime.role === 'gateway' ? GatewayModule : AppModule);
  const settings = app.get(AgentSettings).data;
  const port = Number(args.port ?? process.env.PORT ?? settings.ports.agent);

  // 밖(tailscale serve)에서 온 요청은 기기 쿠키가 있어야 한다(실시간 동기화 C단계). 정적 파일·이미지·API 모두 이 문을 지난다
  // 그래서 화면 파일보다 먼저 건다. /pair(코드 넣는 페이지)만 쿠키 없이 열린다. /mcp(Claude Code가 부르는 곳)는 이 PC에서만
  const auth = app.get(DeviceAuth);
  app.use((req: Parameters<DeviceAuth['authorize']>[0] & { method: string; path: string }, res: { status: (n: number) => { send: (b: string) => void }; redirect: (u: string) => void }, next: () => void) => {
    if (auth.isLocal(req)) return next();
    if (req.path === '/pair') return next();
    if (req.path.startsWith('/mcp')) return res.status(403).send('MCP is only available on this PC.');
    if (auth.authorize(req)) return next();
    if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) return res.redirect('/pair'); // 브라우저가 페이지를 열 때만. 이미지·API는 401
    res.status(401).send('Pair this device first: /pair');
  });

  // React 빌드 결과(apps/web/dist)가 있으면 같은 주소에서 내보낸다.
  // 화면과 WebSocket이 같은 출처라 CORS가 필요 없다. 개발 중에는 Vite 개발 서버가 /ws를 이 서버로 넘긴다.
  // 캐릭터 그림(SD 동작 프레임·표정)과 마스코트 대사 파일. 웹 화면의 캐릭터 띠(아이폰·아이패드)가 PC 마스코트와 같은 것을 쓴다
  const chars = path.resolve(here, '../../../assets/characters');
  if (fs.existsSync(chars)) app.useStaticAssets(chars, { prefix: '/characters/' });
  const mascotData = path.resolve(here, '../../mascot/Assets/StreamingAssets');
  if (fs.existsSync(mascotData)) app.useStaticAssets(mascotData, { prefix: '/mascot-data/' });
  // 노이·시안 목소리 파일(TtsService가 만든 wav). 저장소 밖 ~/.myagent/voice/cache
  fs.mkdirSync(VOICE_CACHE, { recursive: true });
  app.useStaticAssets(VOICE_CACHE, { prefix: '/voice/', maxAge: '1d' });
  // office Tool이 고친 파일·슬라이드 미리보기(~/.myagent/office). 기기 인증 뒤
  fs.mkdirSync(OFFICE_DIR, { recursive: true });
  app.useStaticAssets(OFFICE_DIR, { prefix: '/office/' });
  fs.mkdirSync(ROUTE_DIR, { recursive: true });
  app.useStaticAssets(ROUTE_DIR, { prefix: '/routes/' }); // 동선 지도 카드의 경로 좌표

  if (Runtime.role === 'gateway') {
    const corePort = Number(process.env.MYAGENT_CORE_PORT ?? settings.ports.agent);
    app.use('/api/workboard', workboardGateway(corePort === port ? 0 : corePort));
  }

  const webDist = path.resolve(here, '../../web/dist');
  if (fs.existsSync(webDist)) {
    // index.html은 늘 새로 확인하게(no-cache). 아이폰 홈 화면 앱·Safari가 예전 화면을 계속 보여 주던 문제.
    // assets/ 아래는 이름에 내용 해시가 붙어 바뀌면 이름도 바뀌므로 오래 둬도 된다
    app.useStaticAssets(webDist, {
      setHeaders: (res: { setHeader: (k: string, v: string) => void }, file: string) =>
        res.setHeader('Cache-Control', file.endsWith('.html') || file.endsWith('.webmanifest') ? 'no-cache' : file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    app.use((req: { method: string; path: string }, res: { sendFile: (p: string) => void; setHeader: (k: string, v: string) => void }, next: () => void) => {
      // /pair는 서버가 직접 만드는 코드 입력 페이지(PairController). React 화면으로 가로채면 쿠키 없는 기기는 JS가 401이라 흰 화면이 된다
      if (req.method === 'GET' && !req.path.startsWith('/ws') && !req.path.startsWith('/health') && !req.path.startsWith('/api/workboard') && !req.path.startsWith('/mail-work') && !req.path.startsWith('/images') && !req.path.startsWith('/mcp') && req.path !== '/pair' && req.path !== '/map-config' && !req.path.startsWith('/push/') && !req.path.startsWith('/oauth') && !path.extname(req.path)) {
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(path.join(webDist, 'index.html'));
      }
      next();
    });
  }

  app.enableShutdownHooks();
  Runtime.setPort(port);
  await app.listen(port, HOST);
  const who = Runtime.role === 'gateway' ? `게이트웨이 ${Runtime.node}` : Runtime.teammate ? `Teammate ${Runtime.teammate.name} @ ${Runtime.teammate.team}` : settings.agents.map((a) => a.name).join(', ');
  console.log(`MyAgent 서버 (${who}): http://${HOST}:${port}  (WebSocket: /ws)`);
  console.log(`작업 폴더: ${AgentPaths.rootPath}`); // settings.json과 Skill(.myagent/skills)은 시작할 때 한 번만 읽는다. 고치면 서버를 다시 켠다. 대화는 memory.db에서 되살린다
}

await bootstrap();

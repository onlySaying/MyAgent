import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AppModule } from './app.module.js';
import { AgentPaths } from './core/agent-paths.js';
import { AgentSettings } from './core/agent-settings.js';
import { Runtime } from './core/runtime.js';

// 서버 시작점입니다. (교재 6장 Program.cs → 8.2절: 작업 폴더와 포트)
//
// 실행 인자:
//   --workspace <폴더>   작업 폴더. 없으면 저장소의 Workspace 폴더(개발용 기본값)
//   --port <번호>        포트. 없으면 작업 폴더 settings.json의 ports.agent (기본 55558)
// settings.json과 tsconfig.json은 시작할 때 한 번 읽습니다. 고친 뒤에는 서버를 다시 시작하세요.

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: { workspace: { type: 'string' }, port: { type: 'string' } },
  strict: false,
});

AgentPaths.initialize((args.workspace as string | undefined) ?? process.env.MYAGENT_WORKSPACE ?? path.resolve(here, '../../../Workspace'));
Runtime.initialize(process.env.MYAGENT_TEAMMATE);
// Team Lead가 이 프로세스를 Teammate로 띄웠으면 환경 변수에 팀 정보가 있다(교재 18장).

const HOST = process.env.HOST ?? '127.0.0.1';
// 지금은 이 PC에서만 접속한다. iPad·iPhone을 붙일 때 Tailscale 주소로 넓힌다.

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const settings = app.get(AgentSettings).data;
  const port = Number(args.port ?? process.env.PORT ?? settings.ports.agent);

  // React 빌드 결과(apps/web/dist)가 있으면 같은 주소에서 내보낸다.
  // 화면과 WebSocket이 같은 출처라 CORS가 필요 없다. 개발 중에는 Vite 개발 서버가 /ws를 이 서버로 넘긴다.
  const webDist = path.resolve(here, '../../web/dist');
  if (fs.existsSync(webDist)) {
    app.useStaticAssets(webDist);
    app.use((req: { method: string; path: string }, res: { sendFile: (p: string) => void }, next: () => void) => {
      if (req.method === 'GET' && !req.path.startsWith('/ws') && !req.path.startsWith('/health') && !req.path.startsWith('/images') && !req.path.startsWith('/mcp') && !path.extname(req.path))
        return res.sendFile(path.join(webDist, 'index.html'));
      next();
    });
  }

  app.enableShutdownHooks();
  Runtime.setPort(port);
  await app.listen(port, HOST);
  const who = Runtime.teammate ? `Teammate ${Runtime.teammate.name} @ ${Runtime.teammate.team}` : settings.agents.map((a) => a.name).join(', ');
  console.log(`MyAgent 서버 (${who}): http://${HOST}:${port}  (WebSocket: /ws)`);
  console.log(`작업 폴더: ${AgentPaths.rootPath}`); // settings.json과 Skill(.myagent/skills)은 시작할 때 한 번만 읽는다. 고치면 서버를 다시 켠다. 대화는 memory.db에서 되살린다
}

await bootstrap();

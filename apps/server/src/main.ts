import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppModule } from './app.module.js';

// 서버 시작점입니다. (교재 6장 Program.cs: 콘솔 프로그램을 웹 서버로)

const PORT = Number(process.env.PORT ?? 55558);
const HOST = process.env.HOST ?? '127.0.0.1';
// 지금은 이 PC에서만 접속한다. iPad·iPhone을 붙일 때 Tailscale 주소로 넓힌다.

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // React 빌드 결과(apps/web/dist)가 있으면 같은 주소에서 내보낸다.
  // 화면과 WebSocket이 같은 출처라 CORS가 필요 없다. 개발 중에는 Vite 개발 서버가 /ws를 이 서버로 넘긴다.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = path.resolve(here, '../../web/dist');
  if (fs.existsSync(webDist)) {
    app.useStaticAssets(webDist);
    app.use((req: { method: string; path: string }, res: { sendFile: (p: string) => void }, next: () => void) => {
      // 화면 주소(React 라우팅)는 모두 index.html로
      if (req.method === 'GET' && !req.path.startsWith('/ws') && !req.path.startsWith('/health') && !path.extname(req.path))
        return res.sendFile(path.join(webDist, 'index.html'));
      next();
    });
  }

  app.enableShutdownHooks();
  await app.listen(PORT, HOST);
  console.log(`MyAgent 서버: http://${HOST}:${PORT}  (WebSocket: /ws)`);
}

await bootstrap();

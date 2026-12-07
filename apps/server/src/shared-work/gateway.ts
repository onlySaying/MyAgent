import { request } from 'node:http';
import type { RequestHandler } from 'express';

// The gateway authenticates devices in main.ts. Workboard sessions and SQLite writes live on the core.
export function workboardGateway(corePort: number): RequestHandler {
  return (req, res) => {
    if (!Number.isInteger(corePort) || corePort <= 0 || corePort > 65535) {
      res.sendStatus(503);
      return;
    }
    const headers: Record<string, string | string[]> = {};
    for (const key of [
      'host',
      'cookie',
      'origin',
      'accept',
      'content-type',
      'content-length',
      'x-myagent-work',
      'x-forwarded-host',
      'x-forwarded-for',
      'x-forwarded-proto',
      'tailscale-user-login',
    ]) {
      const v = req.headers[key];
      if (v !== undefined) headers[key] = v;
    }
    const upstream = request(
      {
        hostname: '127.0.0.1',
        port: corePort,
        path: req.originalUrl,
        method: req.method,
        headers,
      },
      (response) => {
        res.statusCode = response.statusCode ?? 502;
        for (const key of [
          'content-type',
          'set-cookie',
          'cache-control',
          'x-accel-buffering',
        ]) {
          const v = response.headers[key];
          if (v !== undefined) res.setHeader(key, v);
        }
        res.flushHeaders();
        response.on('error', () => res.destroy());
        response.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent)
        res.status(503).json({ message: '작업 서버에 연결하는 중이에요.' });
      else res.destroy();
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  };
}

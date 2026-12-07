import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import { validateUrl, isPublicAddress } from '../tool/tools/web-fetch.tool.js';

export function postingUrl(input: string) {
  const checked = validateUrl(input);
  if ('error' in checked) throw Error(checked.error);
  const url = new URL(checked.href);
  if (url.port || net.isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.'))
    throw Error('공개 채용 사이트의 HTTPS 링크를 사용해 주세요.');
  url.hash = '';
  return url.href;
}

export async function readJobPage(input: string, signal?: AbortSignal) {
  let link = postingUrl(input);
  const timeout = AbortSignal.timeout(12000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  for (let hop = 0; hop < 5; hop++) {
    const target = new URL(link);
    const addresses = await dns.lookup(target.hostname, { all: true });
    stop.throwIfAborted();
    if (
      !addresses.length ||
      addresses.some((a) => !isPublicAddress(a.address) || (a.family === 6 && !/^[23]/i.test(a.address)))
    )
      throw Error('공개 채용 사이트 주소만 확인할 수 있어요.');
    const address = addresses.find((a) => a.family === 4) ?? addresses[0];
    // Dial the address just checked; keep the original host for TLS and virtual hosting.
    const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      https
        .get(
          {
            hostname: address.address,
            servername: target.hostname,
            agent: false,
            path: target.pathname + target.search,
            headers: { host: target.host, accept: 'text/html', 'accept-encoding': 'identity' },
            signal: stop,
          },
          resolve,
        )
        .on('error', reject);
    });
    try {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        link = postingUrl(new URL(res.headers.location, link).href);
        continue;
      }
      if (code !== 200) throw Error('공고를 확인할 수 없어요 (HTTP ' + code + ').');
      if (!/html/i.test(String(res.headers['content-type']))) throw Error('HTML 공고 페이지가 아니에요.');
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res) {
        const buf = Buffer.from(chunk);
        size += buf.length;
        if (size > 3_000_000) throw Error('공고 페이지가 너무 커요.');
        chunks.push(buf);
      }
      const bytes = Buffer.concat(chunks);
      const label =
        /charset=["']?([\w-]+)/i.exec(String(res.headers['content-type']))?.[1] ??
        /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 3000).toString('latin1'))?.[1] ??
        'utf-8';
      return { html: new TextDecoder(label).decode(bytes), url: link };
    } finally {
      res.destroy();
    }
  }
  throw Error('공고 주소가 여러 번 바뀌었어요. 최종 주소를 사용해 주세요.');
}

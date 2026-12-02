import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MessageType, type ChatAudioData, type VoiceAudience } from '@myagent/protocol';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { takeEmotion, type Emotion } from './emotion-tags.js';

// 노이·시안의 목소리입니다. 답이 흘러나오는 동안 문장이 끝날 때마다 목소리 서버(GPT-SoVITS, scripts/voice/tts_server.py)에
// 그 문장을 보내 wav를 받고, 모든 기기에 chat.audio로 "이 파일을 틀어라"를 알린다. 답 전체가 끝날 때까지 기다리지 않으니 첫 소리가 빠르다.
//
//   - 목소리 서버가 꺼져 있으면 아무것도 하지 않는다(글만). 30초마다 다시 확인한다
//   - 말로 읽기 어색한 것은 뺀다: 코드 블록, 링크 주소, 마크다운 기호, 이모지.
//   - 순서: 문장마다 합성 시간이 달라도 seq 순서로 방송한다(합성은 한 번에 하나)
//   - 누가 틀까(audience): 휴대폰에서 보낸 말이면 휴대폰(remote). PC에서 보냈으면 마스코트가 있을 때 마스코트, 없으면 PC 웹 화면.
//     같은 PC에서 마스코트와 웹 화면이 둘 다 틀면 소리가 겹친다
//   - 파일은 ~/.myagent/voice/cache/ (저장소 밖). 최근 CACHE_KEEP개만 남긴다. /voice/{파일}로 내보낸다(기기 인증을 거친다)

const TTS_URL = process.env.TTS_URL ?? 'http://127.0.0.1:9880';
const MAX_BATCH_CHARS = 160;
const CACHE_KEEP = 300;
export const VOICE_CACHE = path.join(os.homedir(), '.myagent', 'voice', 'cache');

interface Utterance {
  agentId: string;
  pending: string; // 아직 문장이 안 끝난 글
  inCode: boolean; // ``` 코드 블록 안
  seq: number;
  audience: VoiceAudience;
  batch: string; // 아직 안 보낸 짧은 문장 묶음(BATCH_CHARS가 되면 한 번에)
  emotion?: Emotion; // 지금 읽는 감정(답 안의 〔걱정〕 표시로 바뀐다). 묶음 하나는 한 감정
  batchEmotion?: Emotion;
  muted?: boolean; // 출처 목록(Sources:)부터는 읽지 않는다
}

// 첫 문장은 바로(첫 소리가 늦지 않게), 그 뒤는 짧은 문장을 이 글자 수까지 묶어 한 번에 만든다.
// 목소리 서버는 요청마다 고정으로 드는 시간이 있어서(CosyVoice) 문장마다 보내면 문장 사이에 텀이 길었다
const BATCH_CHARS = 45;

// 첫 조각으로 먼저 읽을 앞부분. 쉼표가 가까이 있으면 거기까지, 없으면 20자 안쪽의 띄어쓰기에서 끊는다. 짧은 문장은 그대로 둔다('')
// 너무 짧으면(6자 미만) 목소리 모델이 소리를 거의 못 만들 때가 있어 그보다는 길게
function firstBite(text: string): string {
  if (text.length <= 26) return '';
  const comma = text.slice(0, 28).search(/[,，]/);
  if (comma >= 6) return text.slice(0, comma + 1);
  const space = text.lastIndexOf(' ', 22);
  return space >= 8 ? text.slice(0, space) : '';
}

@Injectable()
export class TtsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(TtsService.name);
  private voices = new Set<string>();
  private timer?: NodeJS.Timeout;
  private readonly open = new Map<string, Utterance>(); // messageId → 읽는 중인 답
  // 합성은 한 번에 하나(목소리 서버도 하나씩 만든다). 마스코트 한마디는 우선(prio): 긴 답을 만드는 동안 뒤로 밀리면
  // 마스코트가 기다리다 글을 버린 뒤에 목소리만 한참 늦게 나왔다. 같은 답의 문장끼리는 순서를 지킨다
  private readonly jobs: { prio: boolean; run: () => Promise<void> }[] = [];
  private busy = false;
  // 최근 답의 목소리(다시 읽기용): messageId → 문장들
  private readonly said = new Map<string, { agentId: string; url: string; text: string; seconds: number }[]>();
  private lastSaid?: string;
  private remote = false; //                              마지막 사용자 말이 휴대폰·태블릿에서 왔는지

  constructor(private readonly hub: ConnectionHub) {}

  onApplicationBootstrap(): void {
    fs.mkdirSync(VOICE_CACHE, { recursive: true });
    void this.check();
    this.timer = setInterval(() => void this.check(), 30_000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  get available(): boolean {
    return this.voices.size > 0;
  }

  private async check(): Promise<void> {
    try {
      const r = await fetch(`${TTS_URL}/health`, { signal: AbortSignal.timeout(2000) });
      const next = new Set(((await r.json()) as { voices: string[] }).voices);
      if (next.size !== this.voices.size) this.log.log(`목소리 서버: ${[...next].join(', ') || '목소리 없음'}`);
      this.voices = next;
    } catch {
      if (this.voices.size) this.log.log('목소리 서버가 꺼졌습니다(글만 보냅니다)');
      this.voices = new Set();
    }
  }

  // 사용자가 새로 말했다. 어디서 보냈는지로 누가 틀지 정한다
  userSpoke(device: string | undefined): void {
    this.remote = !!device;
  }

  private audience(): VoiceAudience {
    if (this.remote) return 'remote';
    for (const c of this.hub.all()) if (c.app === 'mascot') return 'mascot';
    return 'local';
  }

  // 답 조각이 왔다(AgentRunner.emit). 문장이 끝난 만큼 읽는다
  delta(agentId: string, messageId: string, text: string): void {
    if (!this.voices.has(agentId)) return;
    let u = this.open.get(messageId);
    if (!u) {
      u = { agentId, pending: '', inCode: false, seq: 0, audience: this.audience(), batch: '' };
      this.open.set(messageId, u);
    }
    u.pending += text;
    this.drain(messageId, u, false);
  }

  // 답이 끝났다. 남은 글을 마저 읽는다
  end(messageId: string): void {
    const u = this.open.get(messageId);
    if (!u) return;
    this.drain(messageId, u, true);
    this.open.delete(messageId);
    // 이 답의 목소리는 여기까지라고 알린다. 화면은 모으던 조각을 기다리지 않고 바로 틀기 시작한다
    const { agentId, audience } = u;
    const seq = u.seq++;
    this.push(false, async () => this.hub.broadcast<ChatAudioData>(MessageType.ChatAudio, { agentId, messageId, seq, url: '', text: '', audience, last: true }));
  }

  // 마스코트 한마디(mascot.say)도 소리로. 물어본 기기에만
  line(agentId: string, text: string, send: (url: string) => void): void {
    if (!this.voices.has(agentId)) return;
    const tagged = takeEmotion(text);
    const clean = speakable(tagged.text);
    if (!clean) return;
    this.push(true, async () => {
      const r = await this.synth(agentId, clean, tagged.emotion);
      if (r) send(r.url);
    });
  }

  private drain(messageId: string, u: Utterance, final: boolean): void {
    for (;;) {
      // 코드 블록은 통째로 건너뛴다(스트리밍 중에는 닫히는 ```를 기다린다)
      const fence = u.pending.indexOf('```');
      const boundary = u.pending.search(/[.!?。！？…~]+(\s|$)|\n/);
      if (fence >= 0 && (boundary < 0 || fence < boundary)) {
        const before = u.pending.slice(0, fence);
        if (!u.inCode && before.trim()) this.say(messageId, u, before);
        u.inCode = !u.inCode;
        u.pending = u.pending.slice(fence + 3);
        continue;
      }
      if (boundary < 0) break;
      const m = u.pending.slice(boundary).match(/^([.!?。！？…~]+|\n)/);
      const cut = boundary + (m ? m[0].length : 1);
      const sentence = u.pending.slice(0, cut);
      u.pending = u.pending.slice(cut);
      if (!u.inCode) this.say(messageId, u, sentence);
    }
    if (final && !u.inCode && u.pending.trim()) this.say(messageId, u, u.pending);
    if (final) {
      u.pending = '';
      this.flush(messageId, u);
    }
  }

  private say(messageId: string, u: Utterance, raw: string): void {
    if (u.muted) return;
    // 웹 검색 답 끝의 출처 목록은 읽지 않는다(기사 제목과 언론사 이름을 줄줄이 읽었다). "Sources:" 줄부터 답 끝까지, 그리고 링크만 있는 목록 줄
    const line = raw.trim();
    if (/^(sources?|references?|출처|참고\s?자료)\s*[:：]?$/i.test(line.replace(/[*_#]/g, ''))) {
      u.muted = true;
      return;
    }
    if (/^[-*+]?\s*\[[^\]]*\]\([^)]*\)$/.test(line)) return;
    const tagged = takeEmotion(raw);
    if (tagged.emotion) u.emotion = tagged.emotion;
    const text = speakable(tagged.text);
    if (!text) return;
    if (u.batch && u.batchEmotion !== u.emotion) this.flush(messageId, u); // 감정이 바뀌면 따로 만든다
    for (const part of text.match(/.{1,160}(?:\s|$)|.{1,160}/gu) ?? []) {
      let chunk = part.trim();
      if (!chunk) continue;
      if (u.seq === 0 && !u.batch) {
        // 답의 첫 조각은 짧게 잘라 먼저 만든다. 합성이 소리 길이보다 오래 걸려서(약 1.25배), 긴 첫 문장을 통째로 만들면 첫 소리까지 6~10초가 걸렸다
        const head = firstBite(chunk);
        if (head) {
          u.batch = head.replace(/[,，]$/, '.'); // 쉼표로 끝나면 목소리 모델이 말을 끌어 소리가 1.5배 길어졌다(3.1초 → 4.9초) → 마침표로
          u.batchEmotion = u.emotion;
          this.flush(messageId, u);
          chunk = chunk.slice(head.length).trim();
          if (!chunk) continue;
        }
      }
      if (u.batch && u.batch.length + 1 + chunk.length > MAX_BATCH_CHARS) this.flush(messageId, u);
      u.batch = u.batch ? `${u.batch} ${chunk}` : chunk;
      u.batchEmotion = u.emotion;
      if (u.seq === 0 || u.batch.length >= BATCH_CHARS) this.flush(messageId, u);
    }
  }

  private flush(messageId: string, u: Utterance): void {
    const text = u.batch;
    if (!text) return;
    u.batch = '';
    const seq = u.seq++;
    const { agentId, audience } = u;
    const emotion = u.batchEmotion;
    this.push(false, async () => {
      const r = await this.synth(agentId, text, emotion);
      if (!r) return;
      this.hub.broadcast<ChatAudioData>(MessageType.ChatAudio, { agentId, messageId, seq, url: r.url, text, audience, seconds: r.seconds });
      this.remember(messageId, { agentId, url: r.url, text, seconds: r.seconds });
    });
  }

  private push(prio: boolean, run: () => Promise<void>): void {
    if (prio) {
      let i = 0;
      while (i < this.jobs.length && this.jobs[i].prio) i++;
      this.jobs.splice(i, 0, { prio, run });
    } else this.jobs.push({ prio, run });
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let j = this.jobs.shift(); j; j = this.jobs.shift()) {
        try {
          await j.run();
        } catch (e) {
          this.log.warn(`목소리 작업 실패: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private remember(messageId: string, item: { agentId: string; url: string; text: string; seconds: number }): void {
    const list = this.said.get(messageId) ?? [];
    list.push(item);
    this.said.set(messageId, list);
    this.lastSaid = messageId;
    while (this.said.size > 30) this.said.delete(this.said.keys().next().value as string);
  }

  // "다시 읽어줘": 마지막 답(또는 지정한 답)의 목소리를 그대로 다시 튼다. 새로 만들지 않는다(모델·합성 비용 없음)
  // 물어본 쪽에서 나오게: 마스코트면 마스코트, PC 웹이면 웹, 휴대폰이면 휴대폰
  replay(audience: VoiceAudience, messageId?: string): boolean {
    const id = messageId ?? this.lastSaid;
    const list = id ? this.said.get(id) : undefined;
    if (!id || !list?.length) return false;
    const rid = `${id}:replay:${Date.now()}`;
    list.forEach((a, seq) => this.hub.broadcast<ChatAudioData>(MessageType.ChatAudio, { agentId: a.agentId, messageId: rid, seq, url: a.url, text: a.text, audience, seconds: a.seconds, last: seq === list.length - 1 }));
    return true;
  }

  private async synth(voice: string, text: string, emotion?: Emotion): Promise<{ url: string; seconds: number } | undefined> {
    try {
      const r = await fetch(`${TTS_URL}/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voice, text, emotion }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const name = `${Date.now()}-${randomUUID().slice(0, 8)}.wav`;
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync(path.join(VOICE_CACHE, name), buf);
      this.prune();
      const byteRate = buf.length > 44 ? buf.readUInt32LE(28) : 0; // wav 머리의 초당 바이트 수
      return { url: `/voice/${name}`, seconds: byteRate ? (buf.length - 44) / byteRate : 0 };
    } catch (e) {
      this.log.warn(`목소리 합성 실패(${voice}): ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }

  private prune(): void {
    const files = fs.readdirSync(VOICE_CACHE).filter((f) => f.endsWith('.wav')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - CACHE_KEEP))) fs.rmSync(path.join(VOICE_CACHE, f), { force: true });
  }
}

// 말로 읽을 글만 남긴다
export function speakable(raw: string): string {
  const t = raw
    .replace(/`[^`]*`/g, '') //                       인라인 코드
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') //     [글](주소) → 글
    .replace(/https?:\/\/\S+/g, '') //               주소
    .replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '') // 제목·목록·인용 기호
    .replace(/[*_~|#>]/g, '') //                     강조·표 기호
    .replace(/\p{Extended_Pictographic}/gu, '') //   이모지
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

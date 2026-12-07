import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import type { GoogleOAuth } from '../auth/google-oauth.service.js';
import type { AgentSession } from '../agent/agent-session.service.js';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import {
  AssistantSpan,
  MessageSpan,
  fromStored,
  toStored,
} from '../conversation/conversation.js';
import {
  answerToOffer,
  appendOfferQuestion,
  reminderFor,
} from './mail-reminder-rule.js';
import { MailTasks, MailTaskTool } from './mail-tasks.js';
import { attachmentType, MailReplyService } from './mail-reply.js';

describe('메일 할 일과 첨부 회신', () => {
  const quote = '목요일 오후 6시까지 포트폴리오를 제출해 주세요.';
  const deadline = '2026-12-10T18:00:00+09:00';
  const google = { token: async () => 'fixture' } as GoogleOAuth;
  const msg = {
    id: 'm1',
    threadId: 'original-thread',
    payload: {
      mimeType: 'text/plain',
      body: { data: Buffer.from(quote).toString('base64url') },
      headers: [
        { name: 'Subject', value: '면접 일정' },
        { name: 'From', value: '처음 <sender@example.org>' },
        { name: 'Reply-To', value: '담당자 <reply@example.org>' },
        { name: 'Message-ID', value: '<m1@example.org>' },
      ],
    },
  };
  let db: MemoryDb,
    tasks: MailTasks,
    tool: MailTaskTool,
    replies: MailReplyService,
    temp: string;
  const workspace = AgentPaths.rootPath;
  const transfers: { url: string; payload: any }[] = [];
  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'mail-work-'));
    AgentPaths.initialize(temp);
    db = new MemoryDb();
    tasks = new MailTasks(db);
    tool = new MailTaskTool(tasks, google);
    replies = new MailReplyService(google, tasks);
    transfers.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, req: RequestInit) => {
        if (url.includes('/messages/m1?')) return Response.json(msg);
        if (
          !url.startsWith(
            'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
          )
        )
          throw new Error('unexpected URL');
        transfers.push({ url, payload: JSON.parse(String(req.body)) });
        return Response.json({
          id: url.endsWith('/send') ? 'sent' : 'gmailDraft',
        });
      }),
    );
  });
  afterEach(() => {
    db.onApplicationShutdown();
    AgentPaths.initialize(workspace);
    rmSync(temp, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });
  const call = (args: unknown) =>
    tool.execute(JSON.stringify(args), {} as AgentSession);
  const add = (evidence = quote) =>
    call({
      action: 'create',
      messageId: 'm1',
      title: '포트폴리오 제출',
      evidence,
      deadline,
    });
  it('원문 근거를 확인하고 알림만 이동한다. 재시작하고도 정확히 한 번 울린다', async () => {
    expect((await add('다음 주 금요일')).isSuccess).toBe(false);
    const id = JSON.parse((await add()).content).id;
    expect(JSON.parse((await add()).content).id).toBe(id);
    const a = await call({
      action: 'set_reminder',
      taskId: id,
      reminder: '2026-12-09T20:00:00+09:00',
    });
    expect(JSON.parse(a.content)).toMatchObject({
      deadline: '2026-12-10T09:00:00.000Z',
      reminder: '2026-12-09T11:00:00.000Z',
      evidence: quote,
    });
    db.onApplicationShutdown();
    db = new MemoryDb();
    tasks = new MailTasks(db);
    expect(tasks.due(new Date('2026-12-09T10:59:59Z'))).toHaveLength(0);
    expect(tasks.due(new Date('2026-12-09T11:00:00Z'))[0].id).toBe(id);
    expect(tasks.due(new Date('2026-12-09T11:01:00Z'))).toHaveLength(0);
  });
  it('시안의 제안에 동의한 뒤부터만 한국 시각 기준 기본 알림을 사용한다', async () => {
    const source = {
      id: 'm1',
      subject: '면접',
      replyTo: 'a@example.org',
      text: quote,
    } as Awaited<
      ReturnType<typeof import('../tool/tools/mail.tool.js').readSource>
    >;
    const due = '2099-01-01T02:00:00+09:00';
    const create = (title: string, reminder?: string | null) =>
      tasks.add(source, title, quote, due, reminder);
    const first = create('처음');
    const args = {
      action: 'set_reminder',
      taskId: first.id,
      reminder: '2098-12-31T20:00:00+09:00',
      offerDefault: true,
    };
    const result = await tool.execute(JSON.stringify(args), {
      id: 'sian',
    } as AgentSession);
    const span = new MessageSpan({ text: '알림을 전날 저녁 8시로 옮겨 줘.' });
    const step = new AssistantSpan([]);
    step.toolExecutions.push({
      toolUseId: 't',
      name: 'mail_task',
      output: result.content,
      isError: !result.isSuccess,
    });
    span.assistantSpans.push(
      step,
      new AssistantSpan([{ type: 'text', content: '이번 알림 옮겼어.' }]),
    );
    const question = appendOfferQuestion(span);
    expect(question).toBe('\n다음 메일 마감도 전날 오후 8시에 알려줄까?');
    expect(appendOfferQuestion(span)).toBeUndefined();
    expect(create('동의 전').reminder).toBeNull();
    const persisted = fromStored(toStored(span), () => undefined);
    const said = '이번 알림 옮겼어.' + question;
    expect(answerToOffer(persisted, '첨부를 보낼까?', '응')).toBeUndefined();
    expect(
      answerToOffer(persisted, said, '응, 근데 이건 이번만'),
    ).toBeUndefined();
    expect(answerToOffer(persisted, said, '응?')).toBeUndefined();
    const no = answerToOffer(persisted, said, '아니, 이번만')!;
    tasks.recordAnswer(no.rule, no.accepted);
    expect(tasks.defaultRule()).toBeUndefined();
    expect(tasks.offer(tasks.get(first.id))).toBeUndefined();
    const yes = answerToOffer(persisted, said, '응, 그렇게 해줘!')!;
    db.transaction(() => tasks.recordAnswer(yes.rule, yes.accepted));
    db.onApplicationShutdown();
    db = new MemoryDb();
    tasks = new MailTasks(db);
    expect(create('다음 마감').reminder).toBe('2098-12-31T11:00:00.000Z');
    expect(create('무음', null).reminder).toBeNull();
    expect(create('직접 지정', '2098-12-30T08:00:00+09:00').reminder).toBe(
      '2098-12-29T23:00:00.000Z',
    );
    expect(reminderFor(yes.rule, due, Date.parse(due))).toBeNull();
    tasks.clearDefault();
    expect(create('기본값 해제').reminder).toBeNull();
  });
  it('노이가 함께 나눈 대화에서 주인님이 실제로 한 말 한 줄을 찾는다', () => {
    const repo = new MemoryRepository(db);
    repo.saveLine({ speaker: 'noi', text: '벚꽃은 어떻게 져요?' });
    repo.saveLine({ speaker: 'user', text: '눈보다 천천히 떨어져.' });
    repo.newSession('clear');
    repo.saveLine({ speaker: 'user', text: '벚꽃 행사 일정 부탁해.' });
    repo.saveLine({ speaker: 'sian', text: '달력에 넣었어.' });
    repo.newSession('clear');
    const hits = repo.recall('벚꽃', {
      includeCurrent: false,
      limit: 1,
      sharedWith: 'noi',
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].after).toEqual({
      speaker: 'user',
      text: '눈보다 천천히 떨어져.',
    });
    expect(
      repo.recall('행사', {
        includeCurrent: false,
        limit: 5,
        sharedWith: 'noi',
      }),
    ).toEqual([]);
  });
  it.each([
    ['포트폴리오.pdf', Buffer.from('%PDF-1.7\nfixture'), 'application/pdf'],
    [
      '지원 메모.txt',
      Buffer.from([0xff, 0xfe, 0x54, 0xc6, 0x0d, 0x00, 0x0a, 0x00]),
      'text/plain',
    ],
    ['ANSI 메모.txt', Buffer.from([0xbe, 0xc8, 0xb3, 0xe7]), 'text/plain'],
  ] as const)(
    '명시적 승인 전에는 %s를 초안으로만 보관하고 원래 바이트로 한 번만 보낸다',
    async (filename, file, type) => {
      const taskId = JSON.parse((await add()).content).id;
      const form = {
        taskId,
        requestId: randomUUID(),
        filename,
        body: '확인 부탁드립니다.',
      };
      const [one, two] = await Promise.all([
        replies.create(form, file),
        replies.create(form, file),
      ]);
      expect(one).toEqual(two);
      expect(one).toMatchObject({
        to: 'reply@example.org',
        filename,
        body: form.body,
      });
      expect(transfers).toHaveLength(1);
      const message = transfers[0].payload.message;
      expect(message.threadId).toBe('original-thread');
      const mime = Buffer.from(message.raw, 'base64url').toString();
      expect(mime).toContain('In-Reply-To: <m1@example.org>');
      expect(mime).toContain('Content-Type: ' + type);
      expect(mime).toContain(file.toString('base64'));
      expect(mime).toContain(encodeURIComponent(filename));
      await expect(replies.send(randomUUID())).rejects.toThrow();
      await replies.send(one.token);
      await replies.send(one.token);
      expect(transfers).toHaveLength(2);
      expect(transfers[1].payload).toEqual({ id: 'gmailDraft', message });
    },
  );
  it('원본 조회 실패 후 같은 파일로 초안을 다시 만들 수 있다', async () => {
    const taskId = JSON.parse((await add()).content).id;
    const form = {
      taskId,
      requestId: randomUUID(),
      filename: '메모.txt',
      body: '확인 부탁드립니다.',
    };
    const file = Buffer.from('메모');
    vi.mocked(fetch).mockRejectedValueOnce(new Error('temporary source error'));
    await expect(replies.create(form, file)).rejects.toThrow();
    await expect(replies.create(form, file)).resolves.toMatchObject({
      filename: form.filename,
    });
    expect(transfers).toHaveLength(1);
  });
  it('발송 응답이 끊기면 두 번째 확인으로 메일을 중복 발송하지 않는다', async () => {
    const taskId = JSON.parse((await add()).content).id;
    const review = await replies.create(
      {
        taskId,
        requestId: randomUUID(),
        filename: '메모.txt',
        body: '검토 부탁드립니다.',
      },
      Buffer.from('메모'),
    );
    const transport = vi.mocked(fetch);
    transport.mockRejectedValueOnce(new Error('connection lost'));
    await expect(replies.send(review.token)).rejects.toThrow();
    const count = transport.mock.calls.length;
    await expect(replies.send(review.token)).rejects.toThrow('보낸편지함');
    expect(transport.mock.calls).toHaveLength(count);
  });
  it('바이너리를 TXT로 바꾼 파일과 잘못된 PDF를 거절한다', () => {
    expect(() =>
      attachmentType('other.txt', Buffer.from([0, 1, 2, 3])),
    ).toThrow();
    expect(() => attachmentType('other.pdf', Buffer.from('plain'))).toThrow();
    expect(() =>
      attachmentType('x\r\nTo:b.txt', Buffer.from('hello')),
    ).toThrow();
  });
});

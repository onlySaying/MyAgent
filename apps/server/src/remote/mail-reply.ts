import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Header,
  GoneException,
  Injectable,
  Param,
  Post,
  ServiceUnavailableException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash, randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { Request } from 'express';
import { z } from 'zod';
import { DeviceAuth } from '../auth/device-auth.service.js';
import { GoogleOAuth } from '../auth/google-oauth.service.js';
import { readSource } from '../tool/tools/mail.tool.js';
import { MailTasks } from './mail-tasks.js';

const limit = 5 * 1024 * 1024;
const api = 'https://gmail.googleapis.com/gmail/v1/users/me/drafts';
const fields = z.object({
  taskId: z.uuid(),
  requestId: z.uuid(),
  filename: z.string().min(1).max(180),
  body: z.string().trim().min(1).max(12000),
});
type Fields = z.infer<typeof fields>;
export function attachmentType(name: string, bytes: Buffer) {
  if (
    basename(name) !== name ||
    /[\\/:\x00-\x1f\x7f]/.test(name) ||
    !bytes.length ||
    bytes.length > limit
  )
    throw new BadRequestException(
      '파일 이름 또는 크기를 확인해 주세요 (최대 5MB).',
    );
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf' && bytes.subarray(0, 5).toString() === '%PDF-')
    return 'application/pdf';
  if (ext === '.txt') {
    const bom = bytes.subarray(0, 2).toString('hex');
    const text =
      bom === 'fffe' || bom === 'feff'
        ? new TextDecoder(bom === 'fffe' ? 'utf-16le' : 'utf-16be').decode(
            bytes,
          )
        : bytes.toString('latin1');
    if (!/[\x00-\x08\x0b\x0e-\x1f]/.test(text)) return 'text/plain';
  }
  throw new BadRequestException(
    'PDF 문서 또는 메모장 TXT 파일을 선택해 주세요.',
  );
}
function addr(value: string) {
  const email =
    value.trim().match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? value.trim();
  if (!z.email().safeParse(email).success)
    throw new BadRequestException('원본 메일의 회신 주소를 확인할 수 없어요.');
  return email;
}
function base64Lines(bytes: Buffer) {
  return (
    bytes
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? ''
  );
}
function safeIds(value: string) {
  return value.match(/<[^<>\s\x00-\x1f]+>/g) ?? [];
}
export function replyMessage(
  source: Awaited<ReturnType<typeof readSource>>,
  name: string,
  data: Buffer,
  body: string,
) {
  const type = attachmentType(name, data);
  const to = addr(source.replyTo);
  const subject = /^re:/i.test(source.subject)
    ? source.subject
    : 'Re: ' + source.subject;
  const word = (s: string) =>
    '=?UTF-8?B?' + Buffer.from(s).toString('base64') + '?=';
  const boundary = 'myagent-' + randomUUID();
  const mid = safeIds(source.messageId)[0];
  if (!mid || !source.threadId)
    throw new BadRequestException('원본 대화의 회신 정보를 찾을 수 없어요.');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16),
  );
  const mime = [
    'To: ' + to,
    'Subject: ' + word(subject),
    'In-Reply-To: ' + mid,
    'References: ' + [...safeIds(source.references), mid].join(' '),
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(Buffer.from(body)),
    '--' + boundary,
    'Content-Type: ' + type,
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="' + word(name) + '";',
    " filename*=UTF-8''" + encoded,
    '',
    base64Lines(data),
    '--' + boundary + '--',
    '',
  ].join('\r\n');
  return {
    to,
    subject,
    message: {
      threadId: source.threadId,
      raw: Buffer.from(mime).toString('base64url'),
    },
  };
}

@Injectable()
export class MailUiGuard implements CanActivate {
  constructor(private readonly auth: DeviceAuth) {}
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (
      !this.auth.authorize(req) ||
      !this.auth.originAllowed(req) ||
      req.headers['x-myagent-mail'] !== 'review'
    )
      throw new ForbiddenException();
    return true;
  }
}
interface Review {
  token: string;
  draftId: string;
  to: string;
  subject: string;
  filename: string;
  body: string;
  bytes: number;
}
interface Pending {
  view: Review;
  message?: { raw: string; threadId: string };
  expires: number;
  state: 'ready' | 'sending' | 'sent' | 'unknown';
}
@Injectable()
export class MailReplyService {
  private readonly pending = new Map<string, Pending>();
  private readonly attempts = new Map<
    string,
    { fingerprint: string; result: Promise<Review>; expires: number }
  >();
  constructor(
    private readonly google: GoogleOAuth,
    private readonly tasks: MailTasks,
  ) {}
  async create(a: Fields, data: Buffer) {
    attachmentType(a.filename, data);
    const now = Date.now();
    for (const [key, item] of this.attempts)
      if (item.expires <= now) this.attempts.delete(key);
    for (const [key, item] of this.pending)
      if (item.expires <= now && item.state !== 'sending')
        this.pending.delete(key);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([a.taskId, a.filename, a.body]))
      .update(data)
      .digest('hex');
    const prior = this.attempts.get(a.requestId);
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new ConflictException('요청 내용이 바뀌었습니다.');
      return prior.result;
    }
    if (this.attempts.size >= 24)
      throw new ServiceUnavailableException('잠시 뒤 다시 시도해 주세요.');
    const result = this.prepare(a, data).catch((error: unknown) => {
      // Validation, authentication and explicit 4xx responses are safe to retry.
      // Keep an ambiguous network result bound to its request ID to avoid duplicate drafts.
      if (error instanceof BadRequestException)
        this.attempts.delete(a.requestId);
      throw error;
    });
    this.attempts.set(a.requestId, {
      fingerprint,
      result,
      expires: now + 15 * 60_000,
    });
    return result;
  }
  private async prepare(a: Fields, data: Buffer) {
    let source: Awaited<ReturnType<typeof readSource>>;
    try {
      const task = this.tasks.get(a.taskId);
      source = await readSource(
        this.google,
        task.messageId,
        AbortSignal.timeout(20000),
      );
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : '원본 메일을 열지 못했습니다.',
      );
    }
    const { to, subject, message } = replyMessage(
      source,
      a.filename,
      data,
      a.body,
    );
    const draft = await this.gmail('', { message });
    const view: Review = {
      token: randomUUID(),
      draftId: draft.id,
      to,
      subject,
      body: a.body,
      filename: a.filename,
      bytes: data.length,
    };
    this.pending.set(view.token, {
      view,
      message,
      expires: Date.now() + 15 * 60_000,
      state: 'ready',
    });
    // Release the attachment even when the user leaves the draft in Gmail and closes the app.
    setTimeout(() => {
      this.pending.delete(view.token);
      this.attempts.delete(a.requestId);
    }, 15 * 60_000).unref();
    return view;
  }
  async send(token: string) {
    const item = this.pending.get(token);
    if (!item || item.expires <= Date.now())
      throw new GoneException(
        '확인 시간이 지났습니다. Gmail 임시보관함에서 확인해 주세요.',
      );
    if (item.state === 'sent') return { sent: true };
    if (item.state !== 'ready')
      throw new ConflictException(
        'Gmail 보낸편지함과 임시보관함에서 결과를 확인해 주세요.',
      );
    item.state = 'sending';
    try {
      await this.gmail('/send', {
        id: item.view.draftId,
        message: item.message,
      });
      item.state = 'sent';
      delete item.message;
      return { sent: true };
    } catch (e) {
      item.state = e instanceof BadRequestException ? 'ready' : 'unknown';
      if (item.state === 'unknown') delete item.message;
      throw e;
    }
  }
  private async gmail(
    suffix: string,
    payload: unknown,
  ): Promise<{ id: string }> {
    const token = await this.google.token();
    if (!token) throw new BadRequestException('Google 계정을 연결해 주세요.');
    const r = await fetch(api + suffix, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    if (r.status >= 500 || (suffix === '/send' && r.status === 404)) {
      throw new ServiceUnavailableException(
        'Gmail 처리 여부가 불분명합니다. 보낸편지함과 임시보관함을 확인해 주세요.',
      );
    }
    if (!r.ok)
      throw new BadRequestException(
        'Gmail 요청 실패 (' +
          r.status +
          '). 임시보관함과 보낸편지함을 확인해 주세요.',
      );
    const value = (await r.json()) as { id: string };
    if (!value.id)
      throw new ServiceUnavailableException(
        'Gmail 처리 결과를 확인할 수 없습니다.',
      );
    return value;
  }
}
@Controller('mail-work')
@UseGuards(MailUiGuard)
export class MailReplyController {
  constructor(
    private readonly tasks: MailTasks,
    private readonly replies: MailReplyService,
  ) {}
  @Get('tasks') @Header('Cache-Control', 'no-store') list() {
    return { tasks: this.tasks.list() };
  }
  @Post('draft')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: limit,
        fields: 4,
        parts: 6,
        fieldSize: 64 * 1024,
      },
    }),
  )
  draft(@Body() form: unknown, @UploadedFile() file?: { buffer: Buffer }) {
    const a = fields.safeParse(form);
    if (!a.success || !file)
      throw new BadRequestException(
        '메일 할 일, 답장 본문, 첨부 파일을 확인해 주세요.',
      );
    return this.replies.create(a.data, file.buffer);
  }
  @Post('draft/:token/send') send(@Param('token') token: string) {
    return this.replies.send(token);
  }
}

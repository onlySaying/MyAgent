import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DeviceAuth, parseCookies } from '../auth/device-auth.service.js';
import { CoopGames } from './coop.service.js';
import { Meetings } from './meetings.service.js';
import {
  BadRequestException,
  ServiceUnavailableException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Workboard, sessionAge } from './workboard.service.js';

const path = '/api/workboard';
const cookie = 'myagent_work_session';
const tokenFor = (req: Request) => parseCookies(req.headers.cookie)[cookie];
function options(req: Request) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    path,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
  };
}

@Injectable()
export class WorkboardGuard implements CanActivate {
  constructor(private readonly devices: DeviceAuth) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (
      !this.devices.authorize(req) ||
      !this.devices.originAllowed(req) ||
      (req.method === 'POST' && req.headers['x-myagent-work'] !== 'board')
    )
      throw new ForbiddenException();
    return true;
  }
}

@Controller('api/workboard')
@UseGuards(WorkboardGuard)
export class WorkboardController {
  constructor(
    private readonly board: Workboard,
    private readonly meetings: Meetings,
    private readonly games: CoopGames,
    private readonly devices: DeviceAuth,
  ) {}
  private user(req: Request) {
    const user = this.board.user(tokenFor(req));
    if (!user)
      throw new UnauthorizedException('작업 계정으로 로그인해 주세요.');
    return user;
  }
  @Get('me')
  me(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return { user: this.board.user(tokenFor(req)) ?? null };
  }
  private async auth(
    req: Request,
    res: Response,
    body: { name?: unknown; password?: unknown } | undefined,
    register: boolean,
  ) {
    const { user, token } = await this.board.authenticate(
      body?.name,
      body?.password,
      register,
    );
    const previous = tokenFor(req);
    if (previous) this.board.logout(previous);
    res.cookie(cookie, token, { ...options(req), maxAge: sessionAge });
    return { user };
  }
  @Post('register')
  register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { name?: unknown; password?: unknown },
  ) {
    return this.auth(req, res, body, true);
  }
  @Post('login')
  @HttpCode(200)
  login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { name?: unknown; password?: unknown },
  ) {
    return this.auth(req, res, body, false);
  }
  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = tokenFor(req);
    if (token) this.board.logout(token);
    res.clearCookie(cookie, options(req));
    return { ok: true };
  }
  @Get('updates')
  updates(@Req() req: Request, @Res() res: Response) {
    const user = this.user(req);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 1000\n\n');
    const token = tokenFor(req);
    const live = () => {
      if (this.board.user(token) && this.devices.authorize(req)) return true;
      res.end('event: signedout\ndata: {}\n\n');
      return false;
    };
    const snapshot = () => {
      if (live())
        res.write('data: ' + JSON.stringify(this.board.tasks()) + '\n\n');
    };
    const meetingSnapshot = () => {
      if (live())
        res.write(
          'event: meetings\ndata: ' +
            JSON.stringify(this.meetings.list(user)) +
            '\n\n',
        );
    };
    const gameSnapshot = () => {
      if (live())
        res.write(
          'event: games\ndata: ' +
            JSON.stringify(this.games.list(user)) +
            '\n\n',
        );
    };
    const gameSub = this.games.changes.subscribe(({ members, roomId }) => {
      if (!members.includes(user.id)) return;
      if (req.query.gameDeltas === '1') {
        if (live())
          res.write(
            'event: game\ndata: ' +
              JSON.stringify(this.games.one(user, roomId)) +
              '\n\n',
          );
      } else gameSnapshot();
    });
    const meetingSub = this.meetings.changes.subscribe((members) => {
      if (members.includes(user.id)) meetingSnapshot();
    });
    const sub = this.board.changes.subscribe(snapshot);
    const pulse = setInterval(() => {
      if (live()) res.write(': keepalive\n\n');
    }, 12000);
    res.on('close', () => {
      clearInterval(pulse);
      gameSub.unsubscribe();
      meetingSub.unsubscribe();
      sub.unsubscribe();
    });
    snapshot();
    meetingSnapshot();
    gameSnapshot();
  }
  @Get('games')
  gamesFor(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.games.list(this.user(req));
  }
  @Post('games')
  createGame(
    @Req() req: Request,
    @Body() body: { id?: unknown; mode?: unknown; peer?: unknown },
  ) {
    return this.games.create(this.user(req), body);
  }
  @Post('games/:id/input')
  @HttpCode(200)
  inputGame(
    @Req() req: Request,
    @Param('id') id: string,
    @Body()
    body: {
      seq?: unknown;
      move?: unknown;
      order?: unknown;
      controls?: unknown;
      generation?: unknown;
    },
  ) {
    return this.games.input(this.user(req), id, body);
  }
  @Get('meetings')
  meetingsFor(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.meetings.list(this.user(req));
  }
  @Post('meetings')
  startMeeting(
    @Req() req: Request,
    @Body() body: { id?: unknown; title?: unknown; peer?: unknown },
  ) {
    return this.meetings.create(
      this.user(req),
      body?.id,
      body?.title,
      body?.peer,
    );
  }
  @Post('meetings/:id/say')
  @HttpCode(200)
  say(
    @Req() req: Request,
    @Param('id') id: string,
    @Body()
    body: {
      text?: unknown;
      agent?: unknown;
      ownVersion?: unknown;
      revision?: unknown;
    },
  ) {
    return this.meetings.say(id, this.user(req), body);
  }
  @Post('meetings/:id/confirm')
  @HttpCode(200)
  confirm(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: { time?: unknown; revision?: unknown },
  ) {
    return this.meetings.confirm(
      id,
      this.user(req),
      body?.time,
      body?.revision,
    );
  }
  @Post('meetings/:id/transcribe')
  @HttpCode(200)
  async transcribe(@Req() req: Request, @Param('id') id: string) {
    this.meetings.member(id, this.user(req));
    if (!req.is('audio/wav'))
      throw new BadRequestException('WAV 음성 파일이 필요해요.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) throw new PayloadTooLargeException();
      chunks.push(Buffer.from(chunk));
    }
    const audio = Buffer.concat(chunks);
    if (
      audio.toString('ascii', 0, 4) !== 'RIFF' ||
      audio.toString('ascii', 8, 12) !== 'WAVE'
    )
      throw new BadRequestException('WAV 음성을 확인해 주세요.');
    let text: string;
    try {
      const resp = await fetch(
        (process.env.STT_URL ?? 'http://127.0.0.1:9881') + '/stt',
        {
          method: 'POST',
          body: new Uint8Array(audio),
          headers: { 'Content-Type': 'audio/wav' },
          signal: AbortSignal.timeout(45000),
        },
      );
      if (!resp.ok) throw Error();
      text = (await resp.json()).text;
    } catch {
      throw new ServiceUnavailableException(
        '로컬 받아쓰기 서버에 연결하지 못했어요. 마이크나 글 입력을 사용해 주세요.',
      );
    }
    if (typeof text !== 'string' || !text.trim())
      throw new BadRequestException('말소리를 읽지 못했어요. 다시 들려주세요.');
    return { text };
  }
  @Post('tasks')
  create(@Req() req: Request, @Body() body: { title?: unknown; id?: unknown }) {
    return this.board.create(body?.title, body?.id, this.user(req));
  }
  @Post('tasks/:id/claim')
  @HttpCode(200)
  claim(@Param('id') id: string, @Req() req: Request) {
    return this.board.transition(id, this.user(req), 'claim');
  }
  @Post('tasks/:id/complete')
  @HttpCode(200)
  complete(@Param('id') id: string, @Req() req: Request) {
    return this.board.transition(id, this.user(req), 'complete');
  }
}

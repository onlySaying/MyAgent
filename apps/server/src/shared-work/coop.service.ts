import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import { MemoryDb } from '../memory/memory-db.service.js';
import type { BoardUser } from './workboard.service.js';
import {
  advance,
  botMove,
  MOVE_MS,
  understandOrder,
  type Move,
  type Stage,
} from './coop-stage.js';
import {
  startCourse,
  controlCourse,
  courseActive,
  tickCourse,
  tickMs,
} from './world-one.js';
import type { CourseState, CourseControls } from '@myagent/protocol';
type Game = Stage | CourseState;
type Entry = {
  id: string;
  host: string;
  guest: string | null;
  hostName: string;
  guestName: string | null;
  state: string;
};
const query =
  'SELECT g.*,a.name AS hostName,b.name AS guestName FROM board_games g JOIN board_accounts a ON a.id=g.host LEFT JOIN board_accounts b ON b.id=g.guest ';
@Injectable()
export class CoopGames implements OnApplicationShutdown {
  readonly changes = new Subject<{ members: string[]; roomId: string }>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private readonly storage: MemoryDb) {}
  private get db() {
    if (!this.storage.db || this.storage.readOnly)
      throw new ServiceUnavailableException();
    return this.storage.db;
  }
  private member(user: BoardUser, id: string) {
    const room = this.db
      .prepare(query + 'WHERE g.id=? AND (g.host=? OR g.guest=?)')
      .get(id, user.id, user.id) as Entry | undefined;
    if (!room)
      throw new NotFoundException('참여 중인 스테이지를 찾을 수 없어요.');
    return room;
  }
  list(user: BoardUser) {
    const rows = this.db
      .prepare(
        query +
          'WHERE g.host=? OR g.guest=? ORDER BY g.created DESC,g.rowid DESC',
      )
      .all(user.id, user.id) as unknown as Entry[];
    return rows.map((r) => this.view(user, r));
  }
  one(user: BoardUser, id: string) {
    return this.view(user, this.member(user, id));
  }
  private view(user: BoardUser, r: Entry) {
    const state: Game = JSON.parse(r.state);
    this.schedule(r, state);
    return {
      id: r.id,
      role: r.host === user.id ? 'noi' : 'sian',
      partner: r.host === user.id ? (r.guestName ?? '시안 AI') : r.hostName,
      ai: !r.guest,
      state,
    };
  }
  create(u: BoardUser, body: { id?: unknown; mode?: unknown; peer?: unknown }) {
    if (
      typeof body?.id !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(body.id) ||
      !['duo', 'ai'].includes(String(body.mode))
    )
      throw new BadRequestException();
    let guest: string | null = null;
    if (body.mode === 'duo') {
      if (typeof body.peer !== 'string') throw new BadRequestException();
      const r = this.db
        .prepare('SELECT id FROM board_accounts WHERE login=?')
        .get(body.peer.normalize('NFKC').trim().toLowerCase());
      if (typeof r?.id !== 'string' || r.id === u.id)
        throw new BadRequestException('함께할 다른 작업 계정을 입력해 주세요.');
      guest = r.id;
    }
    this.db
      .prepare(
        'INSERT INTO board_games(id,host,guest,created,state) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
      )
      .run(body.id, u.id, guest, Date.now(), JSON.stringify(startCourse()));
    const room = this.member(u, body.id);
    if (room.host !== u.id || room.guest !== guest)
      throw new ConflictException();
    this.publish(room);
    return { id: room.id };
  }
  input(
    u: BoardUser,
    id: string,
    body: {
      move?: unknown;
      seq?: unknown;
      order?: unknown;
      controls?: unknown;
    },
  ) {
    const room = this.member(u, id),
      role = room.host === u.id ? 'noi' : 'sian',
      s: Game = JSON.parse(room.state);
    if (typeof body?.order === 'string') {
      if (room.guest || role !== 'noi' || body.order.length > 140)
        throw new BadRequestException();
      const o = understandOrder(body.order);
      if ('course' in s && (!o || o === 'switch'))
        throw new BadRequestException(
          '따라와, 기다려, 출구로 가 중 하나로 말해 주세요.',
        );
      if (!o)
        throw new BadRequestException(
          '스위치 눌러, 건너가, 따라와, 기다려 중 하나로 말해 주세요.',
        );
      if (!s.cleared && s.order !== o) {
        s.order = o;
        s.revision++;
        this.save(room, s);
      }
    } else if ('course' in s) {
      const c = body?.controls as Partial<CourseControls> | null;
      if (
        !c ||
        ![-1, 0, 1].includes(Number(c.dir)) ||
        typeof c.dir !== 'number' ||
        typeof c.jump !== 'boolean' ||
        typeof c.down !== 'boolean' ||
        !Number.isSafeInteger(body.seq)
      )
        throw new BadRequestException('이동 키를 확인해 주세요.');
      if (body.seq !== s[role].seq)
        throw new ConflictException('게임 화면의 최신 위치를 확인해 주세요.');
      if (!s.cleared && !s[role].finished) {
        controlCourse(s, role, c as CourseControls, Date.now());
        this.save(room, s);
      }
    } else {
      if (
        !body ||
        !Number.isSafeInteger(body.seq) ||
        !['left', 'right', 'hopLeft', 'hopRight'].includes(String(body.move))
      )
        throw new BadRequestException();
      if (body.seq !== s[role].seq)
        throw new ConflictException(
          '위치가 바뀌었어요. 새 위치에서 다시 움직여 주세요.',
        );
      if (advance(s, role, body.move as Move, Date.now())) this.save(room, s);
    }
    return { revision: s.revision, seq: s[role].seq };
  }
  private save(r: Entry, s: Game) {
    this.db
      .prepare('UPDATE board_games SET state=? WHERE id=?')
      .run(JSON.stringify(s), r.id);
    this.publish(r);
    this.schedule(r, s);
  }
  private publish(r: Entry) {
    this.changes.next({
      members: r.guest ? [r.host, r.guest] : [r.host],
      roomId: r.id,
    });
  }
  private schedule(r: Entry, s: Game) {
    if (this.timers.has(r.id)) return;
    const start = Date.now();
    if ('course' in s) {
      if (!courseActive(s, !r.guest, start)) return;
      this.timers.set(
        r.id,
        setTimeout(() => {
          this.timers.delete(r.id);
          const row = this.db.prepare(query + 'WHERE g.id=?').get(r.id) as
            Entry | undefined;
          if (!row) return;
          const current: CourseState = JSON.parse(row.state);
          const now = Date.now();
          tickCourse(current, !row.guest, now, now - start);
          this.save(row, current);
        }, tickMs),
      );
      return;
    }
    if (r.guest || !botMove(s)) return;
    this.timers.set(
      r.id,
      setTimeout(() => {
        this.timers.delete(r.id);
        const row = this.db.prepare(query + 'WHERE g.id=?').get(r.id) as
          Entry | undefined;
        if (!row || row.guest) return;
        const state: Stage = JSON.parse(row.state),
          m = botMove(state);
        if (m && advance(state, 'sian', m, Date.now())) this.save(row, state);
        else if (m) this.schedule(row, state);
      }, MOVE_MS + 100),
    );
  }
  onApplicationShutdown() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

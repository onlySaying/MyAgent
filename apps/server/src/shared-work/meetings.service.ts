import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import { MemoryDb } from '../memory/memory-db.service.js';
import { interpret, seoulNow } from './meeting-language.js';
import type { BoardUser } from './workboard.service.js';

type Row = {
  id: string;
  title: string;
  host: string;
  guest: string;
  revision: number;
  host_version: number;
  guest_version: number;
  confirmed: string | null;
  hostName: string;
  guestName: string;
};
type Slot = { slot: string; host_yes: number; guest_yes: number };
const query =
  'SELECT m.*,h.name AS hostName,g.name AS guestName FROM board_meetings m JOIN board_accounts h ON h.id=m.host JOIN board_accounts g ON g.id=m.guest ';
function stale(): never {
  throw new ConflictException(
    '가능 시간이 바뀌었어요. 최신 후보를 확인해 주세요.',
  );
}

@Injectable()
export class Meetings {
  readonly changes = new Subject<string[]>();
  constructor(private readonly storage: MemoryDb) {}
  private get db() {
    if (!this.storage.db || this.storage.readOnly)
      throw new ServiceUnavailableException();
    return this.storage.db;
  }
  member(id: string, user: BoardUser) {
    const row = this.db
      .prepare(query + 'WHERE m.id=? AND (m.host=? OR m.guest=?)')
      .get(id, user.id, user.id) as Row | undefined;
    if (!row) throw new NotFoundException('참여 중인 회의를 찾을 수 없어요.');
    return row;
  }
  private slots(id: string) {
    return this.db
      .prepare(
        'SELECT slot,host_yes,guest_yes FROM board_times WHERE meeting_id=? ORDER BY slot',
      )
      .all(id) as unknown as Slot[];
  }
  list(user: BoardUser) {
    const rows = this.db
      .prepare(
        query +
          'WHERE m.host=? OR m.guest=? ORDER BY m.created DESC,m.rowid DESC',
      )
      .all(user.id, user.id) as unknown as Row[];
    return rows.map((m) => {
      const host = m.host === user.id;
      return {
        id: m.id,
        title: m.title,
        peer: host ? m.guestName : m.hostName,
        revision: m.revision,
        ownVersion: host ? m.host_version : m.guest_version,
        confirmed: m.confirmed,
        slots: this.slots(m.id)
          .filter((s) => s.host_yes || s.guest_yes)
          .map((s) => ({
            time: s.slot,
            mine: !!(host ? s.host_yes : s.guest_yes),
            peer: !!(host ? s.guest_yes : s.host_yes),
          })),
      };
    });
  }
  create(user: BoardUser, id: unknown, title: unknown, peer: unknown) {
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(id) ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.trim().length > 80 ||
      typeof peer !== 'string'
    )
      throw new BadRequestException(
        '회의 이름과 상대의 작업 계정 이름을 입력해 주세요.',
      );
    const guest = this.db
      .prepare('SELECT id FROM board_accounts WHERE login=?')
      .get(peer.normalize('NFKC').trim().toLowerCase())?.id;
    if (typeof guest !== 'string' || guest === user.id)
      throw new BadRequestException(
        '함께 조율할 다른 작업 계정을 확인해 주세요.',
      );
    const n = this.db
      .prepare(
        'INSERT INTO board_meetings(id,title,host,guest,created) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
      )
      .run(id, title.trim(), user.id, guest, Date.now());
    if (!n.changes) {
      const m = this.member(id, user);
      if (m.host !== user.id || m.guest !== guest || m.title !== title.trim())
        throw new ConflictException();
    }
    this.changes.next([user.id, guest]);
    return { id };
  }
  confirm(id: string, user: BoardUser, time: unknown, revision: unknown) {
    const m = this.storage.transaction(() => {
      const row = this.member(id, user);
      if (typeof time !== 'string' || !Number.isSafeInteger(revision))
        throw new BadRequestException();
      if (row.confirmed === time) return row;
      if (row.revision !== revision || row.confirmed || time <= seoulNow())
        stale();
      const changed = this.db
        .prepare(
          'UPDATE board_meetings SET confirmed=?,revision=revision+1 WHERE id=? AND revision=? AND confirmed IS NULL AND EXISTS(SELECT 1 FROM board_times WHERE meeting_id=? AND slot=? AND host_yes=1 AND guest_yes=1)',
        )
        .run(time, id, row.revision, id, time);
      if (!changed.changes) stale();
      return row;
    });
    this.changes.next([m.host, m.guest]);
    return { confirmed: time };
  }
  say(
    id: string,
    user: BoardUser,
    body: {
      text?: unknown;
      agent?: unknown;
      ownVersion?: unknown;
      revision?: unknown;
    },
  ) {
    if (
      typeof body?.text !== 'string' ||
      (body.agent !== 'noi' && body.agent !== 'sian')
    )
      throw new BadRequestException('비서와 전달할 말을 확인해 주세요.');
    const text = body.text;
    const isNoi = body.agent === 'noi';
    const commonReply = () => {
      const m = this.member(id, user);
      const show = (v: string) =>
        new Intl.DateTimeFormat('ko-KR', {
          timeZone: 'Asia/Seoul',
          month: 'numeric',
          day: 'numeric',
          weekday: 'short',
          hour: 'numeric',
          minute: '2-digit',
        }).format(new Date(v + ':00+09:00'));
      if (m.confirmed)
        return (
          show(m.confirmed) + (isNoi ? '로 회의가 잡혔어요!' : '로 확정했어.')
        );
      const both = this.slots(id)
        .filter((s) => s.host_yes && s.guest_yes && s.slot > seoulNow())
        .map((s) => show(s.slot));
      if (both.length)
        return (
          '둘 다 가능한 시간은 ' + both.join(', ') + (isNoi ? '예요.' : '야.')
        );
      return isNoi
        ? '아직 겹치는 시간이 없어요. 다른 시간도 알려 줄래요?'
        : '아직 둘 다 가능한 시간이 없어.';
    };
    const reply = () => ({
      reply: commonReply(),
      revision: this.member(id, user).revision,
    });
    if (
      /(?:시간|언제|몇\s*시).*(?:알려\s*줘|어떻게|언제|몇\s*시|있어\?|가능해\?)|(?:언제|몇\s*시).*(?:가능|확정|잡혔)/.test(
        text,
      )
    )
      return reply();
    const result = this.storage.transaction(() => {
      const m = this.member(id, user);
      const host = m.host === user.id;
      const own = host ? 'host_yes' : 'guest_yes',
        other = host ? 'guest_yes' : 'host_yes',
        version = host ? 'host_version' : 'guest_version';
      const slots = this.slots(id);
      const intent = interpret(
        text,
        slots.filter((s) => s.host_yes || s.guest_yes).map((s) => s.slot),
      );
      const booking = intent.book ? [...intent.add][0] : null;
      if (booking && m.confirmed === booking) return { m, booked: true };
      if (
        m[version] !== body.ownVersion ||
        (booking &&
          (m.revision !== body.revision ||
            m.confirmed ||
            !slots.some((s) => s.slot === booking && s[other])))
      )
        stale();
      const previous = new Set(slots.filter((s) => s[own]).map((s) => s.slot));
      const next = new Set(intent.only ? [] : previous);
      for (const v of intent.remove) next.delete(v);
      for (const v of intent.add) next.add(v);
      const remove = [...previous].filter((v) => !next.has(v));
      const add = [...next].filter((v) => !previous.has(v));
      for (const v of remove)
        this.db
          .prepare(
            'UPDATE board_times SET ' +
              own +
              '=0 WHERE meeting_id=? AND slot=?',
          )
          .run(id, v);
      for (const v of add)
        this.db
          .prepare(
            'INSERT INTO board_times(meeting_id,slot,' +
              own +
              ') VALUES(?,?,1) ON CONFLICT(meeting_id,slot) DO UPDATE SET ' +
              own +
              '=1',
          )
          .run(id, v);
      const confirmed =
        booking ?? (m.confirmed && next.has(m.confirmed) ? m.confirmed : null);
      if (add.length || remove.length || confirmed !== m.confirmed)
        this.db
          .prepare(
            'UPDATE board_meetings SET revision=revision+1,' +
              version +
              '=' +
              version +
              '+1,confirmed=? WHERE id=?',
          )
          .run(confirmed, id);
      return { m, booked: !!booking };
    });
    this.changes.next([result.m.host, result.m.guest]);
    return reply();
  }
}

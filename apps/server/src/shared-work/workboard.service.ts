import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { Subject } from 'rxjs';
import { MemoryDb } from '../memory/memory-db.service.js';

const derive = promisify(scrypt);
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const sessionAge = 30 * 24 * 60 * 60 * 1000;
export interface BoardUser {
  id: string;
  name: string;
}
export interface BoardTask {
  id: string;
  title: string;
  ownerId: string | null;
  ownerName: string | null;
  completed: number | null;
}
type Account = BoardUser & { salt: string; verifier: string };

@Injectable()
export class Workboard {
  readonly changes = new Subject<void>();
  constructor(private readonly storage: MemoryDb) {}

  private get db() {
    if (!this.storage.db || this.storage.readOnly)
      throw new ServiceUnavailableException('작업 서버 연결을 확인해 주세요.');
    return this.storage.db;
  }

  async authenticate(nameInput: unknown, password: unknown, register: boolean) {
    const name =
      typeof nameInput === 'string' ? nameInput.normalize('NFKC').trim() : '';
    if (
      !/^[\p{L}\p{N}_-]{2,32}$/u.test(name) ||
      typeof password !== 'string' ||
      password.length < 8 ||
      password.length > 128
    )
      throw new BadRequestException(
        '계정 이름은 2~32자의 문자·숫자·밑줄·붙임표, 비밀번호는 8~128자로 입력해 주세요.',
      );
    const login = name.toLowerCase();
    const existing = this.db
      .prepare('SELECT id,name,salt,verifier FROM board_accounts WHERE login=?')
      .get(login) as Account | undefined;
    const salt =
      (register ? undefined : existing?.salt) ??
      randomBytes(16).toString('hex');
    const verifier = (await derive(password, salt, 64)) as Buffer;
    let user: BoardUser;
    if (register) {
      user = { id: randomUUID(), name };
      const added = this.db
        .prepare(
          'INSERT INTO board_accounts(id,login,name,salt,verifier) VALUES(?,?,?,?,?) ON CONFLICT(login) DO NOTHING',
        )
        .run(user.id, login, name, salt, verifier.toString('hex'));
      if (!added.changes)
        throw new ConflictException('이미 사용하는 계정 이름이에요.');
    } else {
      if (
        !existing ||
        !timingSafeEqual(verifier, Buffer.from(existing.verifier, 'hex'))
      )
        throw new UnauthorizedException(
          '계정 이름과 비밀번호를 확인해 주세요.',
        );
      user = { id: existing.id, name: existing.name };
    }
    const token = randomBytes(32).toString('hex');
    this.db
      .prepare('DELETE FROM board_sessions WHERE expires <= ?')
      .run(Date.now());
    this.db
      .prepare(
        'INSERT INTO board_sessions(token,user_id,expires) VALUES(?,?,?)',
      )
      .run(digest(token), user.id, Date.now() + sessionAge);
    return { user, token };
  }

  user(token?: string): BoardUser | undefined {
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return undefined;
    return this.db
      .prepare(
        'SELECT a.id,a.name FROM board_sessions s JOIN board_accounts a ON a.id=s.user_id WHERE s.token=? AND s.expires>?',
      )
      .get(digest(token), Date.now()) as BoardUser | undefined;
  }

  logout(token: string) {
    this.db
      .prepare('DELETE FROM board_sessions WHERE token=?')
      .run(digest(token));
  }

  tasks(): BoardTask[] {
    return this.db
      .prepare(
        'SELECT t.id,t.title,t.owner AS ownerId,a.name AS ownerName,t.completed FROM board_tasks t LEFT JOIN board_accounts a ON a.id=t.owner ORDER BY t.created DESC,t.rowid DESC',
      )
      .all() as unknown as BoardTask[];
  }

  create(titleInput: unknown, id: unknown, user: BoardUser) {
    const title = typeof titleInput === 'string' ? titleInput.trim() : '';
    if (
      !title ||
      title.length > 100 ||
      typeof id !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(id)
    )
      throw new BadRequestException('작업 이름은 1~100자로 입력해 주세요.');
    const added = this.db
      .prepare(
        'INSERT INTO board_tasks(id,title,creator,created) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
      )
      .run(id, title, user.id, Date.now());
    if (!added.changes) {
      const old = this.db
        .prepare('SELECT creator,title FROM board_tasks WHERE id=?')
        .get(id);
      if (old?.creator !== user.id || old.title !== title)
        throw new ConflictException('다른 작업이 같은 번호를 사용하고 있어요.');
    } else this.changes.next();
    return { id };
  }

  transition(id: string, user: BoardUser, action: 'claim' | 'complete') {
    const result =
      action === 'claim'
        ? this.db
            .prepare(
              'UPDATE board_tasks SET owner=? WHERE id=? AND owner IS NULL AND completed IS NULL',
            )
            .run(user.id, id)
        : this.db
            .prepare(
              'UPDATE board_tasks SET completed=? WHERE id=? AND owner=? AND completed IS NULL',
            )
            .run(Date.now(), id, user.id);
    if (result.changes) this.changes.next();
    else {
      const row = this.db
        .prepare('SELECT owner FROM board_tasks WHERE id=?')
        .get(id);
      if (!row) throw new NotFoundException('작업을 찾을 수 없어요.');
      if (row.owner !== user.id) {
        if (action === 'complete')
          throw new ForbiddenException('담당자만 이 작업을 완료할 수 있어요.');
        throw new ConflictException('다른 사용자가 먼저 맡았어요.');
      }
      // A retry by the same owner after a lost response returns the existing assignment/completion.
    }
    return { id };
  }
}

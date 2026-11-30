import { readFileSync } from 'fs';
import { join } from 'path';
import { UserService } from '../../src/user/user.service';
import { photoAlive, photoProblem, photoState } from '../../src/user/line-photo.rules';

/**
 * "Photos not showing" (owner, 2026-11-26): the people whose picture does not show, by name, and
 * what fixes each — instead of "9 no photo / not a bot friend".
 */
const LINE_OK = 'https://profile.line-scdn.net/ok';
const LINE_DEAD = 'https://profile.line-scdn.net/dead';

describe('the rule', () => {
  it('an uploaded photo is never judged; an unreachable CDN puts nobody on the list', () => {
    expect(photoProblem(photoState('https://storage.googleapis.com/x.jpg', false), false, null)).toBeNull();
    expect(photoProblem(photoState(LINE_DEAD, null), true, false)).toBeNull();
    expect(photoProblem(photoState(LINE_OK, true), true, false)).toBeNull();
  });

  it('a broken or missing picture names its fix', () => {
    expect(photoProblem(photoState(LINE_DEAD, false), true, true)).toBe('fetch_fixes_it');
    expect(photoProblem(photoState(LINE_DEAD, false), true, false)).toBe('not_a_friend');
    expect(photoProblem(photoState(null, null), false, null)).toBe('not_linked');
  });

  it('asks with HEAD, falls back to GET when HEAD is refused, and a network error is "cannot tell"', async () => {
    const f = jest.fn(async (_u: string, init?: any) => ({ ok: init?.method !== 'HEAD', status: init?.method === 'HEAD' ? 405 : 200 }));
    expect(await photoAlive(LINE_OK, f as any)).toBe(true);
    expect(await photoAlive(LINE_OK, (async () => { throw new Error('down'); }) as any)).toBeNull();
  });
});

describe('the list', () => {
  const users = [
    { id: 'u1', name: 'Phak', email: 'p@x', photoUrl: LINE_DEAD, employee: { lineUserId: 'Uphak' } },
    { id: 'u2', name: 'Ann', email: 'a@x', photoUrl: LINE_DEAD, employee: { lineUserId: 'Uann' } },
    { id: 'u3', name: 'Bo', email: 'b@x', photoUrl: LINE_OK, employee: { lineUserId: 'Ubo' } },
    { id: 'u4', name: 'Cee', email: 'c@x', photoUrl: null, employee: null },
    { id: 'u5', name: 'Dee', email: 'd@x', photoUrl: 'https://storage.googleapis.com/d.jpg', employee: null },
  ];
  beforeEach(() => {
    (global as any).fetch = jest.fn(async (url: string) => ({ ok: url === LINE_OK, status: url === LINE_OK ? 200 : 404 }));
  });

  it('names each person with what fixes it, and changes nothing', async () => {
    const update = jest.fn();
    const prisma: any = { user: { findMany: async () => users, update } };
    const line: any = { enabled: true, getProfile: jest.fn(async (id: string) => (id === 'Uann' ? { userId: id, pictureUrl: LINE_OK } : null)) };
    const svc = new UserService(prisma, { log: jest.fn() } as any, line, {} as any);
    const r = await svc.linePhotoProblems();
    expect(r.problems.map((p) => [p.name, p.problem])).toEqual([
      ['Phak', 'not_a_friend'], ['Ann', 'fetch_fixes_it'], ['Cee', 'not_linked'],
    ]);
    expect(line.getProfile).toHaveBeenCalledTimes(2); // only for the broken, linked ones
    expect(update).not.toHaveBeenCalled();
  });

  it('is an admin/manager GET beside the other user routes, declared before :id', () => {
    const c = readFileSync(join(__dirname, '..', '..', 'src', 'user', 'user.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
    // manager named explicitly since RolesGuard stopped letting manager through every @Roles (2026-11-30)
    expect(c).toMatch(/@Roles\('admin', 'manager'\)\n@Controller\('users'\)/);
    expect(c.indexOf("@Get('line-photo-problems')")).toBeLessThan(c.indexOf("@Patch(':id')"));
  });
});

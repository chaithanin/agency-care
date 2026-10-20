import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FR04 - agency transfer could not be raised for an agency you do not already hold (2026-10-12).
 *
 * Reproduced on the live system before this change. Two causes, both real:
 *
 *   1. NO WAY TO FIND THE AGENCY. `GET /agencies` scopes a salesperson to
 *      `assignments: { some: { isActive: true, employeeId: <me> } }`. The whole point of a transfer
 *      request is to ask for an agency somebody ELSE holds, so the only agency that mattered was
 *      the one the requester could not look up. It also searched `name` and `code` only, while the
 *      requirement asks for name, alias or phone.
 *
 *   2. NO WAY TO NAME A DESTINATION. The server already accepted `toEmployeeId`, but the only UI
 *      that could post a request - AgencyInfoDialog - never sent one, so the service fell through
 *      to `dto.toEmployeeId || await this.myEmployeeId(user)`. Every request therefore meant "give
 *      this to me": an agency could not be moved between two other people, and an administrator
 *      with no linked employee record was refused with "No target seller".
 *
 * The server was not changed for (2) - it was already right. This is a UI gap plus one new picker
 * endpoint.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('GET /agencies/options - finding an agency you do not hold', () => {
  const ctrl = SRC('agency', 'agency.controller.ts');
  const svc = SRC('agency', 'agency.service.ts');
  const block = /async options\(q\?: string\)[\s\S]*?\n  }/.exec(svc)?.[0] ?? '';

  it('exists and is reachable by any signed-in user', () => {
    const ep = /@Get\('options'\)[\s\S]*?\n  }/.exec(ctrl)?.[0] ?? '';
    expect(ep).toContain('@Roles()');
    expect(ep).toContain('this.service.options(q)');
  });

  it('is declared ABOVE @Get(:id), or Nest reads "options" as an agency id', () => {
    // A routing order bug here is a 404 that looks like a missing agency, which is hard to spot.
    //
    // Matched as DECORATORS at the start of a line, not as bare substrings: the doc comment above
    // the endpoint contains the text "@Get(':id')" to explain this very rule, and a plain indexOf
    // finds that comment first and fails on correct code. (It did.)
    const at = (re: RegExp) => {
      const m = re.exec(ctrl);
      return m ? m.index : -1;
    };
    const options = at(/^\s*@Get\('options'\)$/m);
    const byId = at(/^\s*@Get\(':id'\)$/m);
    expect(options).toBeGreaterThan(-1);
    expect(byId).toBeGreaterThan(-1);
    expect(options).toBeLessThan(byId);
  });

  it('searches all four things a person actually knows', () => {
    for (const f of ['name', 'code', 'customerAlias', 'phone']) {
      expect(block).toContain(`${f}: { contains: term, mode: 'insensitive' }`);
    }
  });

  it('is NOT scoped to the caller - that is the entire point', () => {
    // `list()` narrows by assignment for a salesperson. `options()` must not, or the requester
    // can only find agencies they already have and no transfer can ever be requested.
    expect(block).not.toContain('assignments: { some: { isActive: true, employeeId:');
    expect(block).not.toContain('user.role');
  });

  it('returns only what identifies an agency, plus who holds it', () => {
    const select = /select: \{[\s\S]*?\n      },/.exec(block)?.[0] ?? '';
    for (const f of ['id: true', 'code: true', 'name: true', 'customerAlias: true']) {
      expect(select).toContain(f);
    }
    // No financial, scoring or contact detail leaks through a picker open to everyone.
    for (const leak of ['commissionRatePct', 'taxId', 'agencyScore', 'totalUnitsSold', 'address', 'email']) {
      expect(block).not.toContain(leak);
    }
  });

  it('caps the result, so an empty query cannot return the whole table', () => {
    expect(block).toContain('take: 30');
  });

  it('a blank query still returns a first page rather than nothing', () => {
    // An empty picker reads as broken; this is the difference between "no match" and "not loaded".
    expect(block).toContain("const where: Prisma.AgencyWhereInput = term");
    expect(block).toContain(': {};');
  });

  it('the owner is resolved from the ACTIVE assignment only', () => {
    expect(block).toContain('where: { isActive: true }');
    expect(block).toContain('ownerName');
  });
});

describe('the request dialog sends a destination', () => {
  const dlg = WEB('components', 'NewTransferRequestDialog.tsx');

  it('posts toEmployeeId, which the old path never did', () => {
    expect(dlg).toContain('toEmployeeId: toEmployee.id');
  });

  it('uses the new picker, not the role-scoped list', () => {
    expect(dlg).toContain("api.get<AgencyOption[]>('/agencies/options'");
    expect(dlg).not.toContain("api.get('/agencies'");
  });

  it('offers sellers and closers as destinations', () => {
    expect(dlg).toContain("position: 'sales,closer'");
  });

  it('refuses to send a request the server would reject anyway', () => {
    // "That seller already owns this agency" - caught before sending rather than after.
    expect(dlg).toContain('const sameOwner');
    expect(dlg).toContain('agency.ownerId === toEmployee.id');
    expect(dlg).toContain('disabled={!agency || !toEmployee || sameOwner || saving}');
  });

  it('shows who holds the agency now, before the request is sent', () => {
    expect(dlg).toContain('Currently held by');
  });

  it('keeps both request kinds', () => {
    expect(dlg).toContain("value=\"transfer\"");
    expect(dlg).toContain("value=\"share\"");
  });
});

describe('the page can now raise a request at all', () => {
  const page = WEB('pages', 'AgencyTransfersPage.tsx');

  it('has a New request action', () => {
    expect(page).toContain('setNewOpen(true)');
    expect(page).toContain('New request');
  });

  it('reloads the list after one is created', () => {
    expect(page).toContain('onCreated={load}');
  });
});

describe('the existing quick path is untouched', () => {
  it('AgencyInfoDialog still posts without a destination, and that is deliberate', () => {
    // "Ask for the agency in front of me" stays one click. The server's fallback to the caller's
    // own employee id is what makes it work, so it must not be removed.
    const info = WEB('components', 'AgencyInfoDialog.tsx');
    expect(info).toContain("api.post('/agency-transfers', { agencyId, reason, kind: 'transfer' })");
  });

  it('the server still falls back to the caller when no destination is given', () => {
    const svc = SRC('agency-transfer', 'agency-transfer.service.ts');
    expect(svc).toContain('dto.toEmployeeId || (await this.myEmployeeId(user))');
  });
});

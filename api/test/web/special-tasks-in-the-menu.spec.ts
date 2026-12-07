import { readFileSync } from 'fs';
import { join } from 'path';
import { specialTaskLevel } from '../../src/calling/special-task.rules';
import { seesSpecialTasks } from '../../../web/src/auth/specialTaskAccess';

/**
 * Special tasks shipped with one way in: a button on the Call Log, which is under Communication. Sales
 * and closers do not have Communication, so the people the call list is for could only type the
 * address. It is an entry of its own since 2026-12-07.
 */
const LAYOUT = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'Layout.tsx'), 'utf8');
const between = (from: string, to: string) => {
  const a = LAYOUT.indexOf(from);
  const b = LAYOUT.indexOf(to, a);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return LAYOUT.slice(a, b);
};
const ENTRY = "{ to: '/calls/invites', label: 'Special tasks'";

describe('Special tasks is in the menu of the people who make the calls', () => {
  it('closers and managers: in Activity, a group with no gate on it', () => {
    const activity = between("{ key: 'activity', label: 'Activity', items: [", "{ key: 'work'");
    expect(activity).toContain(ENTRY);
  });

  it('sales: in the sales menu, for those the server lets in', () => {
    expect(between('const salesNav = [', 'const staffNav')).toContain(`${ENTRY}, icon: <CampaignRoundedIcon />, hidden: !seesSpecialTasks(user) }`);
  });

  it('the menu offers it to exactly the people the server lets in', () => {
    const roles = ['manager', 'super_admin', 'admin', 'closer', 'sales', 'hr', 'marketing', 'staff', 'read_only', 'agency_user'];
    const positions = [null, 'sales', 'closer', 'online_sale', 'agency_support', 'agency_support_manager', 'businessman'];
    const wrong: string[] = [];
    let offered = 0;
    for (const role of roles) for (const activeRole of roles) for (const position of positions) {
      const user = { role, activeRole, employee: position ? { position } : null };
      const sees = seesSpecialTasks(user);
      if (sees) offered++;
      if (sees !== (specialTaskLevel(user, position) !== 'none')) wrong.push(`${role}/${activeRole}/${position}`);
    }
    expect(wrong).toEqual([]);
    expect(offered).toBeGreaterThan(0);
    expect(offered).toBeLessThan(roles.length * roles.length * positions.length);
    expect(seesSpecialTasks(null)).toBe(false);
  });

  it('an outside agency login, plain staff and read-only are not offered it', () => {
    for (const role of ['agency_user', 'staff', 'read_only']) {
      expect(seesSpecialTasks({ role, activeRole: role, employee: null })).toBe(false);
    }
    expect(seesSpecialTasks({ role: 'agency_user', activeRole: 'agency_user', employee: { position: 'sales' } })).toBe(false);
  });

  it('on the page only its own entry is lit, not Call Log (/calls) as well', () => {
    expect(LAYOUT).toContain("(loc.pathname.startsWith(path + '/') && !visibleNavItems.some((o) => o.to === loc.pathname))");
  });
});

import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CONTENT_OWNER_POSITIONS, CONTENT_OWNER_ROLES, TRAINED_POSITIONS, canOwnContent,
} from '../../src/training-test/training.rules';
import {
  TRAINING_OWNER_POSITIONS, TRAINING_OWNER_ROLES, TRAINING_REQUIRED_POSITIONS,
  canOwnTrainingContent, mustBeTrainedClient,
} from '../../../web/src/utils/trainingAccess';

/**
 * The client's copy of the training-ownership rule, held to the server's (2026-10-07).
 *
 * The page needs the rule to decide whether to show the Create button and the "Who still owes" tab.
 * The server decides for real. So there are two lists, and two lists that can drift is the exact
 * bug this codebase hit twice in two days: the CRM 360 chart whose legend came from one copy and
 * whose bars came from another, and the quota dropdown that silently dropped a category.
 *
 * Those two were caught by luck and by a crash. This one is caught here, by comparing the lists
 * directly rather than trusting that two files were edited together.
 */

describe('client and server agree on who owns the material', () => {
  it('the same roles', () => {
    expect(TRAINING_OWNER_ROLES.slice().sort()).toEqual([...CONTENT_OWNER_ROLES].sort());
  });

  it('the same positions', () => {
    expect(TRAINING_OWNER_POSITIONS.slice().sort()).toEqual([...CONTENT_OWNER_POSITIONS].sort());
  });

  it('the same people who must be trained', () => {
    expect(TRAINING_REQUIRED_POSITIONS.slice().sort()).toEqual([...TRAINED_POSITIONS].sort());
  });

  it('and give the same answer for every combination that matters', () => {
    const roles = [...CONTENT_OWNER_ROLES, 'sales', 'closer', 'staff', 'read_only', 'agency_user', ''];
    const positions = [...CONTENT_OWNER_POSITIONS, ...TRAINED_POSITIONS, 'agency_support', ''];
    for (const role of roles) {
      for (const position of positions) {
        expect(canOwnTrainingContent({ role, employee: { position } }))
          .toBe(canOwnContent({ role, position }));
      }
    }
  });

  it('both refuse someone with no user at all', () => {
    expect(canOwnTrainingContent(null)).toBe(false);
    expect(canOwnContent({})).toBe(false);
  });

  it('the client reads the position from the employee record, where it actually lives', () => {
    // `user.position` does not exist — it is `user.employee.position`. Reading the wrong one would
    // make every check fall back to the role and silently restore the old half-check.
    expect(canOwnTrainingContent({ role: 'sales', employee: { position: 'businessman' } })).toBe(true);
    expect(canOwnTrainingContent({ role: 'sales', employee: null })).toBe(false);
    expect(mustBeTrainedClient({ role: 'sales', employee: { position: 'sales' } })).toBe(true);
    expect(mustBeTrainedClient({ role: 'manager', employee: { position: 'businessman' } })).toBe(false);
  });
});

describe('the page uses the rule instead of its own list', () => {
  const PAGE = readFileSync(
    join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'TrainingTestPage.tsx'), 'utf8',
  );

  it('no role list left inline', () => {
    expect(PAGE).not.toContain("['admin', 'super_admin', 'manager'].includes");
    expect(PAGE).toContain('canOwnTrainingContent(user)');
  });

  it('the tab and the Create button are gated by the same value', () => {
    expect(PAGE).toContain('{isOwner && <Tab label="Who still owes" />}');
    expect(PAGE).toContain('<CoursesTab isManager={isOwner} />');
  });

  it('a hidden tab is not reachable by index alone', () => {
    // Tab 2 does not exist for a learner; rendering it on index alone would show the panel to
    // anyone who could set the state.
    expect(PAGE).toContain('{tab === 2 && isOwner && <OutstandingTab />}');
  });
});

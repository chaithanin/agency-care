import { readFileSync } from 'fs';
import { join } from 'path';
import { canGoBack } from '../../../web/src/utils/canGoBack';

/**
 * A back button on every page (owner, 2026-11-17: "เพิ่มปุ่มย้อนกลับ ทุกหน้าให้ไปเพจก่อนหน้าได้").
 *
 * It lives in the Layout, which wraps every route, rather than being added to a hundred pages. The
 * back buttons some pages already have are a DIFFERENT promise — "Back to agencies", "Back to
 * customers" — a fixed destination rather than the page you came from, and they are left alone.
 *
 * The owner chose: shown everywhere, disabled where there is nothing of ours to go back to.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const LAYOUT = WEB('components', 'Layout.tsx');

describe('when there is somewhere to go back to', () => {
  it('the first page of a session has nothing behind it', () => {
    // `navigate(-1)` here leaves the application — onto whatever the person had open before, or a
    // blank tab. The button must not offer that.
    expect(canGoBack({ idx: 0 })).toBe(false);
  });

  it('any page after the first does', () => {
    expect(canGoBack({ idx: 1 })).toBe(true);
    expect(canGoBack({ idx: 17 })).toBe(true);
  });

  it('a history entry this router did not create is treated as nothing behind', () => {
    // `history.pushState` from outside the router leaves no `idx`. Defaulting a missing index to
    // "there is a page behind" would hand people a button that walks them out of the app.
    expect(canGoBack({})).toBe(false);
    expect(canGoBack(null)).toBe(false);
    expect(canGoBack(undefined)).toBe(false);
  });

  it('a non-numeric or nonsense index is not trusted', () => {
    expect(canGoBack({ idx: '3' })).toBe(false);
    expect(canGoBack({ idx: NaN })).toBe(false);
    expect(canGoBack({ idx: -1 })).toBe(false);
  });
});

describe('the button itself', () => {
  it('is in the Layout, so it is on every page without touching any of them', () => {
    expect(LAYOUT).toContain('aria-label="Back to the previous page"');
    expect(LAYOUT).toContain('onClick={() => navigate(-1)}');
  });

  it('is disabled rather than hidden, which is what the owner chose', () => {
    // Hiding it would move the whole toolbar on the first page of a session; the tooltip says why
    // it is greyed out instead of leaving somebody clicking at nothing.
    expect(LAYOUT).toContain('disabled={!backAvailable}');
    expect(LAYOUT).toContain("'No previous page in this session'");
  });

  it('recomputes on every navigation', () => {
    // `history.state` is mutated outside React. Read once, the button would keep whatever it said
    // on the page it was first rendered on — disabled forever after a deep link, or enabled
    // forever after a back-to-the-start.
    expect(LAYOUT).toContain('useMemo(() => canGoBack(window.history.state), [loc.key])');
  });

  it('uses the shared rule rather than inlining the index check', () => {
    expect(LAYOUT).toContain("import { canGoBack } from '../utils/canGoBack';");
    // Paired negative: the earlier draft read `history.state.idx` straight in the component, which
    // is exactly the version with no test around its edge cases.
    expect(LAYOUT).not.toContain('?.idx ?? 0) > 0');
  });
});

describe('what it does not claim to do', () => {
  it('the pages with a fixed "back to the list" button keep it', () => {
    // The page keeps its own arrow, labelled with the list it belongs to. Since 2026-12-26 it makes the
    // same promise as the Layout button whenever this tab has a page of ours behind - Back, to wherever
    // you were (owner: "if we click click and then want to go back send us to the back page we been") -
    // and lands on the list, as last left, only for a page opened afresh (back-forward-everywhere.spec).
    const AGENCY = WEB('pages', 'AgencyDetailPage.tsx');
    expect(AGENCY).toContain("const backToAgencies = useBackTo('/agencies');");
    expect(AGENCY).toContain('onClick={backToAgencies}');
  });
});

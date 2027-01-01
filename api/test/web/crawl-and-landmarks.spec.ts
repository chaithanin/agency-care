import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Findings of the website audit, 30 Nov 2026 (squirrelscan, agency.chaithanin.com, 31/100 F).
 *
 * The app is internal and behind a sign-in, so the SEO rules that want an index (sitemap, word count,
 * about page) do not apply. What does apply, and is pinned here:
 *  - robots.txt was a 404 and nothing said "do not index": it now disallows everything, and the page
 *    carries noindex too, for crawlers that never read robots.txt;
 *  - a link pasted into LINE showed no title, description or icon;
 *  - the app had no `main` landmark anywhere and no way to skip the menu from the keyboard.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('not for a search index', () => {
  it('robots.txt disallows everything, for every crawler', () => {
    const robots = read('web', 'public', 'robots.txt');
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Disallow: \/$/m);
    expect(robots).not.toMatch(/^Allow:/m);
  });

  it('and the page says noindex itself', () => {
    expect(read('web', 'index.html')).toContain('<meta name="robots" content="noindex, nofollow" />');
  });
});

describe('a shared link says what it is', () => {
  const html = read('web', 'index.html');

  it('has a description and the Open Graph title, description and an absolute image', () => {
    expect(html).toMatch(/<meta name="description" content="[^"]{50,160}" \/>/);
    expect(html).toMatch(/<meta property="og:title" content="Agency Care" \/>/);
    expect(html).toMatch(/<meta property="og:description" content="[^"]+" \/>/);
    // A version query is allowed (#467, the new icon: LINE caches previews by URL), still absolute.
    expect(html).toMatch(/<meta property="og:image" content="https:\/\/agency\.chaithanin\.com\/icon-512\.png(\?v=\d+)?" \/>/);
  });

  it('the image it names exists', () => {
    expect(() => readFileSync(repo('web', 'public', 'icon-512.png'))).not.toThrow();
  });
});

describe('the page content is a main landmark, and the keyboard can skip to it', () => {
  const layout = read('web', 'src', 'components', 'Layout.tsx');

  it('every signed-in page renders inside main#main-content, focusable for the skip link', () => {
    // the phone's page bar (2026-12-29) comes first inside it, then the page as before
    expect(layout).toMatch(/<Box component="main" id="main-content" tabIndex=\{-1\}[^>]*>\s*<PageBarProvider>\s*<PageBar .*?\/>\s*<PushBanner \/><ErrorBoundary key=\{loc\.pathname\}>\{children\}<\/ErrorBoundary>\s*<\/PageBarProvider>\s*<\/Box>/);
    expect(layout.match(/component="main"/g)).toHaveLength(1);
  });

  it('the skip link is the first element of the shell and moves focus to the content', () => {
    const root = layout.indexOf("<Box sx={{ display: 'flex', minHeight: '100vh', flexDirection: 'column' }}>");
    const skip = layout.indexOf('href="#main-content"');
    const banner = layout.indexOf('{/* Impersonation banner */}');
    expect(root).toBeGreaterThan(-1);
    expect(skip).toBeGreaterThan(root);
    expect(skip).toBeLessThan(banner);
    expect(layout).toContain("document.getElementById('main-content')?.focus()");
    expect(layout).toContain("'&:focus': { top: 8 }");
    expect(layout).toContain('Skip to main content');
  });

  it('the sign-in page is a main landmark too', () => {
    expect(read('web', 'src', 'pages', 'LoginPage.tsx')).toContain('<Box component="main" sx={{ display: \'grid\', placeItems: \'center\'');
  });
});

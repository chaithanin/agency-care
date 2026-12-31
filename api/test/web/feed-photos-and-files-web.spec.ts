import * as fs from 'fs';
import * as path from 'path';
import { feedFiles, feedLightbox, feedPhotoOf, isPublicFeedPhoto } from '../../../web/src/utils/feedMedia';

/**
 * The Home page shows the photos and files the feed sends (owner, 2026-12-27: "The photo of the
 * activities need to show also here or the attached file"): a private one is fetched with the
 * reader's token and opens in the Visits page's viewer; a file opens itself.
 */

const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (p: string) => fs.readFileSync(path.join(WEB, p), 'utf8');

describe('a feed card’s photo keys', () => {
  it('a public url is used as it is', () => {
    expect(isPublicFeedPhoto('https://cdn/a.jpg')).toBe(true);
    expect(feedPhotoOf('https://cdn/a.jpg')).toEqual({ visitId: '', photo: { url: 'https://cdn/a.jpg' } });
  });

  it('a plan’s or a task’s file opens through the attachments endpoint', () => {
    expect(isPublicFeedPhoto('attachment:a1')).toBe(false);
    expect(feedPhotoOf('attachment:a1')).toEqual({ visitId: '', photo: { attachmentId: 'a1' } });
  });

  it('an office visit’s private photo names its visit, and the path keeps every colon after it', () => {
    expect(feedPhotoOf('office-visit:OV1:office-visits/OV1/b:c.jpg')).toEqual({ visitId: 'OV1', photo: { path: 'office-visits/OV1/b:c.jpg' } });
  });

  it('the viewer gets the visit the private paths belong to', () => {
    expect(feedLightbox(['https://cdn/a.jpg', 'office-visit:OV1:p/b.jpg', 'attachment:a1'])).toEqual({
      visitId: 'OV1', photos: [{ url: 'https://cdn/a.jpg' }, { path: 'p/b.jpg' }, { attachmentId: 'a1' }],
    });
  });

  it('files: each once, with a name', () => {
    expect(feedFiles([{ name: 'quote.pdf', attachmentId: 'f1' }, { name: 'again', attachmentId: 'f1' }, { url: 'https://cdn/x.docx' }, { name: 'nothing' }, null]))
      .toEqual([{ name: 'quote.pdf', attachmentId: 'f1', url: undefined, type: undefined }, { name: 'File', attachmentId: undefined, url: 'https://cdn/x.docx', type: undefined }]);
    expect(feedFiles(undefined)).toEqual([]);
  });
});

describe('the Home page shows them', () => {
  const page = read('pages/HomePage.tsx');
  const media = read('components/FeedMedia.tsx');

  it('the strip fetches the private photos and opens the Visits page’s viewer', () => {
    expect(page).toMatch(/resolve=\{feedPhotos\.resolve\} onOpen=\{\(i\) => feedPhotos\.open\(p\.id, i\)\}/);
    expect(page).toMatch(/\{feedPhotos\.viewer\}/);
    expect(media).toMatch(/visitsApi\.photoUrl\(visitId, photo\)/);
    expect(media).toMatch(/<PhotoLightbox /);
    // fetched blobs are let go when the page closes
    expect(media).toMatch(/URL\.revokeObjectURL/);
    // the viewer is a step: Back closes it (.claude/skills/back-forward), and it keeps only the card and the place
    expect(media).toMatch(/usePageState<\{ card: string; index: number \} \| null>\('home\.feedPhotos', null, \{ step: true \}\)/);
  });

  it('the files are listed under the photos, and open without opening the card', () => {
    expect(page).toMatch(/<FeedFiles files=\{p\.files\} \/>/);
    expect(media).toMatch(/\/attachments\/file\//);
    expect(media).toMatch(/e\.stopPropagation\(\)/);
  });
});

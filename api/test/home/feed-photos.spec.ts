import { FEED_PHOTO_LIMIT, photoUrls } from '../../src/home/feed.rules';
import { photoCountLabel, photoStrip, STRIP_LIMIT } from '../../../web/src/utils/photoStrip';

describe('photos travelling with a feed item', () => {
  it('reads the office visit shape, which is JSON objects', () => {
    expect(photoUrls([{ url: 'https://s/a.jpg', name: 'a' }, { url: 'https://s/b.jpg' }]))
      .toEqual(['https://s/a.jpg', 'https://s/b.jpg']);
  });

  it('reads the check-in shape, which is VisitPhoto rows', () => {
    expect(photoUrls([{ url: 'https://s/1.jpg' }])).toEqual(['https://s/1.jpg']);
  });

  it('accepts a bare string, in case an older record stored one', () => {
    expect(photoUrls(['https://s/old.jpg'])).toEqual(['https://s/old.jpg']);
  });

  it('drops a half-finished upload instead of showing an empty tile', () => {
    expect(photoUrls([{ url: '' }, { url: '   ' }, { name: 'no url' }, null, 42, { url: 'https://s/ok.jpg' }]))
      .toEqual(['https://s/ok.jpg']);
  });

  it('shows the same photo once', () => {
    expect(photoUrls([{ url: 'https://s/a.jpg' }, { url: 'https://s/a.jpg' }])).toEqual(['https://s/a.jpg']);
  });

  it('caps what one row carries, so the feed stays a summary', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ url: `https://s/${i}.jpg` }));
    expect(photoUrls(many)).toHaveLength(FEED_PHOTO_LIMIT);
    expect(photoUrls(many, 2)).toEqual(['https://s/0.jpg', 'https://s/1.jpg']);
  });

  it('is an empty list, never undefined, when there are no photos', () => {
    expect(photoUrls(null)).toEqual([]);
    expect(photoUrls(undefined)).toEqual([]);
    expect(photoUrls('not an array')).toEqual([]);
    expect(photoUrls({})).toEqual([]);
    expect(photoUrls([])).toEqual([]);
  });
});

describe('the strip on screen', () => {
  it('says "1 photo", not "1 photos"', () => {
    // this is the wording that was live on the feed
    expect(photoCountLabel(1)).toBe('1 photo');
    expect(photoCountLabel(2)).toBe('2 photos');
    expect(photoCountLabel(0)).toBe('No photos');
  });

  it('shows the first few and counts the rest', () => {
    const urls = ['a', 'b', 'c', 'd', 'e', 'f'];
    const s = photoStrip(urls);
    expect(s.shown).toHaveLength(STRIP_LIMIT);
    expect(s.more).toBe(6 - STRIP_LIMIT);
    expect(s.total).toBe(6);
  });

  it('has nothing left over when everything fits', () => {
    expect(photoStrip(['a', 'b'])).toEqual({ shown: ['a', 'b'], more: 0, total: 2 });
  });

  it('cleans the list the same way the server does', () => {
    expect(photoStrip(['a', '', '  ', 'a', null, 7, 'b'] as unknown)).toMatchObject({
      shown: ['a', 'b'], more: 0, total: 2,
    });
  });

  it('renders nothing rather than an empty box with no photos', () => {
    expect(photoStrip(undefined).total).toBe(0);
    expect(photoStrip([]).total).toBe(0);
  });

  it('agrees with the server about which urls survive', () => {
    const raw = [{ url: 'https://s/a.jpg' }, { url: '' }, { url: 'https://s/a.jpg' }, { url: 'https://s/b.jpg' }];
    expect(photoStrip(photoUrls(raw)).shown).toEqual(['https://s/a.jpg', 'https://s/b.jpg']);
  });
});

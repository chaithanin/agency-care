import { Link } from '@mui/material';

/** The address without its scheme, readable when the path is in Thai or Russian. */
function readable(url: string): string {
  const bare = url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  try { return decodeURI(bare); } catch { return bare; }
}

/** A web page a lead came through, opened in a new tab. Anything that is not http(s) is plain text. */
export default function WebPageLink({ url }: { url: string }) {
  if (!/^https?:\/\//i.test(url)) return <>{url}</>;
  return (
    <Link href={url} target="_blank" rel="noopener noreferrer" sx={{ overflowWrap: 'anywhere' }}>{readable(url)}</Link>
  );
}

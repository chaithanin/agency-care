/** Display name of an agency without a leading code such as "C001419 - ". The code stays searchable / in tooltips. */
export function agencyDisplayName(name?: string | null): string {
  if (!name) return '';
  return name.replace(/^\s*[A-Za-z]{0,3}\d{4,}\s*[-–—:.]?\s*/, '').trim() || name;
}

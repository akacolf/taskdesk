// Vite writes compressed siblings for hashed scripts and styles. Only serve a coding the browser accepts.
// An explicit weight wins over the wildcard, including a refusal (gzip;q=0, *;q=1).
// RFC 9110 qvalues are 0..1 with up to three fraction digits; ignore malformed entries so they cannot poison matching.
const QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

export function assetEncodings(header: string | undefined): ('br' | 'gzip')[] {
  const weights = new Map<string, number>();
  for (const part of (header ?? '').toLowerCase().split(',')) {
    const [rawCoding, ...params] = part.trim().split(';');
    const coding = rawCoding.trim();
    if (!coding) continue;
    const qParam = params.map((p) => p.trim()).find((p) => /^q\s*=/.test(p));
    if (qParam === undefined) {
      weights.set(coding, 1);
      continue;
    }
    const rawQ = qParam.replace(/^q\s*=\s*/, '');
    if (!QVALUE.test(rawQ)) continue;
    weights.set(coding, Number(rawQ));
  }
  const weight = (name: string) => weights.get(name) ?? weights.get('*') ?? 0;
  const codings = ['br', 'gzip'] as const;
  return codings.filter((c) => weight(c) > 0 && weight(c) >= weight('identity')).sort((a, b) => weight(b) - weight(a));
}

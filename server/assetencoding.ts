// Vite writes compressed siblings for hashed scripts and styles. Only serve a coding the browser accepts.
// An explicit weight wins over the wildcard, including a refusal (gzip;q=0, *;q=1).
export function assetEncodings(header: string | undefined): ('br' | 'gzip')[] {
  const weights = new Map<string, number>();
  for (const part of (header ?? '').toLowerCase().split(',')) {
    const [rawCoding, ...params] = part.trim().split(';');
    const coding = rawCoding.trim();
    if (!coding) continue;
    let q = 1;
    let valid = true;
    for (const p of params) {
      const m = /^\s*q\s*=\s*(.*)\s*$/.exec(p);
      if (!m) continue;
      if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(m[1])) {
        valid = false;
        break;
      }
      q = Number(m[1]);
    }
    if (valid) weights.set(coding, q);
  }
  const weight = (name: string) => weights.get(name) ?? weights.get('*') ?? 0;
  const codings = ['br', 'gzip'] as const;
  return codings.filter((c) => weight(c) > 0 && weight(c) >= weight('identity')).sort((a, b) => weight(b) - weight(a));
}

/** A saved card is sealed as one value: what the editor sends replaces all of it, and without a number it sends none of it.
 *  Says what is missing before a save would drop a typed field or (`hidesExp`: it has an expiry the form does not show) the expiry. */
export function cardProblem(v: Record<string, string>, hidesExp: boolean): "number" | "expiry" | null {
  if (!v.number) return ["name", "exp", "cvc", "zip"].some((f) => v[f]?.trim()) ? "number" : null;
  return hidesExp && !/^\s*\d{1,2}\s*\/\s*(\d\d){1,2}\s*$/.test(v.exp ?? "") ? "expiry" : null;
}

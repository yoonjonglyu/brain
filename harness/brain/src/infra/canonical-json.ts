/**
 * Canonical JSON for JSON-wire fingerprints. First apply native JSON semantics
 * (undefined/null, numbers, toJSON), then recursively order object keys while
 * preserving array order and literal strings. Never construct ordinary objects
 * from attacker-controlled keys such as __proto__.
 */
export function canonicalJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError('Value is not JSON serializable');
  const serialize = (input: any): string => {
    if (input === null || typeof input !== 'object') return JSON.stringify(input);
    if (Array.isArray(input)) return '[' + input.map(serialize).join(',') + ']';
    return '{' + Object.keys(input).sort().map(k => JSON.stringify(k) + ':' + serialize(input[k])).join(',') + '}';
  };
  return serialize(JSON.parse(json));
}


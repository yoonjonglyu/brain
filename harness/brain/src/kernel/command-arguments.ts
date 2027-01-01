// Structured slash arguments must not be reinterpreted as prompt tags.
export function tokenizeStructuredArguments(input: string): string[] {
  const args: string[] = [];
  let token = '';
  let quote: '"' | "'" | undefined;
  let started = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === quote) { quote = undefined; continue; }
      if (quote === '"' && c === '\\' && (input[i + 1] === '"' || input[i + 1] === '\\')) {
        token += input[++i];
      } else token += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if (/\s/.test(c)) {
      if (started) args.push(token);
      token = '';
      started = false;
    } else {
      token += c;
      started = true;
    }
  }
  if (quote) throw new Error('Unterminated quoted argument.');
  if (started) args.push(token);
  return args;
}

/** Round-trip argv: quotes, spaces, empty strings, JSON and Windows paths. */
export function serializeStructuredArguments(args: readonly string[]): string {
  return args.map(arg => '"' + arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(' ');
}

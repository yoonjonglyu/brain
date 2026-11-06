// src/core/context/budget/token-estimator.ts
// Single Responsibility: Token Estimation using CJK & Non-CJK Heuristics

export interface TokenDivisors {
  cjk: number;
  nonCjk: number;
}

export class TokenEstimator {
  private _divisors: TokenDivisors;

  constructor(divisors: TokenDivisors = { cjk: 1.5, nonCjk: 4.0 }) {
    this._divisors = divisors;
  }

  setDivisors(divisors: TokenDivisors): void {
    this._divisors = divisors;
  }

  estimateTokens(text: string | any): number {
    if (!text) return 0;
    const str = typeof text === 'string' ? text : JSON.stringify(text);
    if (!str.length) return 0;

    let cjkCount = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) ||
        (code >= 0x1100 && code <= 0x11ff)
      ) {
        cjkCount++;
      }
    }
    const nonCjkCount = str.length - cjkCount;
    return Math.ceil(
      cjkCount / this._divisors.cjk +
      nonCjkCount / this._divisors.nonCjk
    );
  }
}

export const defaultTokenEstimator = new TokenEstimator();
export default defaultTokenEstimator;


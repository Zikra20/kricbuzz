// Checks that model output contains no number we didn't give it.

const NUMBER_WORDS = /\b(two|three|five|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|century)\b/i;

const numbersIn = (text) => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

export function usesOnlyKnownNumbers(text, facts) {
  const known = new Set(numbersIn(JSON.stringify(facts)));
  return !NUMBER_WORDS.test(text) && numbersIn(text).every((n) => known.has(n));
}

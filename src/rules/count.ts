/** `1 sitemap URL`, `2 sitemap URLs`: a count as a sentence says it */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `The 1 internal link`, `All 3 internal links`: what a passing check looked at */
export function every(n: number, one: string, many?: string): string {
  return `${n === 1 ? 'The' : 'All'} ${counted(n, one, many)}`;
}

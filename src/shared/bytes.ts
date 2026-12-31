/** A size for a reader: `812 B`, `46.5 KB`, `1.2 MB`. A KB is 1,024 bytes, as in the checks' messages. */
export function bytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes.toLocaleString('en-US')} B`;
  // 1,023.96 KB would round to a full MB
  const mb = bytes / 1024 >= 1023.95;
  const value = bytes / (mb ? 1024 * 1024 : 1024);
  return `${value.toLocaleString('en-US', { maximumFractionDigits: value < 100 ? 1 : 0 })} ${mb ? 'MB' : 'KB'}`;
}

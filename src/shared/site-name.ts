/** `www.example.co.uk` is "example": the `co` belongs to the suffix */
const SUFFIX_PART = /^(?:com?|org|net|gov|edu|ac)$/;

/** The name in a hostname: "example" of `www.example.com` */
export function siteName(hostname: string): string | undefined {
  const labels = hostname.split('.').slice(0, -1);
  if (labels.length > 1 && SUFFIX_PART.test(labels.at(-1)!)) labels.pop();
  return labels.at(-1);
}

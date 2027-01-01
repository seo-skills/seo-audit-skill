/**
 * Fix text with its code set in mono: `loading="lazy"`, `<title>`, `<head>`.
 *
 * Split into React nodes, never HTML: the advice of a check can quote the site's
 * own headings and addresses.
 */

const CODE = /([a-z-]+="[^"]*"|<[a-z0-9]+>)/gi;

export function FixText({ text }: { text: string }) {
  const parts = text.split(CODE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="font-mono text-[0.92em]">
            {part}
          </code>
        ) : (
          part
        )
      )}
    </>
  );
}

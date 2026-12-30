/**
 * Addresses of image services: which file they serve, and in which format.
 *
 * `/_next/image?url=%2Fphotos%2F2.jpg&w=640` serves `2.jpg`, converted to
 * what the browser accepts. Read by its own path it is a file called "image",
 * and `…/format:webp/photo.png` reads as a PNG though a WebP comes back.
 */

const IMAGE_FILE = /\.(?:png|jpe?g|webp|avif|gif|svg|bmp|tiff?|heic)(?:$|[?#])/i;

/** Services that name the original in a parameter whatever it looks like: Next.js, Vercel, Netlify and Astro */
const OPTIMIZER_PATH = /\/(?:_next\/image|_vercel\/image|\.netlify\/images|_image)\/?$/;
/** Of these, the ones that choose the format by the browser's `Accept` */
const NEGOTIATES = /\/(?:_next\/image|_vercel\/image|\.netlify\/images)\/?$/;

const parse = (address: string): URL | null => {
  try {
    return new URL(address, 'https://relative.invalid/');
  } catch {
    return null;
  }
};

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The address one service was given, or null when `url` is a file of its own */
function inner(url: URL): string | null {
  const optimizer = OPTIMIZER_PATH.test(url.pathname);
  for (const name of ['url', 'href', 'src', 'image']) {
    const value = url.searchParams.get(name);
    if (value && (optimizer || IMAGE_FILE.test(value))) return value;
  }
  // "/image/https%3A%2F%2Fhost%2Fa.png" (Notion), "/cdn-cgi/image/width=80/https://host/a.png" (Cloudflare)
  const embedded = /\/(https?:\/\/?[^/].*)$/i.exec(decoded(url.pathname));
  if (embedded) return embedded[1]!;
  // "…/image/width=80//images/a.png": a second slash before a folder; only a name with a dot is a host
  return /\/cdn-cgi\/image\/[^/]*=[^/]*(\/.+)$/.exec(url.pathname)?.[1]?.replace(/^\/{2,}(?![^/]*\.[^/]*\/)/, '/') ?? null;
}

/** The address of the file a service resizes or converts; the address itself when no service is in between */
export function originalImage(address: string): string {
  let found = address;
  for (let depth = 0; depth < 3; depth++) {
    const url = parse(found);
    const next = url && inner(url);
    if (!next) break;
    found = next;
  }
  return found;
}

/** One key for every address of the same source file: a service's widths of it, and the file itself */
export function sourceFile(address: string): string {
  try {
    const url = new URL(originalImage(address), address);
    url.hash = '';
    return url.href;
  } catch {
    return address;
  }
}

/** The name of the file an address serves, decoded and without its query */
export function imageFileName(address: string): string {
  const url = parse(originalImage(address));
  const path = url ? url.pathname : address;
  return decoded(path.split('/').pop() ?? '').split('/').pop() ?? '';
}

/**
 * The format an address serves, in lower case: `webp`, `png`, or `auto` when
 * the service picks the best one the browser accepts. Empty when the address
 * does not say.
 */
export function imageFormat(address: string): string {
  const url = parse(address);
  if (!url) return '';
  const asked =
    /(?:^|[/,;])(?:format[:=,_]|f_)(auto|avif|webp|png|(?:baseline-)?jpe?g|gif)(?=$|[/,;])/i.exec(url.pathname)?.[1] ??
    ['format', 'fm', 'f', 'output'].map((name) => url.searchParams.get(name)).find((value) => value && /^(?:auto|avif|webp|png|(?:baseline-)?jpe?g|gif|mp4|webm)$/i.test(value)) ??
    (/(?:^|,)format(?:,|$)/.test(url.searchParams.get('auto') ?? '') ? 'auto' : undefined);
  if (asked) return asked.toLowerCase().replace('baseline-', '');
  const own = /\.([a-z0-9]{2,5})$/i.exec(imageFileName(address))?.[1]?.toLowerCase() ?? '';
  // They convert photos and leave vector files alone
  return NEGOTIATES.test(url.pathname) && own !== 'svg' ? 'auto' : own;
}

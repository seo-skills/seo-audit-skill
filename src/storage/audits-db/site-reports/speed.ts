/** How fast pages answer, how large they are, and the vitals a browser measured */
import type { ReportSource, SectionDraft } from './draft.js';
import { HTML_PAGES, notStored, rangeChart, within } from './parts.js';

const KB = 1024;

export function speedSection(source: ReportSource): SectionDraft {
  source.readKnown(['response_ms', 'size_bytes', 'html_transfer_bytes', 'lcp_ms', 'cls', 'inp_ms', 'compression']);
  const compression = source.has('compression');
  const past = (id: string, label: string, field: string, condition: string, hint: string) => ({
    id, label, tone: 'warn' as const, hint, ...(source.has(field) ? { filters: [...HTML_PAGES, `${field}${condition}`] } : { value: null }),
  });
  const rendered = source.has('lcp_ms') || source.has('cls') || source.has('inp_ms');
  // A page the browser did not visit has no vitals; one it did may lack a reading
  const visited = source.has('render_state') ? [...HTML_PAGES, 'render_state=done'] : HTML_PAGES;
  return {
    figures: [
      past('slow', 'Slow to answer', 'response_ms', '>800', 'More than 800 ms'),
      past('large', 'Large HTML', 'html_transfer_bytes', `>${100 * KB}`, 'More than 100 KB, compressed'),
      past('slow-lcp', 'Slow LCP', 'lcp_ms', '>=2500', 'Largest content after 2.5 s or more'),
      past('shifting', 'Layout shifts', 'cls', '>=0.1', 'CLS of 0.1 or more'),
      past('slow-inp', 'Slow to react', 'inp_ms', '>=200', 'INP of 200 ms or more'),
      { id: 'not-compressed', label: 'HTML not compressed', hint: 'Small pages included', ...(compression ? { filters: [...HTML_PAGES, 'compression=none'] } : { value: null }) },
    ],
    charts: [
      rangeChart(source, { id: 'response-time', title: 'Response time', hint: 'One reading of each HTML page, from where the audit ran', field: 'response_ms', of: HTML_PAGES, cuts: [100, 200, 500], scale: 'ms' }),
      rangeChart(source, { id: 'html-size', title: 'HTML size, uncompressed', field: 'size_bytes', of: HTML_PAGES, cuts: [50 * KB, 100 * KB, 250 * KB, 500 * KB], scale: 'bytes' }),
      rangeChart(source, { id: 'html-transfer', title: 'HTML size, compressed', field: 'html_transfer_bytes', of: HTML_PAGES, cuts: [10 * KB, 25 * KB, 50 * KB], scale: 'bytes' }),
      compression && {
        id: 'compression',
        title: 'Compression of the HTML',
        hint: 'What the server answered this audit with, which asks for Brotli over https only and never for Zstandard',
        kind: 'parts',
        of: HTML_PAGES,
        bars: within(HTML_PAGES, [
          { id: 'br', label: 'Brotli', filters: ['compression=br'] },
          { id: 'gzip', label: 'gzip', filters: ['compression=gzip'] },
          { id: 'zstd', label: 'Zstandard', filters: ['compression=zstd'] },
          { id: 'deflate', label: 'deflate', rare: true, filters: ['compression=deflate'] },
          { id: 'other', label: 'Another kind', rare: true, filters: ['compression=other'] },
          { id: 'none', label: 'Not compressed', filters: ['compression=none'] },
          { id: 'unknown', label: 'Not known', rare: true, filters: ['compression:empty'] },
        ]),
      },
      rangeChart(source, { id: 'lcp', title: 'Largest Contentful Paint', field: 'lcp_ms', of: visited, cuts: [1000], scale: 'ms' }),
      rangeChart(source, { id: 'cls', title: 'Cumulative Layout Shift', field: 'cls', of: visited, cuts: [], scale: 'score' }),
      rangeChart(source, { id: 'inp', title: 'Interaction to Next Paint', hint: 'From one simulated interaction', field: 'inp_ms', of: visited, cuts: [], scale: 'ms' }),
    ],
    notes: [source.hasPages && !rendered && 'No page was measured in a browser, so there are no LCP, CLS and INP readings. Audit with rendering to get them.', source.hasPages && !compression && notStored('How the HTML was compressed')],
  };
}

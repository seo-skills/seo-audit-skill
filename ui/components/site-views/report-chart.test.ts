/** A ranking of sizes writes each with its unit, as the list of files does, and draws them by their bytes */
import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ReportChart } from '../../../src/storage/audits-db/site-reports-model.js';
import { PlacedChart } from './ReportChart.js';

it('says 16 bytes as 16 B, and never as a bare number', () => {
  const bar = (name: string, value: number, previous: number | null) => ({ id: name, label: `https://shop.test/${name}`, value, previous, tone: 'neutral', target: { view: 'files', query: { file: name } } });
  const chart = {
    id: 'largest', title: 'Largest files', unit: 'bytes', kind: 'ranking', total: 4,
    bars: [bar('film.mp4', 2_097_152, 2_097_152), bar('a.js', 90_000, 60_000), bar('b.js', 1024, null), bar('s.css', 16, 16)],
  } as unknown as ReportChart;
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PlacedChart, { auditId: 'a', compared: true, placed: { id: 'largest', title: chart.title, charts: [chart], said: [], hints: [] } as never })));
  expect([...html.matchAll(/class="chart-number figure">(.*?)<\/span>/g)].map(([, said]) => said)).toEqual(['2 MB', '87.9 KB', '1 KB', '16 B']);
  expect(html).toContain('\n16 B"');
  // The numbers' column is as wide as what is written in it
  expect(html).toContain('--digits:7ch');
  const widths = [...html.matchAll(/width:([\d.e-]+)%/g)].map(([, width]) => Number(width));
  expect(widths[0]).toBe(100);
  expect(widths[1]).toBeCloseTo(4.29, 1);
});

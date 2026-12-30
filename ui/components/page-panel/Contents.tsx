/** Images and Structured data: what is in the page's stored HTML, read by the server */

import { useState } from 'react';
import { htmlGone } from '../../lib/page-html.js';
import { readableUrl } from '../../lib/url-display.js';
import type { PageRead } from '../../lib/usePageRead.js';
import type { PageContentsDto, PageDetailDto, PageImage } from '../../../electron/shared/ipc-types.js';
import { LivePage } from '../LivePage.js';
import { SearchField } from '../SearchField.js';
import { Segmented } from '../Segmented.js';
import { Status } from '../Status.js';
import { UrlList, UrlText } from '../UrlText.js';
import { count } from '../compare/words.js';
import { Block, Muted, Sentence, TableBox, pending } from './parts.js';

/** Rows drawn until more are asked for */
const FIRST = 200;

const NOT_STORED = 'Audit the site again with page HTML stored to see them here.';

function Gone({ contents, what }: { contents: PageContentsDto; what: string }) {
  return (
    <Sentence>
      {what} are read from the page's stored HTML. {htmlGone(contents)} {NOT_STORED}
    </Sentence>
  );
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export function Images({ read, page }: { read: PageRead<PageContentsDto>; page: PageDetailDto['page'] }) {
  const [which, setWhich] = useState<'all' | 'no-alt'>('all');
  const [search, setSearch] = useState('');
  const [whole, setWhole] = useState(false);
  if (!read.data) return read.data === null ? <Sentence>This audit is no longer stored.</Sentence> : <>{pending(read, 'The images')}</>;
  const { images, stored, url } = read.data;
  if (!stored) {
    return (
      <div className="space-y-2">
        <Gone contents={read.data} what="Images" />
        {page?.images != null && <Sentence>The audit counted {count(page.images)} {page.images === 1 ? 'image' : 'images'} on this page.</Sentence>}
      </div>
    );
  }
  const inline = images.inline > 0 ? ` ${count(images.inline)} more ${images.inline === 1 ? 'has its' : 'have their'} data in the HTML itself, and ${images.inline === 1 ? 'is' : 'are'} not listed.` : '';
  if (images.total === 0) return <Sentence>This page has no images in its HTML.{inline}</Sentence>;
  const noAlt = images.rows.filter((image) => image.alt === null).length;
  const wanted = search.trim().toLowerCase();
  const matching = images.rows.filter((image) => (which === 'all' || image.alt === null) && (!wanted || `${image.src} ${readableUrl(image.src)} ${image.alt ?? ''}`.toLowerCase().includes(wanted)));
  const rows = whole ? matching : matching.slice(0, FIRST);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented
          label="Which images"
          value={which}
          options={[
            { value: 'all', label: `All ${count(images.total)}` },
            { value: 'no-alt', label: `No alt attribute ${count(noAlt)}` },
          ]}
          onChange={setWhich}
        />
        <SearchField value={search} onChange={setSearch} placeholder="Find in URL or alt text" label="Find images by URL or alt text" />
      </div>
      <div className="mb-3">
        <Sentence>
          {count(images.total)} {images.total === 1 ? 'image' : 'images'} in the HTML the server sent.{inline}
          {images.rows.length < images.total && ` The first ${count(images.rows.length)} are listed.`}
        </Sentence>
      </div>
      {rows.length === 0 ? (
        <Sentence>No image matches.</Sentence>
      ) : (
        <UrlList className="table-sticky links-box" urls={rows.map(({ src }) => src)} withHost={hostOf(url)}>
          <table className="tbl tbl-links text-[13px]">
            <thead>
              <tr>
                <th scope="col" className="w-[44%]">Image</th>
                <th scope="col">Alt text</th>
                <th scope="col" className="w-[112px]">Width × height</th>
                <th scope="col" className="w-[84px]">Loading</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((image, i) => (
                <ImageRow key={i} image={image} />
              ))}
            </tbody>
          </table>
        </UrlList>
      )}
      {rows.length < matching.length && (
        <button type="button" className="btn mt-3" onClick={() => setWhole(true)}>
          Show all {count(matching.length)}
        </button>
      )}
    </>
  );
}

function ImageRow({ image }: { image: PageImage }) {
  const { src, alt, width, height, lazy } = image;
  return (
    <tr>
      <td data-cell="wide">
        <span className="flex items-center gap-1 min-w-0">
          <span className="min-w-0 flex-1 font-mono text-xs">
            <UrlText url={src} />
          </span>
          <LivePage url={src} />
        </span>
      </td>
      <td data-cell="wide" className="[overflow-wrap:anywhere]">{alt === null ? 'No alt attribute' : alt.trim() === '' ? <Muted>empty (decorative)</Muted> : alt}</td>
      <td className="figure">{width || height ? `${width ?? '?'} × ${height ?? '?'}` : <Muted>not set</Muted>}</td>
      <td className="text-[var(--color-text-secondary)]">{lazy ? 'lazy' : 'eager'}</td>
    </tr>
  );
}

const FORMATS = { 'json-ld': 'JSON-LD', microdata: 'Microdata', rdfa: 'RDFa' } as const;

export function StructuredData({ read }: { read: PageRead<PageContentsDto> }) {
  if (!read.data) return read.data === null ? <Sentence>This audit is no longer stored.</Sentence> : <>{pending(read, 'The structured data')}</>;
  const { structured, stored } = read.data;
  if (!stored) return <Gone contents={read.data} what="Structured data blocks" />;
  if (structured.total === 0) return <Sentence>This page has no structured data in its HTML: no JSON-LD, no microdata and no RDFa.</Sentence>;
  return (
    <Block
      title={`${count(structured.total)} ${structured.total === 1 ? 'item' : 'items'}`}
      note={`As written in the HTML the server sent.${structured.rows.length < structured.total ? ` The first ${count(structured.rows.length)} are listed.` : ''} Whether each is complete is said by the schema checks, in Issues.`}
    >
      <TableBox label="Structured data">
        <table className="tbl text-[13px] min-w-[520px]">
          <thead>
            <tr>
              <th scope="col" className="w-[28%]">Type</th>
              <th scope="col" className="w-[96px]">Format</th>
              <th scope="col">Properties</th>
            </tr>
          </thead>
          <tbody>
            {structured.rows.map((item, i) => (
              <tr key={i}>
                <td className="font-medium [overflow-wrap:anywhere]">{item.error ? <Status status="fail" word="Not valid JSON" /> : item.types.join(', ') || <Muted>no type</Muted>}</td>
                <td className="text-[var(--color-text-secondary)]">{FORMATS[item.format]}</td>
                <td className="[overflow-wrap:anywhere]">
                  {item.error ?? (item.fields.join(', ') || <Muted>none</Muted>)}
                  {item.source && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[var(--color-text-secondary)]">As written</summary>
                      <pre className="mt-1 max-h-80 overflow-auto p-2 bg-[var(--color-bg)] font-mono text-xs whitespace-pre-wrap" tabIndex={0}>{item.source}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </Block>
  );
}

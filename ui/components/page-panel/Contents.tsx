/** Images and Structured data: what is in the page's stored HTML, read by the server */

import { useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { rerunHref } from '../../lib/audit-state.js';
import { htmlGone } from '../../lib/page-html.js';
import { readableUrl } from '../../lib/url-display.js';
import type { PageRead } from '../../lib/usePageRead.js';
import type { PageContentsDto, PageDetailDto, PageImage, PageSchemaDto } from '../../../electron/shared/ipc-types.js';
import { LivePage } from '../LivePage.js';
import { SearchField } from '../SearchField.js';
import { Segmented } from '../Segmented.js';
import { UrlList, UrlText } from '../UrlText.js';
import { count } from '../compare/words.js';
import { LINK, Muted, Sentence, pending } from './parts.js';
import { SchemaTree } from './SchemaTree.js';

/** Rows drawn until more are asked for */
const FIRST = 200;

/** To the form as this audit was run. Its options are on the audit and not on the page, so they are read on the way. */
function AuditAgain({ audit }: { audit: PageDetailDto['audit'] }) {
  const navigate = useNavigate();
  const plain = rerunHref(audit.startUrl, {}, false, audit.auditId);
  const go = async (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // Without them the form opens with the address alone, and shows what it is set to
    const detail = await getReads().getAuditDetail(audit.auditId).catch(() => null);
    const run = detail?.result.run ?? detail?.audit.run;
    void navigate(detail ? rerunHref(audit.startUrl, { ...detail.result, ...(run && { run }) }, false, audit.auditId) : plain);
  };
  return (
    <Link className={`${LINK} panel-again`} to={plain} onClick={(event) => void go(event)}>
      Audit the site again
    </Link>
  );
}

function Gone({ contents, what, audit }: { contents: PageContentsDto; what: string; audit?: PageDetailDto['audit'] }) {
  return (
    <Sentence>
      {what} are read from the page's stored HTML. {htmlGone(contents)} {audit ? <AuditAgain audit={audit} /> : 'Audit the site again'} with page HTML stored to see them here.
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

export function Images({ read, page, audit }: { read: PageRead<PageContentsDto>; page: PageDetailDto['page']; audit?: PageDetailDto['audit'] }) {
  const [which, setWhich] = useState<'all' | 'no-alt'>('all');
  const [search, setSearch] = useState('');
  const [whole, setWhole] = useState(false);
  if (!read.data) return read.data === null ? <Sentence>This audit is no longer stored.</Sentence> : <>{pending(read, 'The images')}</>;
  const { images, stored, url } = read.data;
  if (!stored) {
    return (
      <div className="space-y-2">
        <Gone contents={read.data} what="Images" audit={audit} />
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

/** `contents` says whether there is any; the tree itself is read when the section is opened */
export function StructuredData({ read, schema, audit }: { read: PageRead<PageContentsDto>; schema: PageRead<PageSchemaDto>; audit?: PageDetailDto['audit'] }) {
  if (!read.data) return read.data === null ? <Sentence>This audit is no longer stored.</Sentence> : <>{pending(read, 'The structured data')}</>;
  if (!read.data.stored) return <Gone contents={read.data} what="Structured data blocks" audit={audit} />;
  if (read.data.structured.total === 0) return <Sentence>This page has no structured data in its HTML: no JSON-LD, no microdata and no RDFa.</Sentence>;
  if (!schema.data) return schema.data === null ? <Sentence>This audit is no longer stored.</Sentence> : <>{pending(schema, 'The structured data')}</>;
  return <SchemaTree key={schema.data.url} page={schema.data} />;
}

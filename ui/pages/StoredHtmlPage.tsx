/** A page as one audit stored it, to read, search and copy: its text, its HTML, or the page after its scripts ran */

import { useNavigate, useParams } from 'react-router-dom';
import { pageDiffHref } from '../lib/page-links.js';
import { PageError } from '../components/PageError.js';
import { SourceBox } from '../components/page/PageDiffView.js';
import { PageHeader } from '../components/page/PageHeader.js';
import { PageSource } from '../components/source/PageSource.js';
import { sourceQuery, useSourceAddress } from '../components/source/useSourceAddress.js';

export function StoredHtmlPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { view, settings, set, params } = useSourceAddress('html');
  const url = params.get('url') ?? '';
  if (!url) return <PageError kind="not-found" message="This address names no page." />;
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <PageHeader auditId={id} url={url} current="html" />
      <SourceBox>
        <PageSource
          auditId={id}
          url={url}
          view={view}
          expanded
          settings={settings}
          onSettings={(next) => set({ settings: next })}
          onChange={(next) => {
            if (next.compareAuditId === null) set({ view: next.view });
            else navigate(`${pageDiffHref(id, url, next.compareAuditId)}${sourceQuery({ view: next.view, settings }, 'text')}`);
          }}
        />
      </SourceBox>
    </div>
  );
}

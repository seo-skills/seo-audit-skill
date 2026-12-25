/** One page's text and HTML in this audit against another stored version of it. */

import { useParams } from 'react-router-dom';
import { useAddress } from '../lib/useAddress.js';
import { PageError } from '../components/PageError.js';
import { PageDiffView } from '../components/page/PageDiffView.js';
import { PageHeader } from '../components/page/PageHeader.js';

export function PageDiffPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const url = params.get('url') ?? '';
  if (!url) return <PageError kind="not-found" message="This address names no page." />;
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <PageHeader auditId={id} url={url} current="diff" />
      <PageDiffView
        url={url}
        auditId={id}
        against={params.get('against') ?? undefined}
        onAgainst={(version) => setParams({ against: version.auditId })}
      />
    </div>
  );
}

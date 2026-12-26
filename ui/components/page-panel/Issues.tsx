/** Issues: what every check said of the page, what is worth most first, and what is never scored apart */

import { Status } from '../Status.js';
import { RuleCard } from '../RuleCard.js';
import { count } from '../compare/words.js';
import { pagesHref } from '../../lib/page-links.js';
import { getCategoryById } from '../../../src/categories/index.js';
import type { NotMeasuredReason } from '../../../src/types.js';
import type { PageDetailDto } from '../../../electron/shared/ipc-types.js';
import { Block, Sentence } from './parts.js';

type Issue = PageDetailDto['issues'][number];

/** Weight in the score: the check's in its category, times the category's */
const worth = (issue: Issue): number => issue.weight * (getCategoryById(issue.categoryId)?.weight ?? 1);
const heaviest = (issues: Issue[]): Issue[] => issues.sort((a, b) => worth(b) - worth(a) || a.ruleId.localeCompare(b.ruleId));

/** The counts a reader is told are of scored checks; advisory ones are reported and never scored */
export function groupIssues(issues: readonly Issue[]): { fails: Issue[]; warns: Issue[]; advisory: Issue[]; unmeasured: Issue[] } {
  const of = (test: (issue: Issue) => boolean) => heaviest(issues.filter(test));
  return {
    fails: of(({ status, advisory }) => status === 'fail' && !advisory),
    warns: of(({ status, advisory }) => status === 'warn' && !advisory),
    advisory: [...of(({ status, advisory }) => status === 'fail' && advisory), ...of(({ status, advisory }) => status === 'warn' && advisory)],
    unmeasured: issues.filter(({ status }) => status === 'not-measured'),
  };
}

export function Issues({ detail, check }: { detail: PageDetailDto; /** The check to open at */ check: string | null }) {
  const { issues, passed, ruleMetadata, audit } = detail;
  const { fails, warns, advisory, unmeasured } = groupIssues(issues);
  const cards = (list: Issue[]) => (
    <div className="tbl">
      {list.map((issue) => (
        <RuleCard
          key={issue.ruleId}
          rule={{
            ruleId: issue.ruleId,
            status: issue.status,
            score: issue.status === 'fail' ? 0 : 50,
            weight: issue.weight,
            message: issue.message,
            ...(issue.details && { details: issue.details }),
            ...(issue.advisory && { advisory: true }),
            ...(issue.reason && { reason: issue.reason as NotMeasuredReason }),
          }}
          metadata={ruleMetadata[issue.ruleId]}
          collapsed
          open={issue.ruleId === check}
          pagesHref={detail.page ? pagesHref(audit.auditId, `issue=${issue.ruleId}`) : undefined}
        />
      ))}
    </div>
  );
  return (
    <>
      <div className="flex flex-wrap gap-x-5 gap-y-1 mb-4">
        <Status status="fail" word={`${count(fails.length)} ${fails.length === 1 ? 'fails' : 'fail'}`} />
        <Status status="warn" word={`${count(warns.length)} ${warns.length === 1 ? 'warning' : 'warnings'}`} />
        {advisory.length > 0 && <Status status="advisory" word={`${count(advisory.length)} advisory`} />}
        {passed && <Status status="pass" word={`${passed.unknown > 0 ? 'at least ' : ''}${count(passed.count)} ${passed.count === 1 ? 'passes' : 'pass'}`} />}
        <Status status="not-measured" word={`${count(unmeasured.length)} not measured`} />
      </div>
      {passed !== null && passed.unknown > 0 && (
        <div className="mb-4">
          <Sentence>
            {passed.unknown === 1 ? '1 more check' : `${count(passed.unknown)} more checks`} passed on some pages and did not run on others. Passes are stored as a count, so whether this page is among them is not known.
          </Sentence>
        </div>
      )}
      {fails.length + warns.length === 0 ? (
        <div className="mb-7">
          <Sentence>{detail.page && detail.page.state !== 'audited' ? 'The page gave no answer, so no check could run on it.' : 'No scored check failed or warned on this page.'}</Sentence>
        </div>
      ) : (
        <Block title="Issues on this page" note="Fails first, then warnings; in each, the check that weighs most in the score is on top.">
          {cards([...fails, ...warns])}
        </Block>
      )}
      {advisory.length > 0 && (
        <Block title="Advisory" note="Reported, and never part of the score.">
          {cards(advisory)}
        </Block>
      )}
      {unmeasured.length > 0 && (
        <details className="mt-4" open={unmeasured.some(({ ruleId }) => ruleId === check)}>
          <summary className="cursor-pointer text-sm font-semibold">
            Not measured <span className="figure">{count(unmeasured.length)}</span>
          </summary>
          <div className="mt-2">{cards(unmeasured)}</div>
        </details>
      )}
    </>
  );
}

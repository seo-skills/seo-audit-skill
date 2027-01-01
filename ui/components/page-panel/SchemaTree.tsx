/** A page's structured data as a tree of items: each issue on the row of the field it is about, with whose rule it is */

import { useEffect, useState, type ReactNode } from 'react';
import { itemsIn, issuesOf, typeName, type IssueLevel, type IssueSource, type SchemaEntry, type SchemaField, type SchemaIssue, type SchemaItem, type SchemaValue } from '../../../src/structured-data/model.js';
import type { PageSchemaDto } from '../../../electron/shared/ipc-types.js';
import { safeHref } from '../../lib/format.js';
import { schemaJson } from '../../lib/schema-json.js';
import { count } from '../compare/words.js';
import { Segmented } from '../Segmented.js';
import { StatusShape, type StatusKind } from '../Status.js';
import { Pick } from './Links.js';
import { Muted, Sentence } from './parts.js';

type Which = 'all' | IssueSource;

/** Values of one property, and items of the page, drawn until more are asked for */
const FIRST = 50;

const FORMATS = { 'json-ld': 'JSON-LD', microdata: 'Microdata', rdfa: 'RDFa' } as const;
const SOURCES: Record<IssueSource, string> = { 'schema.org': 'Schema.org', google: 'Google' };
const SHAPES: Record<IssueLevel, StatusKind> = { error: 'fail', warning: 'warn', note: 'advisory' };

const shows = (which: Which) => (issue: SchemaIssue): boolean => which === 'all' || issue.source === which;

interface Found {
  /** Errors and warnings */
  wrong: number;
  /** No issues, and still to be found */
  notes: number;
  worst: IssueLevel | null;
}

/** What is said of an item and of everything in it */
function foundIn(item: SchemaItem, which: Which): Found {
  const levels = [...itemsIn(item)].flatMap((one) => issuesOf(one).filter(shows(which)).map(({ level }) => level));
  const notes = levels.filter((level) => level === 'note').length;
  return { wrong: levels.length - notes, notes, worst: (['error', 'warning', 'note'] as const).find((level) => levels.includes(level)) ?? null };
}

const worstIn = (entry: SchemaEntry, which: Which): IssueLevel | null => (entry.kind === 'unread' ? (which === 'all' ? 'error' : null) : foundIn(entry.item, which).worst);
const isProblem = (level: IssueLevel | null): boolean => level === 'error' || level === 'warning';

/** The shape for a whole page's structured data; null when nothing in it is wrong */
export function worstShape({ entries }: { entries: PageSchemaDto['entries'] }): 'fail' | 'warn' | null {
  const levels = entries.map((entry) => worstIn(entry, 'all'));
  return levels.includes('error') ? 'fail' : levels.includes('warning') ? 'warn' : null;
}

export function SchemaTree({ page }: { page: PageSchemaDto }) {
  const [which, setWhich] = useState<Which>('all');
  const [only, setOnly] = useState<'all' | 'problem'>('all');
  const { counts, checkedAgainst, entries } = page;
  // One source's rules list what it says something of; a script no one can read is about neither
  const under = which === 'all' ? entries : entries.filter((entry) => worstIn(entry, which) !== null);
  const wrong = under.filter((entry) => isProblem(worstIn(entry, which)));
  const listed = only === 'problem' ? wrong : under;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented
          label="Which items"
          value={only}
          options={[
            { value: 'all', label: `All ${count(under.length)}` },
            { value: 'problem', label: `With a problem ${count(wrong.length)}` },
          ]}
          onChange={setOnly}
        />
        <Pick
          label="Whose rules"
          any={`All issues ${count(counts['schema.org'] + counts.google + counts.unread)}`}
          value={which === 'all' ? undefined : which}
          options={{ 'schema.org': `Schema.org ${count(counts['schema.org'])}`, google: `Google ${count(counts.google)}` }}
          onPick={(next) => setWhich((next as IssueSource | null) ?? 'all')}
        />
        {entries.some(({ kind }) => kind === 'item') && <CopyJson entries={entries} />}
      </div>
      <div className="mb-3">
        <Sentence>
          {count(page.total)} {page.total === 1 ? 'item' : 'items'} in the HTML the server sent.{page.cutAt !== null && ` Only the first ${count(page.cutAt)} items were read, the ones inside others included.`}
        </Sentence>
      </div>
      {listed.length === 0 ? (
        <Sentence>{which === 'google' ? 'Nothing Google requires is missing.' : which === 'schema.org' ? 'Nothing here goes against schema.org.' : 'Nothing here has a problem.'}</Sentence>
      ) : (
        <div className="schema-tree">
          <Shown all={listed}>{(entry, i) => <Entry key={`${which} ${only} ${i}`} entry={entry} which={which} />}</Shown>
        </div>
      )}
      <p className="mt-4 text-xs text-[var(--color-text-muted)] max-w-[80ch]">
        Checked against <Out href="https://schema.org/docs/releases.html">{checkedAgainst.vocabulary}</Out> (
        <Out href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</Out>, shortened to its names) and{' '}
        <Out href="https://developers.google.com/search/docs/appearance/structured-data/search-gallery">Google Search Central</Out> as of {checkedAgainst.googleReadOn}. A circle marks a note: no mistake, and not counted.
      </p>
    </>
  );
}

function CopyJson({ entries }: { entries: readonly SchemaEntry[] }) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(null), 1500);
    return () => window.clearTimeout(timer);
  }, [said]);
  const unread = entries.filter(({ kind }) => kind === 'unread').length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(schemaJson(entries));
      setSaid('Copied');
    } catch {
      setSaid('Copy failed');
    }
  };
  return (
    <button type="button" className="btn btn-ghost ml-auto" title={unread > 0 ? `Without ${count(unread)} that cannot be read` : 'Every item of the page'} onClick={() => void copy()}>
      <span aria-live="polite">{said ?? 'Copy as JSON'}</span>
    </button>
  );
}

function Shown<T>({ all, children }: { all: readonly T[]; children: (one: T, i: number) => ReactNode }) {
  const [whole, setWhole] = useState(false);
  const listed = whole ? all : all.slice(0, FIRST);
  return (
    <>
      {listed.map(children)}
      {listed.length < all.length && (
        <button type="button" className="btn my-2" onClick={() => setWhole(true)}>
          Show all {count(all.length)}
        </button>
      )}
    </>
  );
}

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={safeHref(href)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">
    {children}
  </a>
);

/** A row that opens. What is inside is drawn only while it is open: a listing can hold thousands of rows. */
function Fold({ open: first, head, className, children }: { open: boolean; head: (open: boolean) => ReactNode; className: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(first);
  return (
    <div className={className}>
      <button type="button" className="schema-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
          <path d={open ? 'M2 3.5l3 3 3-3' : 'M3.5 2l3 3-3 3'} fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        {head(open)}
      </button>
      {open && children()}
    </div>
  );
}

function Tally({ found: { wrong, notes, worst } }: { found: Found }) {
  return (
    <span className="status schema-tally">
      <StatusShape status={worst ? SHAPES[worst] : 'pass'} />
      <span>{wrong > 0 ? `${count(wrong)} ${wrong === 1 ? 'issue' : 'issues'}` : notes > 0 ? `${count(notes)} ${notes === 1 ? 'note' : 'notes'}` : 'No issues'}</span>
    </span>
  );
}

function Entry({ entry, which }: { entry: SchemaEntry; which: Which }) {
  if (entry.kind === 'unread') {
    return (
      <Fold
        open
        className="schema-item"
        head={() => (
          <>
            <span className="font-semibold">A script that cannot be read</span>
            <span className="schema-format">JSON-LD</span>
            <Tally found={{ wrong: 1, notes: 0, worst: 'error' }} />
          </>
        )}
      >
        {() => (
          <div className="schema-rows">
            <Row name="JSON">
              <Said level="error">Not valid JSON: {entry.error}</Said>
            </Row>
            <AsWritten source={entry.source} open />
          </div>
        )}
      </Fold>
    );
  }
  const { item, source } = entry;
  const found = foundIn(item, which);
  return (
    <Fold
      open={found.wrong > 0}
      className="schema-item"
      head={() => (
        <>
          <span className="font-semibold [overflow-wrap:anywhere]">{typeName(item) || 'No type'}</span>
          <span className="schema-format">{FORMATS[item.format]}</span>
          {item.checked ? <Tally found={found} /> : <span className="schema-tally text-[13px] text-[var(--color-text-muted)]">Not schema.org: not checked</span>}
        </>
      )}
    >
      {() => (
        <div className="schema-rows">
          <ItemRows item={item} which={which} />
          {source && <AsWritten source={source} />}
        </div>
      )}
    </Fold>
  );
}

function AsWritten({ source, open = false }: { source: string; open?: boolean }) {
  return (
    <details className="py-2" open={open}>
      <summary className="cursor-pointer text-[13px] text-[var(--color-text-secondary)]">As written</summary>
      <pre className="mt-1 max-h-80 overflow-auto p-2 border border-[var(--color-border)] font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>
        {source}
      </pre>
    </details>
  );
}

function Row({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="schema-row">
      <div className="schema-name">{name}</div>
      <div className="schema-value">{children}</div>
    </div>
  );
}

function Said({ level, children }: { level: IssueLevel; children: ReactNode }) {
  return (
    <span className="schema-said">
      <StatusShape status={SHAPES[level]} />
      <span>
        <span className="sr-only">{level === 'note' ? 'Note: ' : level === 'warning' ? 'Warning: ' : 'Error: '}</span>
        {children}
      </span>
    </span>
  );
}

const Issue = ({ issue }: { issue: SchemaIssue }) => (
  <Said level={issue.level}>
    {issue.message}
    {issue.times !== undefined && issue.times > 1 && ` (${count(issue.times)} values)`}. <Out href={issue.url}>{SOURCES[issue.source]}</Out>
  </Said>
);

function ItemRows({ item, which }: { item: SchemaItem; which: Which }) {
  const shown = shows(which);
  const issues = item.issues.filter(shown);
  return (
    <>
      <Row name="@type">
        {typeName(item) || <Muted>none</Muted>}
        {issues.map((issue, i) => (
          <Issue key={i} issue={issue} />
        ))}
      </Row>
      {item.id !== null && <Row name="@id">{item.id}</Row>}
      {item.missing.filter(({ issue }) => shown(issue)).map(({ names, issue }) => (
        <Row key={names.join()} name={names.join(' or ')}>
          <Issue issue={issue} />
        </Row>
      ))}
      {item.fields.map((field, i) => (
        <Field key={i} field={field} which={which} />
      ))}
      {which !== 'schema.org' &&
        item.recommended.map(({ feature, url, fields }) => (
          <details key={feature} className="py-1.5 text-[13px] text-[var(--color-text-secondary)]">
            <summary className="cursor-pointer">
              Google also recommends {count(fields.length)} {fields.length === 1 ? 'field' : 'fields'} for the &quot;{feature}&quot; result
            </summary>
            <p className="mt-1 [overflow-wrap:anywhere]">
              {fields.join(', ')}. <Out href={url}>Google</Out>
            </p>
          </details>
        ))}
    </>
  );
}

function Field({ field, which }: { field: SchemaField; which: Which }) {
  const issues = field.issues.filter(shows(which));
  const items = field.values.filter((value) => value.kind === 'item');
  const plain = field.values.filter((value) => value.kind !== 'item');
  const name = field.reversed ? `${field.written} (reversed)` : field.written;
  return (
    <>
      {(plain.length > 0 || issues.length > 0) && (
        <Row name={name}>
          <Shown all={plain}>{(value, i) => <Plain key={i} value={value} />}</Shown>
          {issues.map((issue, i) => (
            <Issue key={i} issue={issue} />
          ))}
        </Row>
      )}
      <Shown all={items}>{(value, i) => <Held key={i} name={items.length > 1 ? `${name} ${i + 1}` : name} item={(value as Extract<SchemaValue, { kind: 'item' }>).item} which={which} />}</Shown>
    </>
  );
}

function Plain({ value }: { value: SchemaValue }) {
  if (value.kind === 'item') return null;
  if (value.kind === 'reference') return <span className="block">{value.id} <Muted>(described elsewhere)</Muted></span>;
  const text = String(value.text);
  return <span className="block">{text.trim() === '' ? <Muted>empty</Muted> : /^https?:\/\//i.test(text) ? <Out href={text}>{text}</Out> : text}</span>;
}

/** The first plain fields of an item, to tell it from the next one while it is closed */
const gist = (item: SchemaItem): string =>
  item.fields
    .flatMap(({ written, values }) => (values[0]?.kind === 'text' ? [`${written}: ${String(values[0].text).slice(0, 80)}`] : []))
    .slice(0, 3)
    .join(', ');

function Held({ name, item, which }: { name: string; item: SchemaItem; which: Which }) {
  const found = foundIn(item, which);
  return (
    <Fold
      open={found.worst !== null}
      className="schema-held"
      head={(open) => (
        <>
          <span className="schema-name">{name}</span>
          <span className="schema-gist">
            {typeName(item) || <Muted>no type</Muted>}
            {!open && gist(item) && <Muted> · {gist(item)}</Muted>}
          </span>
          {found.worst && <Tally found={found} />}
        </>
      )}
    >
      {() => (
        <div className="schema-rows">
          <ItemRows item={item} which={which} />
        </div>
      )}
    </Fold>
  );
}

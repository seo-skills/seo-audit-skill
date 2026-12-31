/**
 * One record per page key: the forms it was linked in, which of them were
 * fetched for content, and where its result stands.
 *
 * A page key (`site.normalize`) can be linked as `/a` and as `/a/`, or with
 * its query parameters in another order. The crawl audits each key once. The
 * first linked form found is fetched for content; when that fetch ends on an
 * error (a 4xx or 5xx, no answer, a redirect loop) and another linked form is
 * known, that form is fetched next and replaces the result when it answers
 * 2xx. Otherwise the first result stands. The records live on the crawler's
 * event loop, so a key is never fetched twice at once or audited twice,
 * whichever order its forms were found and answered in.
 */

/** Where a key stands */
export type KeyState =
  /** Known, not waiting for a fetch (a landing page found another way) */
  | 'known'
  /** Waiting for a worker */
  | 'queued'
  /** A content fetch of one of its forms is in flight */
  | 'fetching'
  /** Its result answered 2xx */
  | 'audited'
  /** Its result is an error page or no page; another form may still be tried */
  | 'failed';

export interface KeyRecord {
  /** Distinct linked forms, in the order the crawl found them */
  forms: string[];
  /** Forms requested for content, in order */
  fetched: string[];
  state: KeyState;
  /** Index of the key's result in the crawl's results, once it has one */
  result?: number;
  /** The standing result answered 2xx */
  ok?: boolean;
  /** The next result replaces the standing one even when it is no 2xx */
  replaceNext?: boolean;
}

export class KeyOutcomes {
  private records = new Map<string, KeyRecord>();

  clear(): void {
    this.records.clear();
  }

  get(key: string): KeyRecord | undefined {
    return this.records.get(key);
  }

  /** The key's record, made when missing */
  private record(key: string): KeyRecord {
    let record = this.records.get(key);
    if (!record) {
      record = { forms: [], fetched: [], state: 'known' };
      this.records.set(key, record);
    }
    return record;
  }

  /**
   * Note one linked form of a key.
   *
   * @returns true when the form is new for the key
   */
  addForm(key: string, form: string): boolean {
    const record = this.record(key);
    if (record.forms.includes(form)) return false;
    record.forms.push(form);
    return true;
  }

  /** The key waits for a worker */
  queue(key: string, form: string): void {
    this.addForm(key, form);
    this.record(key).state = 'queued';
  }

  /** A content fetch of `form` begins */
  startFetch(key: string, form: string): void {
    const record = this.record(key);
    if (!record.forms.includes(form)) record.forms.push(form);
    if (!record.fetched.includes(form)) record.fetched.push(form);
    record.state = 'fetching';
  }

  /** The fetch was put back to wait (a rate limit): it is queued again */
  requeue(key: string): void {
    this.record(key).state = 'queued';
  }

  /** The form its result stands for is asked again: the newer answer is the one to report */
  askAgain(key: string): void {
    const record = this.record(key);
    record.state = 'queued';
    record.replaceNext = true;
  }

  /**
   * A content fetch ended. Places its result: a key's first result is kept
   * at `resultIndex` of the crawl's results; a later one replaces it only
   * when it answered 2xx and the standing one did not, or when the same form
   * was asked again.
   *
   * @param push - adds a new result and returns its index
   * @param replace - puts a result at an index
   * @returns the form to fetch next, when the key should move on to another
   *          linked form; null when its result stands
   */
  finish(
    key: string,
    ok: boolean,
    moveOn: boolean,
    place: { push: () => number; replace: (index: number) => void }
  ): string | null {
    const record = this.record(key);
    if (record.result === undefined) {
      record.result = place.push();
      record.ok = ok;
    } else if ((ok && !record.ok) || record.replaceNext) {
      place.replace(record.result);
      record.ok = ok;
    }
    record.replaceNext = false;
    if (record.ok) {
      record.state = 'audited';
      return null;
    }
    record.state = 'failed';
    return moveOn ? this.nextForm(key) : null;
  }

  /** The first linked form of a key not yet fetched for content */
  nextForm(key: string): string | null {
    const record = this.records.get(key);
    return record?.forms.find((form) => !record.fetched.includes(form)) ?? null;
  }

  /**
   * Linked forms of keys that have a result and were not themselves fetched
   * for content, in the order the keys were first fetched.
   */
  otherForms(): string[] {
    const forms: string[] = [];
    for (const record of this.records.values()) {
      if (record.result === undefined) continue;
      for (const form of record.forms) if (!record.fetched.includes(form)) forms.push(form);
    }
    return forms;
  }
}

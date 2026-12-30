/**
 * What the `[[custom.search]]` and `[[custom.extract]]` checks of a run found.
 */

export interface CustomSearchResult {
  name: string;
  expect: 'present' | 'absent';
  severity: 'warn' | 'fail';
  failCi: boolean;
  /** Pages in scope the search ran on */
  checked: number;
  failing: number;
  /** Pages where the regular expression hit the time limit */
  stopped: number;
  failingPages: string[];
  stoppedPages: string[];
}

export interface CustomExtractResult {
  name: string;
  pages: Array<{ url: string; values: string[] }>;
}

export interface CustomResults {
  searches: CustomSearchResult[];
  extractions: CustomExtractResult[];
}

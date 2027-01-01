// Regression: issue #17 — non-Latin text was not counted as words
//
// `tokenize()` stripped `/[^\w\s]/g`, and `\w` is ASCII-only in JavaScript:
// every Cyrillic letter was deleted and accented Latin words were cut in two.
// A Russian page with ~400 words of body text was reported by
// content-word-count as "Extremely thin content: 18 words", and the same
// tokenizer fed thin-vs-site, the page-level score caps, reading level and
// keyword density, so all of them were wrong for non-English pages.
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { tokenize, countWords } from './utils/text-extractor.js';
import { wordCountRule } from './word-count.js';
import { readingLevelRule } from './reading-level.js';
import { keywordStuffingRule } from './keyword-stuffing.js';

/** ~420 Russian words of ordinary prose, in sentences */
const RUSSIAN =
  Array.from(
    { length: 30 },
    (_, i) =>
      `Документация описывает ключи доступа, запросы к сервису и модели данных для раздела номер ${i + 1}. Примеры показывают, как отправить запрос и прочитать ответ без лишних шагов.`
  ).join(' ');

function page(body: string, lang?: string): string {
  return `<html${lang ? ` lang="${lang}"` : ''}><head><title>t</title></head><body><main><p>${body}</p></main></body></html>`;
}

describe('issue #17: words in any script', () => {
  it('keeps Cyrillic words', () => {
    expect(tokenize('Документация API: ключи, запросы, модели и примеры на Python')).toEqual([
      'документация', 'api', 'ключи', 'запросы', 'модели', 'и', 'примеры', 'на', 'python',
    ]);
  });

  it('keeps accented Latin words whole', () => {
    expect(tokenize('Café crème brûlée für Mädchen, año')).toEqual(['café', 'crème', 'brûlée', 'für', 'mädchen', 'año']);
  });

  it('keeps combining marks inside the word they belong to', () => {
    // Hindi: the vowel signs are combining marks, not letters
    expect(tokenize('हिन्दी भाषा')).toEqual(['हिन्दी', 'भाषा']);
  });

  it('tokenizes plain English exactly as before', () => {
    expect(tokenize("Don't split snake_case; 3.5 well-known words!")).toEqual([
      'don', 't', 'split', 'snake_case', '3', '5', 'well', 'known', 'words',
    ]);
  });

  it('counts a Russian page by its real length, not as extremely thin', async () => {
    const words = countWords(RUSSIAN);
    expect(words).toBeGreaterThan(400);
    const result = await wordCountRule.run(createTestContext(page(RUSSIAN, 'ru')));
    expect(result.message).not.toMatch(/Extremely thin/);
    expect(result.details?.wordCount).toBe(words);
  });

  it('does not score readability of non-English text with the English formula', async () => {
    const declared = await readingLevelRule.run(createTestContext(page(RUSSIAN, 'ru')));
    expect(declared.status).toBe('not-measured');
    expect(declared.reason).toBe('unsupported');

    // No lang attribute: the text itself decides
    const undeclared = await readingLevelRule.run(createTestContext(page(RUSSIAN)));
    expect(undeclared.status).toBe('not-measured');
  });

  it('does not measure keyword density against an English stopword list on a Russian page', async () => {
    const result = await keywordStuffingRule.run(createTestContext(page(RUSSIAN, 'ru')));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('unsupported');
  });

  it('still scores English pages, including en-GB and pages with no lang', async () => {
    const english = Array.from({ length: 40 }, () => 'The team reviews every page before it goes live. Short sentences help readers.').join(' ');
    for (const lang of ['en', 'en-GB', undefined]) {
      const result = await readingLevelRule.run(createTestContext(page(english, lang)));
      expect(result.status, `lang=${lang}`).not.toBe('not-measured');
    }
  });
});

describe('characters that show nothing inside a word', () => {
  it('FIXED end no word', () => {
    for (const code of [0xad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]) {
      const mark = String.fromCharCode(code);
      expect(tokenize(`Donau${mark}dampf${mark}schiff fährt`), code.toString(16)).toEqual(['donaudampfschiff', 'fährt']);
      expect(countWords(`բա${mark}ռա${mark}րան և այլն`), code.toString(16)).toBe(3);
    }
    expect(countWords('one-two three\u00A0four')).toBe(4);
  });
});

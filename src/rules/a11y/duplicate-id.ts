import { isTag, isText, type AnyNode, type Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { withStreamedParts } from '../../pages/streamed.js';

/** What an element reads out: its text, and the names of what is drawn in it. Walked without recursion, for markup nested thousands deep */
function wordsOf(el: Element): string {
  const said: string[] = [];
  const left: AnyNode[] = [el];
  for (let node = left.pop(); node; node = left.pop()) {
    if (isText(node)) said.push(node.data);
    if (!isTag(node)) continue;
    said.push(` ${node.attribs['aria-label'] ?? ''} ${node.attribs['alt'] ?? ''} `);
    for (let i = node.children.length - 1; i >= 0; i--) left.push(node.children[i]!);
  }
  return said.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Rule: Check that element IDs are unique
 *
 * `aria-labelledby`, `aria-describedby` and `<label for>` all resolve an ID to
 * the first match. A duplicate silently points every reference at one element
 * and leaves the others unnamed. What a `<template>` holds is no part of the
 * page, and a streamed part takes the place of the markup shown before it.
 *
 * A description is only text to read out. Where every element with the ID says
 * the same, `aria-describedby` reads the right words whichever one it finds, as
 * with a glossary note written beside each use of its term: that warns.
 */
export const duplicateIdRule = defineRule({
  id: 'a11y-duplicate-id',
  name: 'Unique Element IDs',
  description: 'Checks that no ID is used more than once, which breaks ARIA and label references',
  category: 'a11y',
  weight: 4,
  run: (context: AuditContext) => {
    const { url } = context;
    const $ = withStreamedParts(context.$);

    const counts = new Map<string, number>();
    // IDs inside <svg> are tracked separately. Inlining the same icon twice
    // duplicates its <clipPath>/<linearGradient> ids, which are referenced by
    // url(#id) rather than by ARIA — nothing is broken for a screen reader, and
    // failing on them would fire on most sites that inline SVG.
    const svgInternal = new Set<string>();
    $('[id]').each((_, el) => {
      const $el = $(el);
      const id = $el.attr('id')?.trim();
      if (!id || inTemplate(el)) return;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if ($el.closest('svg').length > 0) svgInternal.add(id);
    });

    // Collect every ID something actually points at, so a duplicate that breaks
    // a real reference can be reported ahead of a merely untidy one.
    const referenced = new Set<string>();
    /** Those a name, a label or a control needs, for which the element itself matters */
    const needsElement = new Set<string>();
    $('[aria-labelledby], [aria-describedby], [aria-controls], label[for]').each((_, el) => {
      if (inTemplate(el)) return;
      const $el = $(el);
      for (const attribute of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
        for (const id of ($el.attr(attribute) ?? '').trim().split(/\s+/)) {
          if (!id) continue;
          referenced.add(id);
          if (attribute !== 'aria-describedby') needsElement.add(id);
        }
      }
    });

    const duplicates = Array.from(counts)
      .filter(([, count]) => count > 1)
      .map(([id, count]) => ({
        id,
        count,
        referenced: referenced.has(id),
        svgInternal: svgInternal.has(id),
      }));

    const breaking = duplicates.filter((d) => d.referenced);
    const idsWithWords = new Map<string, Set<string>>();
    if (breaking.length > 0) {
      const wanted = new Set(breaking.map(({ id }) => id));
      $('[id]').each((_, el) => {
        const id = $(el).attr('id')?.trim();
        if (!id || !wanted.has(id) || inTemplate(el)) return;
        const said = idsWithWords.get(id) ?? new Set<string>();
        // Two that differ settle it
        if (said.size < 2) idsWithWords.set(id, said.add(wordsOf(el)));
      });
    }
    /** Descriptions that read the same whichever element answers */
    const sameWords = breaking.filter(({ id }) => {
      const said = [...(idsWithWords.get(id) ?? [])];
      return !needsElement.has(id) && said.length === 1 && said[0] !== '';
    });
    const documentLevel = duplicates.filter((d) => !d.svgInternal && !d.referenced);
    const details = {
      url,
      duplicates,
      breakingCount: breaking.length,
      ...(sameWords.length > 0 && { sameDescriptionCount: sameWords.length }),
      svgInternalCount: duplicates.length - documentLevel.length - breaking.length,
    };

    if (breaking.length > 0 && sameWords.length === breaking.length) {
      return warn(
        'a11y-duplicate-id',
        `${counted(breaking.length, 'duplicated ID')} ${agree(breaking.length, 'is', 'are')} read as a description, with the same text in every copy, so what is read is right: ${breaking.map((d) => d.id).join(', ')}`,
        details
      );
    }

    if (breaking.length > 0) {
      return fail(
        'a11y-duplicate-id',
        `${counted(breaking.length, 'duplicated ID')} ${agree(breaking.length, 'is', 'are')} targeted by ARIA or label references: ${breaking
          .map((d) => d.id)
          .join(', ')}`,
        details
      );
    }

    if (documentLevel.length > 0) {
      return warn(
        'a11y-duplicate-id',
        `${counted(documentLevel.length, 'duplicated ID')} found: ${documentLevel.map((d) => d.id).join(', ')}`,
        details
      );
    }

    return pass(
      'a11y-duplicate-id',
      details.svgInternalCount > 0
        ? `No ARIA-breaking duplicate IDs (${details.svgInternalCount} duplicated inside <svg>, which is harmless)`
        : 'All element IDs are unique',
      details
    );
  },
});

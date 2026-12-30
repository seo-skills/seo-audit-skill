import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { linkedByDesign } from './linked-by-design.js';

const at = (path: string) => linkedByDesign(createTestContext('<html><body></body></html>', { url: `https://example.com${path}` }));

describe('linkedByDesign', () => {
  it('knows the pages of a list by the parameters Webflow gives them', () => {
    expect(at('/projects?935c2264_page=8&c1cd1395_page=2')).toContain('pager');
  });

  it('knows no other parameter beside them', () => {
    expect(at('/projects?935c2264_page=8&color=red')).toBeUndefined();
    expect(at('/projects?color=red')).toBeUndefined();
  });
});

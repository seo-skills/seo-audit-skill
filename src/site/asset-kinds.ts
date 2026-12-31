import type { FileKind } from '../types.js';

/** The resource types of a browser that are files of a page, to their kind */
export const ASSET_KINDS: Readonly<Record<string, FileKind>> = { image: 'image', script: 'script', stylesheet: 'style' };

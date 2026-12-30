import { lowerCaseAddress, pathText } from '../../url-text.js';

/** The folders of a URL, without a leading language code */
export function foldersOf(url: string): string[] {
  try {
    const folders = lowerCaseAddress(pathText(new URL(url))).split('/').filter(Boolean);
    return /^[a-z]{2}(?:[-_][a-z]{2,4})?$/.test(folders[0] ?? '') ? folders.slice(1) : folders;
  } catch {
    return [];
  }
}

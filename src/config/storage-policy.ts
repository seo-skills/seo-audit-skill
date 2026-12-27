import { getDefaultConfig } from './defaults.js';
import { loadConfig } from './loader.js';
import { validateConfig } from './validator.js';
import { htmlPolicy, type HtmlPolicy } from '../storage/html-store.js';

/**
 * `[storage]` as a process with no config of its own sees it: the global
 * settings, then the config of the directory it runs in. The dashboard and
 * the desktop app ask at the start of every run, so a change applies without
 * a restart. A config that cannot be read, or whose `[storage]` has a mistake
 * in it, does not stop an audit there: the run keeps HTML only when nothing in
 * it says not to.
 *
 * @param file - The config file those runs were given, instead of the directory's
 */
export function configuredHtmlPolicy(file?: string): HtmlPolicy {
  const defaults = getDefaultConfig().storage;
  let storage;
  try {
    ({ storage } = loadConfig(process.cwd(), {}, file).config);
  } catch {
    return htmlPolicy(defaults);
  }
  const valid = !validateConfig({ storage }).errors.some((error) => error.path.startsWith('storage'));
  return htmlPolicy(valid ? storage : { ...defaults, save_html: storage?.save_html === true });
}

import { RobotsMatcher } from '../../crawler/robots.js';

/** Any page of the site: an address no rule names, so only a rule for all of them decides */
const ANY_PAGE = 'https://site.invalid/-any-page-';

/**
 * The bots a robots.txt keeps off the whole site, as the crawl's own reader
 * decides it: a bot with a group of its own does not read the one for
 * everybody, and an Allow as long as the Disallow wins.
 */
export function blockedBots<Bot extends string>(content: string, bots: readonly Bot[]): Bot[] {
  return bots.filter((bot) => !new RobotsMatcher(content, bot).isAllowed(ANY_PAGE));
}

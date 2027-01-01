/**
 * An address as advice may name it. Only a web address can be advised: another
 * scheme (`javascript:`, `data:`, a made-up one) is never the answer, and its
 * text is free, spaces included, so it could pass for our own words in a
 * report that an agent acts on. The finding's details still hold it.
 */
export function advisedAddress(address: string | null | undefined, instead = 'a web address (it names none now)'): string {
  if (!address || !/^https?:\/\//i.test(address.trim()) || !URL.canParse(address)) return instead;
  return address.trim().replace(/\s/g, '%20');
}

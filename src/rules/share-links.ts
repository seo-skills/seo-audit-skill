/**
 * A button that posts the page to a network, hands it to a chat assistant as a
 * question, or adds the site to the reader's preferred sources leads to no source
 */
export const SHARES = new RegExp(
  [
    /\/sharer|\/intent\/|\/share(?:article|-?offsite)?(?:[/?]|$)|\/submit\?|\/pin\/create|whatsapp\.com\/send|\/share\/url/.source,
    // A number is the company's own line, under a floating button
    /\/\/wa\.me\/(?:\?(?:.*&)?text=|\+?\d+(?:[/?]|$))|\/\/share\.flipboard\.com\//.source,
    /\/\/(?:www\.)?google\.com\/preferences\/source/.source,
    // The question asked of an assistant; `udm=50` is the search engine's own
    /\/\/(?:chat\.openai\.com|(?:www\.)?(?:chatgpt\.com|perplexity\.ai|claude\.ai|grok\.com))\/[^?]*\?(?:.*&)?q=/.source,
    /\/\/(?:x|twitter)\.com\/i\/grok\?/.source,
    /\/\/(?:www\.)?google\.com\/search\?(?:.*&)?udm=50(?:&|$)/.source,
  ].join('|'),
  'i'
);

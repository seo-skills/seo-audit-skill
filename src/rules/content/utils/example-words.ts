/**
 * "e.g.", "for example": what follows in the same text is shown, not left over.
 * Not `\b`, which takes the "ö" of "örneğin" for no letter.
 */
export const GIVES_EXAMPLE =
  /(?<!\p{L})(?:e\.\s?g\.|for (?:example|instance)(?!\p{L})|examples?:|örneğin(?!\p{L})|örn\.|z\.\s?B\.|zum Beispiel(?!\p{L})|par exemple(?!\p{L})|por ejemplo(?!\p{L})|ad esempio(?!\p{L}))/iu;

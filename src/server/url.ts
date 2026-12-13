import { escapeRegExp } from './highlight';

export interface UrlNormalizerOptions {
  /**
   * Locale segments that may prefix indexed URLs (e.g. `['cz', 'en']`).
   * A URL starting with one of them gets the base path inserted *after*
   * the locale.
   */
  locales?: string[];
  /**
   * Base path of the searched section, without trailing slash
   * (e.g. `/docs`). URLs not starting with it get it prepended.
   */
  basePath?: string;
}

export function createUrlNormalizer({
  locales = [],
  basePath,
}: UrlNormalizerOptions): (url: string) => string {
  const cleanBase = basePath && basePath !== '/' ? basePath.replace(/\/+$/, '') : undefined;
  const localePattern =
    locales.length > 0
      ? new RegExp(`^/(${locales.map(escapeRegExp).join('|')})(\\/.*|)$`)
      : undefined;

  return (url: string): string => {
    const localeMatch = localePattern?.exec(url);
    if (localeMatch) {
      return `/${localeMatch[1]}${cleanBase ?? ''}${localeMatch[2]}`;
    }

    if (
      cleanBase &&
      url !== cleanBase &&
      !url.startsWith(`${cleanBase}/`) &&
      !url.startsWith(`${cleanBase}#`) &&
      !url.startsWith(`${cleanBase}?`)
    ) {
      return `${cleanBase}${url}`;
    }
    return url;
  };
}

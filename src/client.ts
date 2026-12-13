import { useCallback, useEffect, useRef, useState } from 'react';
import { SEARCH_PAGE_SIZE, type PagedResults, type SortedResult } from './contracts';

export interface MeilisearchClientOptions {
  /**
   * Concrete value of 'filterAttribute' to filter results by.
   */
  filterAttributeValue?: string;
  /**
   * Value of the 'language' attribute to restrict results to one locale.
   */
  language?: string;
  /**
   * Route of the search API endpoint, created with `createMeilisearchAPI`.
   *
   * @defaultValue `/api/meilisearch-search`
   */
  route?: string;
  /**
   * Route of the filters API endpoint.
   *
   * @defaultValue `/api/meilisearch-filters`
   */
  filtersRoute?: string;
}

export interface MeilisearchFilterOptions {
  /**
   * Route of the filters API endpoint.
   *
   * @defaultValue `/api/meilisearch-filters`
   */
  filtersRoute?: string;
}

function buildSearchUrl(query: string, page: number, options: MeilisearchClientOptions): URL {
  const { filterAttributeValue, language, route = '/api/meilisearch-search' } = options;

  const url = new URL(route, window.location.origin);
  url.searchParams.set('query', query);
  url.searchParams.set('page', String(page));
  if (filterAttributeValue) url.searchParams.set('filterAttributeValue', filterAttributeValue);
  if (language) url.searchParams.set('language', language);

  return url;
}

async function fetchJson<T>(url: URL): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as T;
}

export async function meilisearchSearchPage(
  options: MeilisearchClientOptions,
  query: string,
  page = 1,
): Promise<PagedResults> {
  return fetchJson<PagedResults>(buildSearchUrl(query, page, options));
}

export async function meilisearchFilters({
  filtersRoute = '/api/meilisearch-filters',
}: MeilisearchFilterOptions = {}): Promise<string[]> {
  return fetchJson<string[]>(new URL(filtersRoute, window.location.origin));
}

function duplicateKey(result: SortedResult): string | undefined {
  if (result.titleOnlyPageKey) return `title:${result.titleOnlyPageKey}`;
  if (result.headingOnlySectionKey) return `heading:${result.headingOnlySectionKey}`;
}

function mergeSearchResults(current: SortedResult[], incoming: SortedResult[]): SortedResult[] {
  const seen = new Set(current.map(duplicateKey).filter(Boolean));
  const merged = [...current];
  for (const result of incoming) {
    const key = duplicateKey(result);
    if (key && seen.has(key)) continue;
    if (result.type === 'page' && merged.at(-1)?.url === result.url) continue;
    if (key) seen.add(key);
    merged.push(result);
  }
  return merged;
}

function useDebounce<T>(value: T, delayMs = 100): T {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    if (delayMs === 0) return;
    const handler = window.setTimeout(() => setDebouncedValue(value), delayMs);

    return () => clearTimeout(handler);
  }, [delayMs, value]);

  return delayMs === 0 ? value : debouncedValue;
}

/**
 * Return value of `useMeilisearchSearch` hook.
 * Equivalent to the result of `useDocsSearch` from `fumadocs-core`
 */
export interface MeilisearchDocsSearch {
  search: string;
  setSearch: (v: string) => void;
  query: {
    isLoading: boolean;
    data?: SortedResult[] | 'empty';
    error?: Error;
  };
  loadMore: () => void;
  isLoadingMore: boolean;
  hasMore: boolean;
}

/**
 * Equivalent to the `useDocsSearch` hook from `fumadocs-core`
 */
export function useMeilisearchSearch(
  options: MeilisearchClientOptions,
  params: {
    /**
     * The debounced delay for performing a search (in ms).
     *
     * @defaultValue 100
     */
    delayMs?: number;
  } = {},
): MeilisearchDocsSearch {
  const { delayMs = 100 } = params;

  const [search, setSearch] = useState('');
  const [results, setResults] = useState<SortedResult[] | 'empty'>('empty');
  const [error, setError] = useState<Error | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pageInfo, setPageInfo] = useState({ page: 1, totalPages: 1 });

  const debouncedValue = useDebounce(search, delayMs);

  const optionsKey = JSON.stringify(options);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const sessionKey = JSON.stringify([debouncedValue, optionsKey]);
  const sessionRef = useRef<{ key: string; ready: boolean; loadingMore: boolean } | null>(null);

  useEffect(() => {
    const session = { key: sessionKey, ready: false, loadingMore: false };
    sessionRef.current = session;
    setIsLoadingMore(false);
    setError(undefined);

    if (!debouncedValue.trim()) {
      setResults('empty');
      setIsLoading(false);
      setPageInfo({ page: 1, totalPages: 1 });
      return;
    }

    setIsLoading(true);

    (async () => {
      try {
        const firstPage = await meilisearchSearchPage(optionsRef.current, debouncedValue, 1);
        const res: SortedResult[] | 'empty' =
          firstPage.results.length > 0 ? firstPage.results : 'empty';
        const page = { page: firstPage.page, totalPages: firstPage.totalPages };

        if (sessionRef.current !== session) return;
        session.ready = true;
        setResults(res);
        setPageInfo(page);
        setError(undefined);
      } catch (err) {
        if (sessionRef.current === session) setError(err as Error);
      } finally {
        if (sessionRef.current === session) setIsLoading(false);
      }
    })();

    return () => {
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [debouncedValue, sessionKey]);

  const loadMore = useCallback(() => {
    const session = sessionRef.current;
    if (
      !session?.ready ||
      session.key !== sessionKey ||
      session.loadingMore ||
      search !== debouncedValue ||
      pageInfo.page >= pageInfo.totalPages
    ) {
      return;
    }

    const requestedOptions = optionsRef.current;
    session.loadingMore = true;
    setIsLoadingMore(true);

    void (async () => {
      let merged = results === 'empty' ? [] : results;
      const initialCount = merged.length;
      let page = pageInfo.page;
      try {
        while (true) {
          const next = await meilisearchSearchPage(requestedOptions, debouncedValue, page + 1);
          if (sessionRef.current !== session) return;
          if (next.page <= page) throw new Error('Search pagination did not advance.');
          merged = mergeSearchResults(merged, next.results);
          page = next.page;
          setResults(merged);
          setPageInfo({ page, totalPages: next.totalPages });
          setError(undefined);
          if (merged.length - initialCount >= SEARCH_PAGE_SIZE || page >= next.totalPages) break;
        }
      } catch (err) {
        if (sessionRef.current === session) setError(err as Error);
      } finally {
        if (sessionRef.current === session) {
          session.loadingMore = false;
          setIsLoadingMore(false);
        }
      }
    })();
  }, [debouncedValue, search, sessionKey, pageInfo, results]);

  return {
    search,
    setSearch,
    query: {
      isLoading,
      data: results,
      error,
    },
    loadMore,
    isLoadingMore,
    hasMore:
      search === debouncedValue &&
      sessionRef.current?.key === sessionKey &&
      sessionRef.current.ready &&
      pageInfo.page < pageInfo.totalPages,
  };
}

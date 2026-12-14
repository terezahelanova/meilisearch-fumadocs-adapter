import { escapeRegExp } from './highlight';
import type { PagedResults, SearchAPI, SearchServer } from '../contracts';
import type { FacetHit, MeilisearchOptions, SearchHit } from './types';
import { mapHitsToSortedResults } from './mapping';

export type { MeilisearchOptions } from './types';
export type { PagedResults } from '../contracts';

const HITS_PER_PAGE = 20;

const EMPTY_PAGE: PagedResults = { results: [], totalHits: 0, totalPages: 0, page: 1 };

export function createMeilisearchAPI(options: MeilisearchOptions): SearchAPI {
  const { indexUid, client, filterAttribute, filterAttributeValue, language, transformUrl } =
    options;

  async function searchPage(
    query: string,
    page: number,
    selectedFilterValue = filterAttributeValue,
  ): Promise<PagedResults> {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return EMPTY_PAGE;
    }

    const index = client.index(indexUid);
    const hits: SearchHit[] = [];
    let currentPage = page;
    let totalPages: number;

    while (true) {
      const response = await index.search(trimmedQuery, {
        filter: createFilter(filterAttribute, selectedFilterValue, language),
        attributesToHighlight: ['pageTitle', 'heading', 'content'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
        page: currentPage,
        hitsPerPage: HITS_PER_PAGE,
      });

      hits.push(...(response.hits as SearchHit[]));

      const totalHits = response.totalHits ?? 0;
      totalPages = response.totalPages ?? 1;

      const results = await mapHitsToSortedResults(hits, trimmedQuery, transformUrl);
      if (results.length >= HITS_PER_PAGE || currentPage >= totalPages) {
        return { results, totalHits, totalPages, page: currentPage };
      }

      currentPage += 1;
    }
  }

  const server: SearchServer = {
    async search(query, searchOptions) {
      return (await searchPage(query, searchOptions?.page ?? 1)).results;
    },

    async export() {
      throw new Error('Export is not implemented.');
    },
  };

  return {
    ...server,
    async staticGET(): Promise<Response> {
      throw new Error('Export is not implemented.');
    },
    async GET(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const query = url.searchParams.get('query');
      if (!query) {
        return Response.json(EMPTY_PAGE);
      }

      const page = Number(url.searchParams.get('page'));
      const pageNumber = Number.isInteger(page) && page > 0 ? page : 1;

      const selectedFilterValue = url.searchParams.get('filterAttributeValue');
      if (selectedFilterValue !== null) {
        // Clients may choose a facet *value*, but never the facet attribute.
        if (!filterAttribute) {
          return Response.json({ error: 'Filtering is not enabled.' }, { status: 400 });
        }
        // Reject arbitrary values rather than inserting unchecked client input
        // into Meilisearch filter expressions.
        const allowedValues = await fetchFilters(options);
        if (!allowedValues.includes(selectedFilterValue)) {
          return Response.json({ error: 'Invalid filter value.' }, { status: 400 });
        }
      }

      return Response.json(
        await searchPage(query, pageNumber, selectedFilterValue ?? filterAttributeValue),
      );
    },
  };
}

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

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function createFilter(
  filterAttribute?: string,
  filterAttributeValue?: string,
  language?: string,
): string | undefined {
  const conditions: string[] = [];

  if (filterAttribute && filterAttributeValue) {
    conditions.push(`${filterAttribute} = "${escapeFilterValue(filterAttributeValue)}"`);
  }
  if (language) {
    conditions.push(`language = "${escapeFilterValue(language)}"`);
  }

  return conditions.length > 0 ? conditions.join(' AND ') : undefined;
}

export async function fetchFilters(options: MeilisearchOptions): Promise<string[]> {
  const { indexUid, client, filterAttribute } = options;

  if (!filterAttribute) {
    return [];
  }

  try {
    const index = client.index(indexUid);

    const facetResponse = await index.searchForFacetValues({
      facetName: filterAttribute,
      facetQuery: '',
    });

    return (facetResponse.facetHits as FacetHit[]).map((hit) => hit.value);
  } catch (error) {
    console.error(
      `Failed to fetch facet values for '${filterAttribute}' from index '${indexUid}':`,
      error,
    );

    return [];
  }
}

import { SEARCH_PAGE_SIZE, type PagedResults, type SearchAPI } from '../contracts';
import type { MeilisearchOptions, SearchHit } from './types';
import { mapHitsToSortedResults } from './mapping';

export type { MeilisearchOptions } from './types';
export type { PagedResults } from '../contracts';
export { createUrlNormalizer, type UrlNormalizerOptions } from './url';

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
    const filter = createFilter(filterAttribute, selectedFilterValue, language);
    const hits: SearchHit[] = [];
    let currentPage = page;

    while (true) {
      const response = await index.search(trimmedQuery, {
        filter,
        attributesToHighlight: ['pageTitle', 'heading', 'content'],
        highlightPreTag: '<mark>',
        highlightPostTag: '</mark>',
        page: currentPage,
        hitsPerPage: SEARCH_PAGE_SIZE,
      });

      hits.push(...(response.hits as SearchHit[]));

      const totalHits = response.totalHits ?? 0;
      const totalPages = response.totalPages ?? 1;

      const results = await mapHitsToSortedResults(hits, trimmedQuery, transformUrl);
      if (results.length >= SEARCH_PAGE_SIZE || currentPage >= totalPages) {
        return {
          results: results.map((result) => ({ ...result, id: `${page}_${result.id}` })),
          totalHits,
          totalPages,
          page: currentPage,
        };
      }

      currentPage += 1;
    }
  }

  return {
    async search(query, searchOptions) {
      return (await searchPage(query, searchOptions?.page ?? 1)).results;
    },

    async export() {
      throw new Error('Export is not implemented.');
    },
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
        if (!filterAttribute) {
          return Response.json({ error: 'Filtering is not enabled.' }, { status: 400 });
        }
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

    return facetResponse.facetHits.map((hit) => hit.value);
  } catch (error) {
    console.error(
      `Failed to fetch facet values for '${filterAttribute}' from index '${indexUid}':`,
      error,
    );

    return [];
  }
}

// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meilisearchFilters, meilisearchSearchPage, useMeilisearchSearch } from '../src/client';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pageResponse = (page: number) => ({
  results: [{ id: String(page), type: 'text', content: 'project', url: '/doc' }],
  page,
  totalPages: 2,
  totalHits: 2,
});

describe('client API', () => {
  it('encodes query, scope, language and page in the configured route', async () => {
    const fetch = vi.fn(async (_url: URL) => Response.json(pageResponse(2)));
    vi.stubGlobal('fetch', fetch);
    expect(
      await meilisearchSearchPage(
        { route: '/custom', filterAttributeValue: 'a b', language: 'cz' },
        'a & b',
        2,
      ),
    ).toEqual(pageResponse(2));
    const url = fetch.mock.calls[0][0];
    expect(url.pathname).toBe('/custom');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      query: 'a & b',
      page: '2',
      filterAttributeValue: 'a b',
      language: 'cz',
    });
  });
  it('retrieves filter values', async () => {
    const fetch = vi.fn(async (_url: URL) => Response.json(['compute']));
    vi.stubGlobal('fetch', fetch);
    expect(await meilisearchFilters({ filtersRoute: '/custom-filters' })).toEqual(['compute']);
    expect(fetch.mock.calls[0][0].pathname).toBe('/custom-filters');
  });
  it('propagates HTTP errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('failure', { status: 400 })),
    );
    await expect(meilisearchSearchPage({}, 'project')).rejects.toThrow('failure');
    await expect(meilisearchFilters()).rejects.toThrow('failure');
  });
});

describe('React search hook', () => {
  it('loads the initial page, appends the next page, and clears results', async () => {
    const fetch = vi.fn(async (url: URL) =>
      Response.json(pageResponse(Number(url.searchParams.get('page')))),
    );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
    act(() => result.current.setSearch('project'));
    await waitFor(() => expect(result.current.query.data).toEqual(pageResponse(1).results));
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.hasMore).toBe(false));
    expect(result.current.query.data).toEqual([
      ...pageResponse(1).results,
      ...pageResponse(2).results,
    ]);
    act(() => result.current.setSearch(''));
    await waitFor(() => expect(result.current.query.data).toBe('empty'));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('debounces consecutive queries', async () => {
    const fetch = vi.fn(async (_url: URL) => Response.json(pageResponse(1)));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 40 }));
    act(() => result.current.setSearch('p'));
    act(() => result.current.setSearch('pro'));
    act(() => result.current.setSearch('project'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fetch.mock.calls[0][0].searchParams.get('query')).toBe('project');
  });
});

const titleResult = (id: string, url = '/doc#intro') => ({
  id,
  url,
  type: 'page' as const,
  content: 'Intro',
  titleOnlyPageKey: url.split('#')[0],
});
const textResult = (id: string, url = '/doc#body') => ({
  id,
  url,
  type: 'text' as const,
  content: '<mark>project</mark>',
});
const headingResult = (id: string, url = '/doc#body') => ({
  id,
  url,
  type: 'page' as const,
  content: 'Body',
});

it('removes only title-only duplicates across pages, preserving heading and body matches', async () => {
  const batches = [
    [titleResult('1')],
    [
      titleResult('2', '/doc#another'),
      headingResult('3'),
      textResult('4'),
      titleResult('5', '/other#intro'),
    ],
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) => {
      const page = Number(url.searchParams.get('page'));
      return Response.json({ page, totalPages: 2, totalHits: 5, results: batches[page - 1] });
    }),
  );
  const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
  act(() => result.current.setSearch('project'));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.hasMore).toBe(false));
  expect(result.current.query.data).toEqual([batches[0][0], ...batches[1].slice(1)]);
});

it('automatically advances past an entirely duplicate batch', async () => {
  const batches = [[titleResult('1')], [titleResult('2')], [titleResult('3', '/other')]];
  const fetch = vi.fn(async (url: URL) => {
    const page = Number(url.searchParams.get('page'));
    return Response.json({ page, totalPages: 3, totalHits: 3, results: batches[page - 1] });
  });
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
  act(() => result.current.setSearch('project'));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.hasMore).toBe(false));
  expect(result.current.query.data).toEqual([...batches[0], ...batches[2]]);
  expect(result.current.hasMore).toBe(false);
  expect(fetch.mock.calls.map(([url]) => url.searchParams.get('page'))).toEqual(['1', '2', '3']);
});

it.each(['query', 'scope'] as const)(
  'starts a new deduplication session when the %s changes and ignores stale pages',
  async (change) => {
    let resolveOld!: (res: Response) => void;
    const old = new Promise<Response>((resolve) => {
      resolveOld = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => {
        const page = Number(url.searchParams.get('page'));
        const isNew =
          url.searchParams.get('query') === 'new' ||
          url.searchParams.get('filterAttributeValue') === 'new';
        if (!isNew && page === 2) return old;
        return Response.json({
          page,
          totalPages: 2,
          totalHits: 2,
          results: [titleResult(isNew ? 'new-first' : 'old-first')],
        });
      }),
    );
    const { result, rerender } = renderHook(
      ({ scope }: { scope: string }) =>
        useMeilisearchSearch({ filterAttributeValue: scope }, { delayMs: 0 }),
      { initialProps: { scope: 'old' } },
    );
    act(() => result.current.setSearch('old'));
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    act(() => result.current.loadMore());
    expect(result.current.isLoadingMore).toBe(true);
    if (change === 'query') act(() => result.current.setSearch('new'));
    else rerender({ scope: 'new' });
    await waitFor(() => expect(result.current.query.data).toEqual([titleResult('new-first')]));
    expect(result.current.isLoadingMore).toBe(false);
    await act(async () =>
      resolveOld(
        Response.json({
          page: 2,
          totalPages: 2,
          totalHits: 2,
          results: [titleResult('stale', '/stale')],
        }),
      ),
    );
    expect(result.current.query.data).toEqual([titleResult('new-first')]);
    expect(result.current.hasMore).toBe(true);
  },
);

it('deduplicates heading-only matches across pages and preserves context for actual content', async () => {
  const headingOnly = { ...headingResult('1'), headingOnlySectionKey: '/doc#body Body' };
  const duplicate = { ...headingOnly, id: '2' };
  const batches = [[headingOnly], [duplicate, headingResult('3'), textResult('4')]];
  const fetch = vi.fn(async (url: URL) => {
    const page = Number(url.searchParams.get('page'));
    return Response.json({ page, totalPages: 2, totalHits: 4, results: batches[page - 1] });
  });
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
  act(() => result.current.setSearch('project'));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.hasMore).toBe(false));
  expect(result.current.query.data).toEqual([headingOnly, batches[1][2]]);
});

it('stops automatic refill once at least 20 additional entries are available', async () => {
  const batches = [
    [titleResult('1')],
    [titleResult('2'), ...Array.from({ length: 10 }, (_, i) => textResult(`a${i}`))],
    Array.from({ length: 10 }, (_, i) => textResult(`b${i}`)),
    [textResult('later')],
  ];
  const fetch = vi.fn(async (url: URL) => {
    const page = Number(url.searchParams.get('page'));
    return Response.json({ page, totalPages: 4, totalHits: 24, results: batches[page - 1] });
  });
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
  act(() => result.current.setSearch('project'));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
  expect(result.current.query.data).toHaveLength(21);
  expect(result.current.hasMore).toBe(true);
  expect(fetch.mock.calls.map(([url]) => url.searchParams.get('page'))).toEqual(['1', '2', '3']);
});

it('groups consecutive content matches in the same section across HTTP pages', async () => {
  const batches = [
    [headingResult('context1'), textResult('body1')],
    [
      headingResult('context2'),
      textResult('body2'),
      headingResult('context3', '/other'),
      textResult('body3', '/other'),
    ],
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) => {
      const page = Number(url.searchParams.get('page'));
      return Response.json({ page, totalPages: 2, totalHits: 3, results: batches[page - 1] });
    }),
  );
  const { result } = renderHook(() => useMeilisearchSearch({}, { delayMs: 0 }));
  act(() => result.current.setSearch('project'));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.hasMore).toBe(false));
  expect(result.current.query.data).toEqual([...batches[0], ...batches[1].slice(1)]);
});

import type { SortedResult } from '../contracts';
import type { SearchHit } from './types';
import { highlightCodeBlock, parseCodeBlock } from './code';
import { renderContent, renderHeading } from './markdown';
import { highlightPlainText } from './highlight';

export async function mapHitsToSortedResults(
  hits: SearchHit[],
  query: string,
  transformUrl: (url: string) => string = (url) => url,
): Promise<SortedResult[]> {
  const results: SortedResult[] = [];
  const seenSections = new Set<string>();
  const seenTitleOnlyPages = new Set<string>();
  let previousSectionKey: string | undefined;
  let sectionResult: SortedResult | undefined;

  for (const hit of hits) {
    const url = transformUrl(hit.url);
    const heading = hit.heading ?? '';
    const sectionKey = `${url} ${heading}`;

    const contentMatched = (hit._formatted?.content ?? '').includes('<mark>');
    const headingMatched = (hit._formatted?.heading ?? '').includes('<mark>');
    const titleMatched = (hit._formatted?.pageTitle ?? '').includes('<mark>');
    const titleOnlyMatch = titleMatched && !contentMatched && !headingMatched;
    const headingOnlyMatch = headingMatched && !contentMatched;
    const pageKey = url.split('#', 1)[0];

    if (titleOnlyMatch && seenTitleOnlyPages.has(pageKey)) {
      continue;
    }

    if (!contentMatched && seenSections.has(sectionKey)) {
      continue;
    }

    if (sectionKey !== previousSectionKey) {
      sectionResult = {
        id: `${url}_${results.length}`,
        type: 'page',
        content: await renderHeading(heading, query),
        breadcrumbs: [hit.pageTitle],
        ...(titleMatched ? { highlightedPageTitle: highlightPlainText(hit.pageTitle, query) } : {}),
        url,
        ...(titleOnlyMatch ? { titleOnlyPageKey: pageKey } : {}),
        ...(headingOnlyMatch ? { headingOnlySectionKey: sectionKey } : {}),
      };
      results.push(sectionResult);
    } else if (sectionResult && (contentMatched || headingMatched)) {
      delete sectionResult.titleOnlyPageKey;
      if (contentMatched) delete sectionResult.headingOnlySectionKey;
    }

    seenSections.add(sectionKey);
    if (titleOnlyMatch) seenTitleOnlyPages.add(pageKey);
    previousSectionKey = sectionKey;

    if (!contentMatched) {
      continue;
    }

    const codeBlock = parseCodeBlock(hit.rawContent);
    const content = codeBlock
      ? await highlightCodeBlock(codeBlock, query)
      : await renderContent(hit.rawContent, query);

    results.push({
      id: `${url}_${results.length}`,
      type: 'text',
      content,
      url,
    });
  }

  return results;
}

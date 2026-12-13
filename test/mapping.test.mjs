import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { mapHitsToSortedResults } from '../src/server/mapping';
import { hit, markdownCases } from './fixtures';

function html(content) {
  return new JSDOM(content).window.document;
}

async function render(rawContent, query, content = rawContent) {
  const results = await mapHitsToSortedResults(
    [hit({ rawContent, content, _formatted: { content: `<mark>${query}</mark>` } })],
    query,
  );
  expect(results.map((result) => result.type)).toEqual(['page', 'text']);
  expect(results[1].url).toBe('/guide#setup');
  return html(results[1].content);
}

describe('mapping Markdown/MDX search hits into HTML', () => {
  it.each(markdownCases)(
    'renders and highlights $name',
    async ({ rawContent, content, query, selector, expected }) => {
      const document = await render(rawContent, query, content);
      expect([...document.querySelectorAll(selector)].map((mark) => mark.textContent)).toEqual(
        expected,
      );
    },
  );

  it('preserves the section anchor, breadcrumb and heading formatting for deep sections', async () => {
    const result = await mapHitsToSortedResults(
      [
        hit({
          url: '/guide#level-six',
          heading: 'Level six `accelerator`',
          rawContent: '- Outer\n  - accelerator',
          _formatted: {
            content: '<mark>accelerator</mark>',
            heading: 'Level six <mark>accelerator</mark>',
          },
        }),
      ],
      'accelerator',
    );
    expect(result[0]).toMatchObject({
      type: 'page',
      url: '/guide#level-six',
      breadcrumbs: ['Guide'],
    });
    expect(result[0].content).toBe('Level six <code><mark>accelerator</mark></code>');
    expect(html(result[1].content).querySelector('ul ul li mark')?.textContent).toBe('accelerator');
  });

  it('extracts literal title, description and label attributes from JSX components', async () => {
    const document = await render(
      '<Card title="token one" description="token two" label="token three" />',
      'token',
    );
    expect([...document.querySelectorAll('strong mark')].map((mark) => mark.textContent)).toEqual([
      'token',
      'token',
      'token',
    ]);
    expect(document.body.textContent).toContain('token one');
    expect(document.body.textContent).toContain('token two');
    expect(document.body.textContent).toContain('token three');
  });

  it('does not execute or display dynamic JSX expressions', async () => {
    const document = await render('<Card title={dynamicTitle}>A token</Card>', 'token');
    expect(document.body.textContent).not.toContain('dynamicTitle');
    expect(document.querySelector('mark')?.textContent).toBe('token');
  });

  it('falls back to Markdown when MDX syntax is invalid', async () => {
    const document = await render('A token with an unmatched { brace.', 'token');
    expect(document.querySelector('mark')?.textContent).toBe('token');
    expect(document.body.textContent).toContain('{ brace.');
  });

  it('preserves bold, emphasis, links and inline code', async () => {
    const document = await render('**token** *token* [token](/docs) `token`', 'token');
    for (const selector of ['strong mark', 'em mark', 'a mark', 'code mark']) {
      expect(document.querySelector(selector)?.textContent).toBe('token');
    }
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/docs');
  });

  it('sanitizes unsafe HTML before inserting highlights', async () => {
    const document = await render(
      '<script>alert("token")</script>\n\n<a href="javascript:alert(1)" onclick="alert(1)">token</a>',
      'token',
    );
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(document.querySelector('a')?.hasAttribute('onclick')).toBe(false);
    expect(document.querySelector('a mark')?.textContent).toBe('token');
  });

  it('highlights literal regex metacharacters, not regex patterns', async () => {
    const document = await render('Use `[x]` + `a.b` instead of axb.', '[x] + a.b');
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      '[x]',
      '+',
      'a.b',
    ]);
  });

  it('highlights each word in a multi-word query without dropping surrounding text', async () => {
    const text = 'Create a new project name, then save.';
    const document = await render(text, 'new project name');
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      'new',
      'project',
      'name',
    ]);
    expect(document.body.textContent).toBe(text);
  });

  it('retains the original text for a typo-tolerant hit even if literal highlighting cannot match', async () => {
    const document = await render('Create a project.', 'projecx');
    expect(document.body.textContent).toBe('Create a project.');
    expect(document.querySelector('mark')).toBeNull();
  });

  it('uses plain-text code highlighting for an unsupported language', async () => {
    const document = await render('```not-a-real-language\nvariable\n```', 'variable');
    expect(document.querySelector('pre code mark')?.textContent).toBe('variable');
  });

  it('renders an unlabelled fenced code block', async () => {
    const document = await render('```\nvariable\n```', 'variable');
    expect(document.querySelector('pre code mark')?.textContent).toBe('variable');
  });

  it('removes empty paragraphs left by dropped MDX expressions', async () => {
    const document = await render('{expression}\n\nToken', 'token');
    expect(document.querySelectorAll('p')).toHaveLength(1);
    expect(document.querySelector('p mark')?.textContent).toBe('Token');
  });
});

describe('result grouping and ordering', () => {
  it('returns no results for no hits', async () => {
    expect(await mapHitsToSortedResults([], 'project')).toEqual([]);
  });

  it('keeps only the first title-only result per page, including different anchors', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({ url: '/a#first', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
        hit({ url: '/a#second', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
        hit({ url: '/b#first', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
      ],
      'project',
    );
    expect(results.map(({ url, type }) => [url, type])).toEqual([
      ['/a#first', 'page'],
      ['/b#first', 'page'],
    ]);
  });

  it('preserves heading and content matches even after a title-only hit', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({ url: '/a#first', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
        hit({
          url: '/a#heading',
          heading: 'Project',
          _formatted: { heading: '<mark>Project</mark>' },
        }),
        hit({ url: '/a#body' }),
        hit({ url: '/a#last', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
      ],
      'project',
    );
    expect(results.map(({ url, type }) => [url, type])).toEqual([
      ['/a#first', 'page'],
      ['/a#heading', 'page'],
      ['/a#body', 'page'],
      ['/a#body', 'text'],
    ]);
    expect(results[1].content).toBe('<mark>Project</mark>');
  });

  it('renders a heading once for consecutive hits in the same section', async () => {
    const results = await mapHitsToSortedResults(
      [hit(), hit(), hit({ _formatted: { heading: '<mark>Setup</mark>' } })],
      'project',
    );
    expect(results.map(({ type }) => type)).toEqual(['page', 'text', 'text']);
    expect(new Set(results.map(({ id }) => id)).size).toBe(results.length);
  });

  it('deduplicates title-only hits using the transformed URL', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({ url: '/a#first', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
        hit({ url: '/b#second', _formatted: { pageTitle: '<mark>Guide</mark>' } }),
      ],
      'project',
      (url) => url.replace(/^\/[ab]/, '/docs'),
    );
    expect(results.map(({ url }) => url)).toEqual(['/docs#first']);
  });

  it('retains the order supplied by Meilisearch for multi-word queries', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({
          url: '/full',
          rawContent: 'new project name',
          _formatted: { content: '<mark>new</mark> <mark>project</mark> <mark>name</mark>' },
        }),
        hit({
          url: '/partial',
          rawContent: 'new project',
          _formatted: { content: '<mark>new</mark> <mark>project</mark>' },
        }),
        hit({ url: '/single', rawContent: 'new', _formatted: { content: '<mark>new</mark>' } }),
      ],
      'new project name',
    );
    expect(results.filter((result) => result.type === 'text').map(({ url }) => url)).toEqual([
      '/full',
      '/partial',
      '/single',
    ]);
  });
});

describe('indexed text match detection', () => {
  it('creates content results from indexed text without a rawContent marker', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({
          rawContent: '<Card title="GPU allocation" />',
          content: 'GPU allocation',
          _formatted: { content: '<mark>GPU</mark> allocation' },
        }),
      ],
      'GPU',
    );
    expect(results.map(({ type }) => type)).toEqual(['page', 'text']);
    expect(html(results[1].content).querySelector('strong mark')?.textContent).toBe('GPU');
    expect(results[0].titleOnlyPageKey).toBeUndefined();
  });
  it('does not interpret raw Markdown syntax as a content match', async () => {
    const results = await mapHitsToSortedResults(
      [
        hit({
          rawContent: '<Card href="/project" />',
          content: '',
          pageTitle: 'Project',
          _formatted: {
            pageTitle: '<mark>Project</mark>',
            rawContent: '<Card href="/<mark>project</mark>" />',
          },
        }),
      ],
      'project',
    );
    expect(results).toHaveLength(1);
    expect(results[0].titleOnlyPageKey).toBe('/guide');
  });
  it('does not classify a hit with missing match markers as title-only', async () => {
    const results = await mapHitsToSortedResults([hit({ _formatted: undefined })], 'project');
    expect(results[0].titleOnlyPageKey).toBeUndefined();
  });
  it('keeps the heading of a later content match even if it started as a title-only result', async () => {
    const results = await mapHitsToSortedResults(
      [hit({ _formatted: { pageTitle: '<mark>Guide</mark>' } }), hit()],
      'project',
    );
    expect(results.map(({ type }) => type)).toEqual(['page', 'text']);
    expect(results[0].titleOnlyPageKey).toBeUndefined();
  });
  it('annotates title-only results with their normalized anchor-free page URL', async () => {
    const results = await mapHitsToSortedResults(
      [hit({ _formatted: { pageTitle: '<mark>Guide</mark>' } })],
      'guide',
      (url) => '/docs' + url,
    );
    expect(results[0].titleOnlyPageKey).toBe('/docs/guide');
  });
});

describe('reference links, image descriptions, footnotes and page titles', () => {
  it('renders resolved reference links without losing their highlighted text', async () => {
    const document = await render(
      'Read the [installation guide](/docs/installation).',
      'installation',
    );
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/docs/installation');
    expect(document.querySelector('a mark')?.textContent).toBe('installation');
  });
  it('displays and highlights Markdown image alternative text without loading an image', async () => {
    const document = await render('![Cluster architecture](/architecture.png)', 'architecture');
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toBe('Cluster architecture');
    expect(document.querySelector('mark')?.textContent).toBe('architecture');
  });
  it('displays and highlights JSX image alternative text without loading an image', async () => {
    const document = await render(
      '<img src="/architecture.png" alt="Cluster architecture" />',
      'architecture',
    );
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toBe('Cluster architecture');
    expect(document.querySelector('mark')?.textContent).toBe('architecture');
  });
  it('highlights a full overlapping term in ordinary Markdown', async () => {
    const document = await render('The projects are ready.', 'project projects');
    expect(document.querySelector('mark')?.textContent).toBe('projects');
  });
  it('highlights page titles as literal text, escaping HTML and preserving raw breadcrumbs', async () => {
    const pageTitle = '<script>alert(1)</script> GPU projects';
    const results = await mapHitsToSortedResults(
      [hit({ pageTitle, _formatted: { pageTitle: '<mark>GPU</mark> <mark>projects</mark>' } })],
      'GPU project projects',
    );
    expect(results[0].breadcrumbs).toEqual([pageTitle]);
    const document = html(results[0].highlightedPageTitle);
    expect(document.querySelector('script')).toBeNull();
    expect(document.body.textContent).toBe(pageTitle);
    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      'GPU',
      'projects',
    ]);
  });
  it('does not attach highlighted title HTML to a body-only match', async () => {
    const results = await mapHitsToSortedResults([hit()], 'project');
    expect(results[0].highlightedPageTitle).toBeUndefined();
  });
  it('does not label a shared context heading as heading-only when a body match follows', async () => {
    const results = await mapHitsToSortedResults(
      [hit({ _formatted: { heading: '<mark>Setup</mark>' } }), hit()],
      'project',
    );
    expect(results.map(({ type }) => type)).toEqual(['page', 'text']);
    expect(results[0].headingOnlySectionKey).toBeUndefined();
  });
  it('annotates heading-only matches for client deduplication', async () => {
    const results = await mapHitsToSortedResults(
      [hit({ _formatted: { heading: '<mark>Setup</mark>' } })],
      'Setup',
    );
    expect(results[0].headingOnlySectionKey).toBe('/guide#setup Setup');
  });
});

it('uses the same Shiki renderer for code blocks nested in preserved lists', async () => {
  const document = await render(
    '- Example\n\n  ```js\n  const clusterName = 1;\n  ```',
    'clusterName',
  );
  expect(document.querySelector('ul li pre code mark')?.textContent).toBe('clusterName');
  expect(document.querySelector('ul li pre')?.getAttribute('style')).toContain('max-height: none');
  expect(document.querySelector('ul li pre')?.className).toContain('shiki');
});

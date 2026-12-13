import { describe, expect, it } from 'vitest';
import { toHtml } from 'hast-util-to-html';
import { buildRegexFromQuery, highlightText } from '../src/server/highlight';
import { parseCodeBlock } from '../src/server/code';

describe('query highlighting', () => {
  it.each(['', ' ', '\n\t'])('ignores blank query %j', (query) => {
    expect(buildRegexFromQuery(query)).toBeNull();
  });

  it('returns null when no text matches', () => {
    expect(highlightText('cluster', /project/gi)).toBeNull();
  });

  it('resets the regex for each new text node', () => {
    const regex = /project/gi;
    regex.lastIndex = 99;
    expect(toHtml(highlightText('Project and project', regex) ?? [])).toBe(
      '<mark>Project</mark> and <mark>project</mark>',
    );
    expect(toHtml(highlightText('a project!', regex) ?? [])).toBe('a <mark>project</mark>!');
  });

  it('escapes HTML in text nodes and retains literal matches', () => {
    const nodes = highlightText('<tag> & tag', /tag/gi) ?? [];
    expect(toHtml(nodes)).toBe('&#x3C;<mark>tag</mark>> &#x26; <mark>tag</mark>');
  });
});

describe('standalone code-block detection', () => {
  it('extracts the language and source code', () => {
    expect(parseCodeBlock('```js\nconst value = 1;\n```')).toEqual({
      lang: 'js',
      code: 'const value = 1;',
    });
  });
  it('uses text when no language is specified', () => {
    expect(parseCodeBlock('```\nvalue\n```')).toEqual({ lang: 'text', code: 'value' });
  });
  it.each(['', 'normal text', '`value`', '```js\nvalue\n```\n\nA paragraph.'])(
    'does not treat %j as a standalone code block',
    (source) => {
      expect(parseCodeBlock(source)).toBeNull();
    },
  );
});

it('prefers longer overlapping query terms, ignoring duplicate terms and whitespace', () => {
  const regex = buildRegexFromQuery(' project projects project ');
  expect(regex?.source).toBe('projects|project');
  expect(toHtml(highlightText('Projects and project', regex!) ?? [])).toBe(
    '<mark>Projects</mark> and <mark>project</mark>',
  );
});

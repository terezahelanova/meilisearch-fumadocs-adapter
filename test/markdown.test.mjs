import { describe, expect, it } from 'vitest';
import { mapHitsToSortedResults } from '../src/server/mapping';

async function render(rawContent, content, query) {
  const hit = {
    id: 'example-1',
    url: '/guide#setup',
    pageTitle: 'Guide',
    heading: 'Setup',
    rawContent,
    content,
    _formatted: {
      content: content.replace(query, `<mark>${query}</mark>`),
    },
  };

  const results = await mapHitsToSortedResults([hit], query);

  expect(results.map((result) => result.type)).toEqual(['page', 'text']);

  return results[1].content;
}

function expectCode(html, expected) {
  expect(html).toContain('<span style="color:');

  expect(html.replace(/ style="[^"]*"/g, '')).toBe(
    '<pre class="shiki one-dark-pro" tabindex="0"><code>' + expected + '</code></pre>',
  );
}

describe('Markdown', () => {
  it('highlights inline code', async () => {
    const html = await render('Run `kubectl` first.', 'Run kubectl first.', 'kubectl');

    expect(html).toBe('<p>Run <code><mark>kubectl</mark></code> first.</p>');
  });

  it('highlights text in a nested list', async () => {
    const html = await render(
      '- Resources\n  - Compute\n    - GPU accelerator\n    - CPU node',
      'Resources Compute GPU accelerator CPU node',
      'accelerator',
    );

    expect(html).toBe(`<ul>
<li>Resources
<ul>
<li>Compute
<ul>
<li>GPU <mark>accelerator</mark></li>
<li>CPU node</li>
</ul>
</li>
</ul>
</li>
</ul>`);
  });

  it('preserves the complete Markdown table row', async () => {
    const html = await render(
      '| Service | Location | Status |\n| --- | --- | --- |\n| Compute | Brno | Available |',
      'Service Location Status Compute Brno Available',
      'Brno',
    );

    expect(html).toBe(`<table>
<thead>
<tr>
<th>Service</th>
<th>Location</th>
<th>Status</th>
</tr>
</thead>
<tbody>
<tr>
<td>Compute</td>
<td><mark>Brno</mark></td>
<td>Available</td>
</tr>
</tbody>
</table>`);
  });
});

describe('Fenced code blocks', () => {
  it('highlights a JavaScript variable name', async () => {
    const code = 'const clusterName = "demo";';

    const html = await render(`\`\`\`javascript\n${code}\n\`\`\``, code, 'clusterName');

    expectCode(
      html,
      '<span class="line"><span>const</span><span> <mark>clusterName</mark></span>' +
        '<span> =</span><span> "demo"</span><span>;</span></span>',
    );
  });

  it('highlights a Python function name', async () => {
    const code = 'def provision():\n    return True';

    const html = await render(`\`\`\`python\n${code}\n\`\`\``, code, 'provision');

    expectCode(
      html,
      '<span class="line"><span>def</span><span> <mark>provision</mark></span><span>():</span></span>\n' +
        '<span class="line"><span>    return</span><span> True</span></span>',
    );
  });

  it('preserves a long code block and removes height restrictions', async () => {
    const code = 'echo start\n'.repeat(29) + 'echo finished';

    const html = await render(`\`\`\`bash\n${code}\n\`\`\``, code, 'finished');

    expect(html).toContain('max-height: none;');
    expect(html).toContain('height: auto;');

    expectCode(
      html,
      '<span class="line"><span>echo</span><span> start</span></span>\n'.repeat(29) +
        '<span class="line"><span>echo</span><span> <mark>finished</mark></span></span>',
    );
  });

  it('omits the code block title', async () => {
    const code = 'kubectl get pods';

    const html = await render(`\`\`\`bash title="setup.sh"\n${code}\n\`\`\``, code, 'kubectl');

    expectCode(
      html,
      '<span class="line"><span><mark>kubectl</mark></span><span> get</span><span> pods</span></span>',
    );
  });
});

describe('HTML and JSX', () => {
  it('preserves the complete HTML table row', async () => {
    const html = await render(
      '<table><tbody><tr><td>Compute</td><td>Brno</td><td>Available</td></tr></tbody></table>',
      'Compute Brno Available',
      'Brno',
    );

    expect(html).toBe(
      '<table><tbody><tr><td>Compute</td><td><mark>Brno</mark></td><td>Available</td></tr></tbody></table>',
    );
  });

  it('highlights HTML banner text', async () => {
    const html = await render(
      '<div class="banner">Scheduled maintenance tomorrow.</div>',
      'Scheduled maintenance tomorrow.',
      'maintenance',
    );

    expect(html).toBe('<div>Scheduled <mark>maintenance</mark> tomorrow.</div>');
  });

  it('renders the title and body of a nested JSX card', async () => {
    const html = await render(
      '<Cards>\n\n<Card title="Compute">\n\nUse the scheduler.\n\n</Card>\n\n</Cards>',
      'Compute Use the scheduler.',
      'scheduler',
    );

    expect(html).toBe('<p><strong>Compute</strong></p>\n<p>Use the <mark>scheduler</mark>.</p>');
  });

  it('highlights JSX banner text', async () => {
    const html = await render(
      '<Banner>Planned downtime tonight.</Banner>',
      'Planned downtime tonight.',
      'downtime',
    );

    expect(html).toBe('<p>Planned <mark>downtime</mark> tonight.</p>');
  });

  it.each([
    ['Card', 'title', 'Storage'],
    ['Banner', 'description', 'Maintenance'],
    ['Tab', 'label', 'Configuration'],
  ])('highlights the %s %s attribute', async (component, attribute, value) => {
    const html = await render(`<${component} ${attribute}="${value}" />`, value, value);

    expect(html).toBe(`<p><strong><mark>${value}</mark></strong></p>`);
  });
});

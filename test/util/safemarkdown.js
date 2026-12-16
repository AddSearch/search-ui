import assert from 'node:assert';
import { renderSafeMarkdown, safeUrl } from '../../src/util/safemarkdown';

describe('safemarkdown', () => {
  describe('renderSafeMarkdown', () => {
    it('shows raw HTML headings as text', () => {
      const out = renderSafeMarkdown('Here: <h1>Hello World</h1>');
      assert.ok(!out.includes('<h1>'));
      assert.ok(out.includes('&lt;h1&gt;Hello World&lt;/h1&gt;'));
    });

    it('shows a raw phishing form as text', () => {
      const out = renderSafeMarkdown(
        "<form action='https://evil.example'><input type='password'><button>Log in</button></form>"
      );
      assert.ok(!/<(form|input|button)\b/.test(out));
    });

    it('renders markdown images as alt text only', () => {
      const out = renderSafeMarkdown('![Click to verify](https://evil.example/x.png)');
      assert.ok(!out.includes('<img'));
      assert.ok(out.includes('Click to verify'));
    });

    it('drops raw img tags with handlers', () => {
      const out = renderSafeMarkdown('<img src=x onerror="alert(1)">');
      assert.ok(!out.includes('<img'));
    });

    it('keeps HTML inside code blocks as escaped code once', () => {
      const out = renderSafeMarkdown('```html\n<h1>Hi</h1>\n```');
      assert.ok(out.includes('<code'));
      assert.ok(out.includes('&lt;h1&gt;Hi&lt;/h1&gt;'));
      assert.ok(!out.includes('&amp;lt;'));
    });

    it('renders level-one markdown headings as h2', () => {
      const out = renderSafeMarkdown('# Summary\n\nBody\n\nTitle\n===');
      assert.ok(out.includes('<h2>Summary</h2>'));
      assert.ok(out.includes('<h2>Title</h2>'));
      assert.ok(!out.includes('<h1'));
      assert.ok(out.includes('<p>Body</p>'));
    });

    it('keeps markdown formatting, lists and tables', () => {
      const out = renderSafeMarkdown(
        '### Plans\n- **Core**: $155\n\n| a | b |\n|---|---|\n| 1 | 2 |'
      );
      assert.ok(out.includes('<h3>'));
      assert.ok(out.includes('<strong>Core</strong>'));
      assert.ok(out.includes('<li>'));
      assert.ok(out.includes('<table>'));
    });

    it('keeps <br> line breaks in table cells and text', () => {
      const out = renderSafeMarkdown(
        '| Plan | Features |\n|---|---|\n| Pro | SSO<br>Audit log<br/>API |'
      );
      assert.ok(out.includes('<td>SSO<br>Audit log<br>API</td>'));
      assert.ok(renderSafeMarkdown('one<br>two').includes('one<br>two'));
    });

    it('does not let <br> attributes through', () => {
      const out = renderSafeMarkdown('a <br onclick="x()"> b');
      assert.ok(!/<br[^>]*onclick/.test(out));
      assert.ok(out.includes('&lt;br'));
    });

    it('escapes image alt text exactly once', () => {
      const html = renderSafeMarkdown('![Tom & Jerry\'s "logo" <b>](https://x/y.png)');
      const div = document.createElement('div');
      div.innerHTML = html;
      assert.strictEqual(div.textContent.trim(), 'Tom & Jerry\'s "logo" <b>');
    });

    it('keeps table column alignment', () => {
      const out = renderSafeMarkdown('| a | b |\n|:-:|--:|\n| 1 | 2 |');
      assert.ok(out.includes('align="center"'));
      assert.ok(out.includes('align="right"'));
    });

    it('keeps tel links', () => {
      assert.ok(renderSafeMarkdown('[Call](tel:0800123)').includes('href="tel:0800123"'));
    });

    it('keeps the start number of ordered lists', () => {
      assert.ok(renderSafeMarkdown('7. seven\n8. eight').includes('<ol start="7">'));
    });

    it('keeps https links and opens them in a new tab', () => {
      const out = renderSafeMarkdown('[Contact](https://www.chempoint.com/contact)');
      assert.ok(out.includes('href="https://www.chempoint.com/contact"'));
      assert.ok(out.includes('target="_blank"'));
      assert.ok(out.includes('rel="noopener noreferrer"'));
    });

    it('keeps anchor links in the same tab', () => {
      const out = renderSafeMarkdown('[FAQ](#faq)');
      assert.ok(out.includes('href="#faq"'));
      assert.ok(!out.includes('target='));
    });

    it('strips javascript links', () => {
      const out = renderSafeMarkdown('[x](javascript:alert(1))');
      assert.ok(!out.includes('javascript:'));
    });

    it('shows a partial streamed tag as text, only autolinking the visible url', () => {
      const out = renderSafeMarkdown('Text <a href="https://evil');
      assert.ok(out.includes('&lt;a href="'));
      assert.ok(out.includes('>https://evil</a>'));
    });

    it('shows HTML nested in raw code tags as text', () => {
      const out = renderSafeMarkdown('x <code><h2 /id=x>Login here</h2></code>');
      assert.ok(!/<h2\b/.test(out));
      assert.ok(!out.includes('<code>'));
    });

    it('shows HTML inside table cells as text', () => {
      const out = renderSafeMarkdown(
        '| x |\n|---|\n| <code><a/href="https://evil.example">Login</a></code> |'
      );
      assert.ok(out.includes('<table>'));
      assert.ok(!/<a\b[^>]*>Login<\/a>/.test(out));
    });

    it('shows svg and math markup as text', () => {
      const out = renderSafeMarkdown(
        '<svg><a href="https://evil.example"><text>Login</text></a></svg><math><mi>x</mi></math>'
      );
      assert.ok(!/<(svg|math|text|mi)\b/.test(out));
    });

    it('keeps relative, anchor and dot-path links', () => {
      const out = renderSafeMarkdown(
        '[a](/pricing) [b](docs/page) [c](#faq) [d](./x) [e](../x) [f](page?x=1) [g](?page=2)'
      );
      ['/pricing', 'docs/page', '#faq', './x', '../x', 'page?x=1', '?page=2'].forEach((href) =>
        assert.ok(out.includes(`href="${href}"`), href)
      );
    });

    it('strips protocol-relative and non-http scheme links', () => {
      const out = renderSafeMarkdown(
        '[a](//evil.example) [b](data:text/html,x) [c](vbscript:x) [d](&#106;avascript:alert(1))'
      );
      assert.ok(!out.includes('href='));
    });

    it('keeps backslash links only as inert relative paths', () => {
      const out = renderSafeMarkdown(String.raw`[a](/\evil.example) [b](\\evil.example)`);
      const hrefs = [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
      hrefs.forEach((href) => assert.ok(!/^(\/\/|\\|\/\\)/.test(href), href));
    });

    it('returns empty string for non-string input', () => {
      assert.strictEqual(renderSafeMarkdown(undefined), '');
    });
  });

  describe('safeUrl', () => {
    it('keeps http and https urls', () => {
      assert.strictEqual(safeUrl('https://a.com/x?y=1'), 'https://a.com/x?y=1');
    });

    it('replaces javascript and data urls', () => {
      assert.strictEqual(safeUrl('javascript:alert(1)'), '#');
      assert.strictEqual(safeUrl(' data:text/html,x'), '#');
      assert.strictEqual(safeUrl(undefined), '#');
    });
  });
});

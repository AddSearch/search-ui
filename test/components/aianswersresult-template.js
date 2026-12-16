import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

describe('aianswersresult template', () => {
  it('adds rel noopener noreferrer to every link that opens a new tab', () => {
    const template = fs.readFileSync(
      path.join(
        __dirname,
        '../../src/components/aianswersresult/precompile-templates/aianswersresult.handlebars'
      ),
      'utf8'
    );
    const newTabLinks = template.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
    assert.ok(newTabLinks.length > 0);
    newTabLinks.forEach((tag) => assert.ok(tag.includes('rel="noopener noreferrer"'), tag));
  });
});

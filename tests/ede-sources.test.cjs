const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const html = readFileSync(path.join(root, 'docs/bronnen.html'), 'utf8');
const { refs, topics } = JSON.parse(html.match(/<script type="application\/json" id="catalog">([\s\S]*?)<\/script>/)[1]);

test('each source has a use, each use has a source and all local references exist', () => {
  const files = new Set();
  const sources = new Set();
  for (const [key, [title, description, uses, scripts, assets, article]] of Object.entries(topics)) {
    assert.ok(!Object.hasOwn(refs, key), 'ambiguous link #' + key);
    assert.ok(title && description && Object.keys(uses).length, key);
    for (const [source, usage] of Object.entries(uses)) {
      assert.ok(refs[source] && usage, key + ' → ' + source);
      sources.add(source);
    }
    for (const file of [...scripts, ...assets, article]) files.add(file);
  }
  assert.deepEqual(sources, new Set(Object.keys(refs)));
  for (const [, , url] of Object.values(refs)) {
    if (url.startsWith('../')) files.add(url.slice(3));
    else assert.equal(new URL(url).protocol, 'https:');
  }
  for (const file of files) assert.ok(existsSync(path.join(root, file.split('#')[0])), file);
  assert.ok(topics.gebouwen[2].bag && topics.bomen[2].bgt && topics.wegen[2].bgt);
  assert.ok(topics.bomen[2].geovisia && topics.boomai[2].geovisia);
});

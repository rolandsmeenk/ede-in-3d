const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const test = require('node:test');
const read = file => readFileSync(join(__dirname,'..',file));

test('every projected change has repeatable evidence and reaches precisely its listed BAG homes',async () => {
  const { PANORAMAX_BLOCKS } = await import('../js/ede-panoramax-blocks.js');
  const { resolveHousingFacade } = await import('../js/ede-housing-profiles.js');
  const report = JSON.parse(read('tools/data/ede-panoramax-report.json'));
  const asset = JSON.parse(gunzipSync(read('assets/ede-housing-profiles.json.gz')));
  assert.equal(report.indexed,report.photos + Object.keys(report.unavailable).length);
  assert.equal(report.photos,report.analyzed);
  assert.equal(report.planes,report.photos + 3*report.panoramas);
  assert.equal(Object.values(report.statuses).reduce((a,b)=>a+b,0),report.photos);
  assert.equal(PANORAMAX_BLOCKS.length,report.totals.accepted);
  const observed = report.blocks.filter(b=>b.status==='accepted');
  const members = new Map(), shared = new Map(), evidence = new Set();
  for (const block of observed) {
    for(const id of block.pands) {
      assert.equal(members.has(id),false);
      members.set(id,block);
    }
    assert.ok(block.projected.length>0 && block.projected.every(id=>block.pands.includes(id)));
    for (const field of ['color','material','windows']) {
      const item=block[field];
      if (!item) continue;
      assert.ok(item.agreement >= .6 && item.agreement <= 1);
      assert.equal(item.agreement, Number((item.sources.length / item.eligible).toFixed(3)));
      assert.equal(item.sources.length, new Set(item.sources).size);
      assert.ok(new Set(item.sources).size>=2);
      for(const source of item.sources) {
        const p=report.pictures[source];
        assert.ok(p.author && p.date && p.license && p.link.startsWith('https://'));
        evidence.add(source);
      }
    }
  }
  assert.equal(evidence.size,report.usedPhotos);
  assert.equal(members.size,report.totals.pands);
  let activated=0;
  for (const row of asset.homes) {
    const current=resolveHousingFacade(asset,row,shared);
    const original=resolveHousingFacade(asset,row,shared,false);
    const block=members.get(row[0]);
    if(!block) { assert.equal(current,original);continue; }
    activated++;
    assert.equal(current.panorama,block.key);
    assert.equal(current.pattern%32,original.pattern%32);
    if(!block.windows) assert.deepEqual(current.layout,original.layout);
    if(!block.color && !block.material)assert.equal(current.color,original.color);
  }
  assert.equal(activated,members.size);
});

const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { join } = require('node:path');
const read = name => JSON.parse(gunzipSync(readFileSync(join(__dirname,'../tools/data/ede-markings.'+name+'.json.gz'))));

test('Ede imports the three municipal layers, accounts for every source and binds every published correction', async t => {
  const { networkWith, load } = await import('../tools/ede-1gis-network.mjs');
  const { streetRoadKey:key } = await import('../js/ede-street-features.js');
  const { fittedLanePoint:at } = await import('../js/ede-lane-geometry.js');
  const { createTrafficSignals } = await import('../js/ede-traffic-signals.js');
  const data = load('markings'), network = networkWith(data);
  const review = read('review'), raw = read('snapshot');
  for (const [layer,count] of [[7,505],[30,2317],[48,116]]) {
    assert.equal(raw.layers[layer].length,count);
    for (const {attributes:r} of raw.layers[layer])
      assert.equal(review.review[layer+':'+r.objectid].globalId,r.globalid);
  }
  assert.ok(data.features.every(m => ['used','extended'].includes(review.review[m.id]?.status)));
  assert.equal(network.surveyPaint.length, data.features.length);
  assert.ok(review.summary.before > review.summary.after);
  const edges=new Map(network.edges.filter(e=>e.wayId).map(e=>[key(e),e]));
  const paint=new Map(network.paintEdges.filter(e=>e.wayId).map(e=>[key(e),e]));
  const cross=(p,q)=>p.dx*q.dz-p.dz*q.dx;
  const dot=(p,q)=>p.dx*q.dx+p.dz*q.dz;
  function verify(e,i,f,j,mode) {
    const curve=network.connector(e,i,f,j), p=at(e,i,e.len,{}), q=at(f,j,0,{});
    const sign=Math.sign(cross(p,q));
    for (const [end,a] of [[0,p],[1,q]]) {
      const b=network.curvePoint(curve,end*curve.len,{});
      assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<.005, key(e)+' position');
      assert.ok(dot(a,b)>.99999,key(e)+' tangent');
    }
    let previous=p,reverse=0;
    for(let k=1;k<=64;k++) {
      const r=network.curvePoint(curve,curve.len*k/64,{});
      if(mode==='seam') assert.ok(dot(p,r)>.9999,key(e)+' sideways seam');
      if(mode==='turn') reverse+=Math.max(0,-sign*Math.atan2(cross(previous,r),dot(previous,r)));
      previous=r;
    }
    assert.ok(reverse<.0011,key(e)+' countersteer '+reverse);
  }
  for(const [k,[from,i,to,j]] of data.turns.entries())
    verify(edges.get(from),i,edges.get(to),j,review.bends[k].kind);
  for(const row of data.tapers) {
    const e=edges.get(row.from),f=edges.get(row.to);
    for(const [i,j] of row.out.entries()) verify(e,i,f,j,'seam');
    const wide=row.fit.opening?f:e;
    if(e.lanes.length!==f.lanes.length) assert.ok(wide.sharedApproach);
    for(let i=1;i<wide.lanes.length;i++) {
      let widest=0;
      for(let k=0;k<=60;k++) {
        const distance=row.fit.reach*k/60, s=row.fit.opening?distance:wide.len-distance;
        const p=at(wide,i-1,s,{}),q=at(wide,i,s,{});
        const gap=(q.z-p.z)*q.dx-(q.x-p.x)*q.dz;
        if(!k && gap>.1) break;
        assert.ok(gap>=widest-.03,key(wide)+' reversing taper');
        widest=Math.max(widest,gap);
      }
    }
    for(let k=0;k<=50;k++) for(let i=1;i<wide.lanes.length;i++) {
      const a=at(wide,i-1,k*wide.len/50,{}), b=at(wide,i,k*wide.len/50,{});
      assert.ok((b.z-a.z)*b.dx-(b.x-a.x)*b.dz>-.015,key(wide)+' order');
    }
  }
  let stopped=0;
  for(const row of data.corrections) if(row.stops) {
    const e=edges.get(row.key);
    assert.ok(e.to.signal);
    assert.deepEqual(e.signalInsets,paint.get(row.key).signalInsets);
    assert.equal(e.signalInsets.length,e.lanes.length);
    assert.ok(data.features.some(m=>m.kind==='stop'&&m.road===row.key));
    stopped+=e.signalInsets.length;
  }
  assert.equal(stopped,review.summary.stopLanes);
  const heads=load('signal-hardware',false).heads.filter(h=>h.mount==='overhead')
    .map(h=>({...h,x:h.point[0],z:h.point[1],layer:h.level,lenses:[]}));
  createTrafficSignals(network,null,heads);
  const matched=heads.filter(h=>h.laneMatch?.reliable);
  for(const h of matched) {
    assert.equal(h.edge.wayId,h.wayId);
    assert.equal(h.edge.layer,h.layer);
    if(h.laneMatch.method==='span') {
      assert.ok(h.installations.length);
      assert.ok(Math.abs(h.laneMatch.across)<=(h.optics||h.visual?2.4:1.65));
      const span=heads.filter(o=>o.support===h.support&&o.wayId===h.wayId);
      assert.equal(span.length,h.edge.lanes.length);
      assert.equal(new Set(span.map(o=>o.lane)).size,span.length);
    } else assert.ok(Math.abs(h.laneMatch.across)<=1.45);
    if(h.arrow) assert.ok(h.edge.moves.some(m=>m.out[h.lane]>=0 && m.turn===(h.arrow==='left'?'L':'R')));
  }
  const west=heads.filter(h=>h.wayId==='w1117906775').sort((a,b)=>a.lane-b.lane);
  assert.deepEqual(west.map(h=>h.visual.type),['left','full','full','right']);
  assert.deepEqual(west.map(h=>h.arrow??null),['left',null,null,'right']);
  assert.ok(west.every(h=>h.installations.includes('Ede:59') && h.laneMatch.reliable));
  const projected=heads.filter(h=>h.physical);
  assert.equal(projected.length,2);
  assert.ok(projected.every(h=>!h.edge && h.physical.edge.wayId===h.wayId &&
    h.installations.includes('Ede:11') && h.visual.type==='full'));
  const total=[...matched,...projected];
  t.diagnostic(JSON.stringify({joins:data.tapers.length,turns:data.turns.length,stopped,
    overhead:heads.length,lane:total.length,known:total.filter(h=>h.optics||h.visual).length}));
});

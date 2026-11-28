import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {createApp,ROOT} from '../index.mjs';
const temp=await fs.mkdtemp(path.join(ROOT,'.work/catalog-test-'));const app=await createApp({sandboxDataDir:temp,localSaveToken:'desktop-test-token',storage:{sqlitePath:path.join(temp,'catalog.sqlite'),redis:false}});test.after(async()=>{await app.close();await fs.rm(temp,{recursive:true,force:true});});
test('public API has no account or token requirement',async()=>{const r=await app.inject({url:'/api/catalog/stats'});assert.equal(r.statusCode,200);const j=r.json();assert.equal(j.total,25262);assert.equal(j.realms.real,24302);assert.equal(j.realms.fiction,576);assert.equal(j.realms.speculative,384);});
test('SQLite persists every current-version object',async()=>{const r=await app.inject({url:'/api/objects?sort=name&limit=1'});assert.equal(r.json().total,25262);assert((await fs.stat(path.join(temp,'catalog.sqlite'))).size>1000000);});
test('all-realms query returns combined real, speculative and fiction objects',async()=>{const r=(await app.inject({url:'/api/objects?realm=&limit=64'})).json();assert.equal(r.total,25262);const ton=(await app.inject({url:'/api/objects?realm=&q=TON%20618'})).json();assert(ton.total>=1);const pill=(await app.inject({url:'/api/objects?realm=&q='+encodeURIComponent('创生之柱')})).json();assert(pill.total>=1);});
test('Chinese name and compact Messier alias can be searched',async()=>{for(const q of ['土星','M31','trappist1e']){const r=await app.inject({url:'/api/objects?realm=real&q='+encodeURIComponent(q)});assert.equal(r.statusCode,200);assert(r.json().total>0);}});
test('fiction and speculative results never claim to be observed',async()=>{for(const realm of ['fiction','speculative']){const r=(await app.inject({url:'/api/objects?realm='+realm+'&limit=64'})).json();assert(r.items.every(i=>i.realm===realm));assert(r.items.every(i=>i.sources.some(s=>s.url==='local:original')));}});
test('mass upper bound is displayed as bound, not exact mass',async()=>{const j=(await app.inject({url:'/api/objects/exo-kepler-22-b'})).json();assert.equal(j.facts.massEarth,undefined);assert(j.factRows.some(r=>r.key==='massEarthUpperLimit'&&r.formatted.startsWith('≤')));assert(j.sections.length>=6);assert(j.dossier?.discoverer&&j.dossier?.origin);assert(j.qa?.length>=3&&j.qa[0].q&&j.qa[0].a);});
test('all items have Chinese explanatory sections and sources',()=>{for(const item of app.catalog.items){assert(item.name&&item.summary);assert(item.realm);assert(item.sources.length>0);assert(Object.values(item.facts||{}).every(v=>typeof v!=='number'||Number.isFinite(v)));}});
test('real objects cannot leak into fiction filters',async()=>{const r=(await app.inject({url:'/api/objects?realm=real&kind=planet'})).json();assert(r.total>0);assert(r.items.every(i=>i.realm==='real'&&i.kind==='planet'));});
test('all sort modes and bounded pagination work through storage',async()=>{for(const sort of ['name','distance','radius','featured']){const j=(await app.inject({url:'/api/objects?sort='+sort+'&page=2&limit=4'})).json();assert.equal(j.items.length,4);assert.equal(j.page,2);}const j=(await app.inject({url:'/api/objects?limit=999999&page=-2'})).json();assert.equal(j.limit,64);assert.equal(j.page,1);});
test('literal wildcards and SQL strings do not affect tables',async()=>{for(const q of ["' OR 1=1 --",'%','_']){const r=await app.inject({url:'/api/objects?q='+encodeURIComponent(q)});assert.equal(r.statusCode,200);}const j=(await app.inject({url:'/api/catalog/stats'})).json();assert.equal(j.total,25262);});
test('unknown objects and nonpublic files are not exposed',async()=>{for(const url of ['/api/objects/not-a-body','/.env','/server/data/catalog.sqlite','/.work/runtime-check.mjs'])assert.equal((await app.inject({url})).statusCode,404);assert.equal((await app.inject({method:'POST',url:'/api/objects',payload:{}})).statusCode,404);});
test('catalog queries work with optional Redis disabled',async()=>{assert.equal(app.catalogStorage.status().redis,'disabled');const first=(await app.inject({url:'/api/objects?realm=real&q=木星'})).json();const second=(await app.inject({url:'/api/objects?realm=real&q=木星'})).json();assert.deepEqual(second,first);});
test('detail comparison is read only and preserves provenance',async()=>{const j=(await app.inject({url:'/api/compare?ids=earth,sun'})).json();assert.equal(j.items.length,2);assert(j.items.every(i=>i.sources.length&&i.sections.length));});

const injectLocalSave = (request) => app.inject({
  ...request, headers: { ...request.headers, 'x-cosmic-local': 'desktop-test-token' },
});
test('local sandbox saves reject a missing desktop credential', async () => {
  assert.equal((await app.inject({url:'/api/sandbox/saves'})).statusCode, 401);
});

test('sandbox saves API supports create, list, detail, and delete',async()=>{
  const created=await injectLocalSave({method:'POST',url:'/api/sandbox/saves',payload:{name:'三体测试宇宙',preset:'three_body',data:{preset:'three_body',gravity:1,speed:1,bodies:[{name:'恒星A',kind:'star',mass:120,radius:5,pos:[0,0,0],vel:[0,0,0]},{name:'行星B',kind:'planet',mass:0.05,radius:1.6,pos:[24,0,0],vel:[0,0,2.2]}]}}});
  assert.equal(created.statusCode,201);
  const saveId=created.json().id;
  assert(saveId);
  const list=await injectLocalSave({url:'/api/sandbox/saves'});
  assert.equal(list.statusCode,200);
  assert(list.json().saves.some(s=>s.id===saveId&&s.body_count===2));
  const detail=await injectLocalSave({url:`/api/sandbox/saves/${saveId}`});
  assert.equal(detail.statusCode,200);
  assert.equal(detail.json().data.bodies.length,2);
  const del=await injectLocalSave({method:'DELETE',url:`/api/sandbox/saves/${saveId}`});
  assert.equal(del.statusCode,200);
  assert.equal(del.json().ok,true);
  const gone=await injectLocalSave({url:`/api/sandbox/saves/${saveId}`});
  assert.equal(gone.statusCode,404);
});
test('sandbox API rejects malformed snapshots without writing saves',async()=>{
  const before=(await injectLocalSave({url:'/api/sandbox/saves'})).json().saves.length;
  for(const data of [{bodies:[null]},{gravity:'1',bodies:[]},{bodies:[{pos:[0,0]}]},{bodies:[{temp:-300}]}]) {
    assert.equal((await injectLocalSave({method:'POST',url:'/api/sandbox/saves',payload:{name:'invalid',data}})).statusCode,400);
  }
  const huge=await injectLocalSave({method:'POST',url:'/api/sandbox/saves',headers:{'content-type':'application/json'},payload:'{"data":{"bodies":[{"mass":1e309}]}}'});
  assert.equal(huge.statusCode,400);
  assert.equal((await injectLocalSave({url:'/api/sandbox/saves'})).json().saves.length,before);
});
test('sandbox API round trips the complete 260-body budget with Unicode names',async()=>{
  const created=await injectLocalSave({method:'POST',url:'/api/sandbox/saves',payload:{name:'容量回归',data:{speed:3,lumMult:2,bodies:Array.from({length:260},(_,i)=>({name:'测试天体'.repeat(12)+i,mass:.01,radius:1,pos:[i,0,0],spin:2}))}}});
  assert.equal(created.statusCode,201);assert.equal(created.json().body_count,260);
  const id=created.json().id,loaded=(await injectLocalSave({url:'/api/sandbox/saves/'+id})).json().data;
  assert.equal(loaded.speed,3);assert.equal(loaded.lumMult,2);assert.equal(loaded.bodies.length,260);assert.equal(loaded.bodies[0].spin,2);
  assert.equal((await injectLocalSave({method:'DELETE',url:'/api/sandbox/saves/'+id})).statusCode,200);
});

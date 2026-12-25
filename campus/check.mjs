import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grade, evaluate, rank, documents, cases, verifiedQuote} from './evaluate.mjs';

test('every positive case has one known source and answer aliases', () => {
  const names = documents.map(d => d.title);
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(cases.map(c=>c.q)).size, cases.length);
  for(const c of cases.filter(c=>c.source)) {
    assert.ok(names.includes(c.source));
    assert.ok(c.answers.length);
  }
});
test('retrieval returns no arbitrary documents for an unknown term', () => {
  assert.deepEqual(rank('zzzz'), []);
  assert.equal(rank('laptop')[0].documentTitle, 'Equipment loans');
});
test('citation needs a matching retrieved title and no invented titles', () => {
  const sources = [{documentTitle:'Library loans'}];
  const score = a => grade(cases[0],sources,a);
  assert.equal(score('4 books [Library loans]').citation,true);
  assert.equal(score('4 books').citation,false);
  assert.equal(score('4 [Library loans] [Invented]').citation,false);
  assert.equal(score('14 books [Library loans]').keyword,false);
  assert.equal(grade(cases[0],[],'4 books [Library loans]').citation,false);
});
test('unanswerable items are scored for refusal only', () => {
  const absent=cases.find(c=>!c.source);
  assert.equal(grade(absent,[],'I do not have enough information.').refused,true);
  assert.equal(grade(absent,[],'5 rupees').refused,false);
  assert.equal(grade(absent,[],'no').hit,undefined);
});
test('offline mode uses no API and returns one row per question per depth',async()=>{
  const result=await evaluate('offline',()=>assert.fail('unexpected network call'));
  assert.equal(result.rows.length,cases.length*2);
  assert.ok(result.summary.every(s=>!('citation' in s) && !('refused' in s)));
  assert.equal(result.rows.filter(r=>r.hit===true && r.k===1).length <=
    result.rows.filter(r=>r.hit===true && r.k===3).length, true);
});
test('a simulated API failure cleans up only new records in a single test tenant',async()=>{
  const ids=[], deleted=[], tenants=new Set();
  await assert.rejects(evaluate('api',async (url,o)=>{
    tenants.add(o.headers['X-Tenant-Id']);
    if(o.method==='DELETE') {deleted.push(url.split('/').at(-1)); return;}
    if(url.endsWith('/chat')) throw new Error('simulated failure');
    const id='doc'+ids.length;
    ids.push(id);
    return {id};
  }),/simulated failure/);
  assert.deepEqual(deleted,ids);
  assert.equal(ids.length,documents.length);
  assert.equal(tenants.size,1);
});
test('the chat API receives the same questions at both k values',async()=>{
  const seen=[];
  await evaluate('api',async(url,o)=>{
    if(o.method==='DELETE')return;
    if(url.endsWith('/documents'))return {id:JSON.parse(o.body).title};
    const {k,message}=JSON.parse(o.body);
    seen.push([k,message]);
    return {sources:[],answer:'I do not have enough information.'};
  });
  assert.deepEqual(seen,[1,3].flatMap(k=>cases.map(c=>[k,c.q])));
});
test('local prompt includes retrieved text without leaking expected answers',async()=>{
  let count=0;
  await evaluate('ollama',async (url,options)=>{
    assert.equal(url,'http://127.0.0.1:11434/v1/chat/completions');
    const {messages}=JSON.parse(options.body);
    assert.equal(messages[0].role,'system');
    assert.match(messages[0].content,/Cite the source titles/);
    assert.equal(messages[1].content,cases[count%cases.length].q);
    if(count===0) assert.ok(messages[0].content.includes(documents[0].content));
    count++;
    return {choices:[{message:{content:'I do not have enough information.'}}]};
  });
  assert.equal(count,cases.length*2);
});

test('only a full unambiguous sentence receives a source label',()=>{
  const hits = rank('borrow laptop').slice(0,3);
  const line = 'Return the laptop within 3 days.';
  assert.equal(verifiedQuote(line,hits),line+' [Equipment loans]');
  for(const q of ['within 3 days.', 'Return the laptop within 7 days.', 'UNKNOWN', '']) {
    assert.equal(verifiedQuote(q,hits),'I do not have enough information.');
  }
  assert.equal(verifiedQuote(line,hits.concat(hits)),'I do not have enough information.');
});

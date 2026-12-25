/** A small evaluation lab for duvan096/rag-postgres-starter. All data is fictional. */
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export const {documents, cases} = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const tokens = text => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

// Reuse one tokenization per document. A transparent lexical baseline for eight short texts.
const corpus = documents.map(doc => tokens(doc.title + ' ' + doc.content));
const meanLength = corpus.reduce((n,t) => n + t.length,0) / corpus.length;
export function rank(query) {
  const terms = [...new Set(tokens(query))];
  return documents.map(({title,content},i) => {
    let score = 0;
    for (const term of terms) {
      const tf = corpus[i].filter(t => t === term).length;
      if (!tf) continue;
      const df = corpus.filter(doc => doc.includes(term)).length;
      const idf = Math.log(1 + (corpus.length - df + 0.5) / (df + 0.5));
      score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * corpus[i].length / meanLength));
    }
    return {documentTitle:title,content,score};
  }).filter(hit => hit.score > 0).sort((a,b) => b.score-a.score);
}

export function grade(test, sources, answer) {
  const titles = sources.map(s => s.documentTitle);
  const result = {question:test.q, expected:test.source, retrieved:titles};
  if (test.source) result.hit = titles.includes(test.source);
  if (answer === undefined) return result;
  result.answer = answer;
  const cited = [...answer.matchAll(/\[([^\]]+)\]/g)].map(m => m[1].trim());
  if (!test.source) {
    result.refused = /^(i (do not|don't) have enough information|insufficient information)[.!]?$/i.test(answer.trim());
  } else {
    // Crediting the returned metadata alone would hide a model that never cites its evidence.
    result.citation = cited.includes(test.source) && cited.every(title => titles.includes(title));
    const normalize = text => ' ' + tokens(text).join(' ') + ' ';
    result.keyword = test.answers.some(t => normalize(answer).includes(normalize(t)));
  }
  return result;
}

async function request(url, options) {
  const reply = await fetch(url, {...options, signal:AbortSignal.timeout(120000)});
  if (!reply.ok) throw new Error('HTTP ' + reply.status + ' from ' + url);
  return reply.status === 204 ? null : reply.json();
}

// In quote mode the model selects a sentence. Code, not the model, attaches its source.
// A verbatim match proves provenance only. It can still be the wrong answer.
export function verifiedQuote(output, sources) {
  const clean = s => s.trim().replace(/\s+/g,' ').toLowerCase();
  const candidate = clean(output.replace(/\[[^\]]*\]/g,'').replace(/["“”]/g,''));
  const matches = [];
  for (const src of sources) {
    for (const line of src.content.split(/(?<=[.!?])\s+/)) {
      if (line.trim() && clean(line) === candidate) matches.push(line + ' ['+src.documentTitle+']');
    }
  }
  return matches.length===1 ? matches[0] : 'I do not have enough information.';
}

export async function answerLocal(mode, q, sources, send=request, checked=false) {
  const {buildSystemPrompt} = await import('../src/chat/prompt.ts');
  const system = buildSystemPrompt(sources) +
    '\nUse one short sentence and cite the title in square brackets. If the answer is missing, reply exactly: I do not have enough information.';
  const messages = checked ? [
    {role:'system',content:'Copy exactly one complete sentence from the given passages to answer the question. Keep its original punctuation. Do not add words, titles or numbers. If unknown say UNKNOWN.'},
    {role:'user',content:'Passages:\n'+sources.map(s=>s.content).join('\n')+'\nQuestion: '+q+'\nExact sentence:'}
  ] : [{role:'system',content:system},{role:'user',content:q}];
  const port = mode === 'ollama' ? 11434 : 8080;
  const model = localModel(mode);
  const response = await send('http://127.0.0.1:'+port+'/v1/chat/completions', {
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model,stream:false,temperature:0,max_tokens:96,messages})
  });
  const text = response.choices[0].message.content;
  return checked ? verifiedQuote(text,sources) : text;
}

const localModel = mode => process.env.CAMPUS_MODEL || (mode==='ollama'?'qwen2.5:1.5b':'campus');

export async function evaluate(mode, send = request, checked=false) {
  if (!['offline','ollama','llama','api'].includes(mode)) throw new Error('Use offline, ollama, llama or api.');
  const tenant = 'campus-' + randomUUID();
  if (checked && !['llama','ollama'].includes(mode)) throw new Error('--checked requires a local LLM.');
  const ids = [];
  const call = (path,body,method='POST') => send('http://127.0.0.1:3000'+path, {
    method, headers:{'Content-Type':'application/json','X-Tenant-Id':tenant}, body:JSON.stringify(body)
  });
  const local = mode==='ollama' || mode==='llama';
  const rows = [];
  try {
    if (mode === 'api') {
      for (const doc of documents) ids.push((await call('/documents',doc)).id);
    }
    for (const k of [1,3]) {
      for (const item of cases) {
        const start = performance.now();
        let sources = rank(item.q).slice(0,k), answer;
        if (mode === 'api') {
          ({sources,answer} = await call('/chat',{message:item.q,k}));
        } else if (local) {
          answer = await answerLocal(mode,item.q,sources,send,checked);
        }
        if (mode !== 'offline' && typeof answer !== 'string') throw new Error('Missing model output');
        rows.push({k,...grade(item,sources,answer),...(mode==='offline' ? {} : {ms:Math.round(performance.now()-start)})});
      }
    }
  } finally {
    for (const id of ids) {
      try { await call('/documents/'+encodeURIComponent(id),undefined,'DELETE'); }
      catch { console.error('Cleanup needed for test document',id,'in',tenant); }
    }
  }
  const summary = [1,3].map(k => {
    const scores = {k};
    for (const key of ['hit','keyword','citation','refused']) {
      const scored = rows.filter(r => r.k === k && key in r);
      if (scored.length) scores[key] = scored.filter(r => r[key]).length + '/' + scored.length;
    }
    return scores;
  });
  return {mode,checked,...(local ? {model:localModel(mode)} : {}),summary,rows};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await evaluate(process.argv[2] || 'offline',request,process.argv.includes('--checked'));
    if (process.argv.includes('--json')) console.log(JSON.stringify(result,null,2));
    else {
      console.log(result.mode === 'offline' ? 'BM25 only. No language model called.' : 'Mode: ' + result.mode);
      console.table(result.summary);
      for (const r of result.rows) {
        if ([r.hit,r.citation,r.keyword,r.refused].includes(false))
          console.log('Review k='+r.k, r.question,'Expected:',r.expected || 'abstain','Retrieved:',r.retrieved,'Answer:',r.answer || '—');
      }
    }
  } catch (err) { console.error(err.message, err.cause?.message || ''); process.exitCode = 1; }
}

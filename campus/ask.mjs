import {rank,answerLocal} from './evaluate.mjs';
const [mode,...parts] = process.argv.slice(2);
const question = parts.filter(p=>p!=='--checked').join(' ').trim();
if (!['llama','ollama','offline'].includes(mode) || !question) {
  console.error('Usage: node campus/ask.mjs ollama "How long may I borrow a laptop?"');
  process.exit(1);
}
const hits = rank(question).slice(0,3);
console.log('Retrieved evidence:');
for (const h of hits) console.log(' • ['+h.documentTitle+'] '+h.content);
if (!hits.length) console.log('No matching words.');
if (mode !== 'offline') {
  try { console.log('\nAnswer:', await answerLocal(mode,question,hits,undefined,parts.includes('--checked'))); }
  catch (err) { console.error('Check the local model server.',err.message); process.exitCode=1; }
}

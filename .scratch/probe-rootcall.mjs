import { readFileSync } from 'node:fs';
const b = readFileSync('C:/Users/joshua/AppData/Local/Programs/DeepSeek Harness/resources/app.asar', 'latin1');
const idxs = [];
let i = -1;
while ((i = b.indexOf('rootCallId', i + 1)) !== -1) idxs.push(i);
console.log('occurrences', idxs.length);
const seen = new Set();
for (const p of idxs) {
  const s = b.slice(Math.max(0, p - 300), p + 300);
  if (/deferContext|concludeTurn|token:|ToolRunContext|exec\b/.test(s)) {
    const key = s.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log('=====', p);
    console.log(s.replace(/\\n/g, '\n'));
    if (seen.size > 3) break;
  }
}

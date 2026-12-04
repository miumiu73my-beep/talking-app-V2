import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const top = ['README.md','package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','.nvmrc','.gitignore','.github/workflows/build-v2.yml','public/app.json'];
function walk(dir) { return readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):e.isFile()?[join(dir,e.name)]:[]); }
const files = [...top,...['src','test','scripts','docs'].flatMap(walk)];
mkdirSync('review',{recursive:true});
writeFileSync('review/talking-novel-v2-source-review.txt',['Talking Novel V2 — review source (UTF-8)','Binary icon, dependencies, dist and independent diagnostics are excluded.',...files.map(p=>'\n===== '+p+' =====\n'+readFileSync(p,'utf8'))].join('\n'),'utf8');

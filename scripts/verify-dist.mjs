import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
const dir = new URL('../dist/', import.meta.url);
const files = readdirSync(dir).sort();
assert.deepEqual(files, ['app.json','icon.jpg','index.html']);
for (const name of files) {
  const s = statSync(new URL(name, dir));
  assert.ok(s.isFile() && s.size > 0, name + ' must be a nonempty file');
}
const manifest = JSON.parse(readFileSync(new URL('app.json',dir),'utf8'));
assert.equal(manifest.title,'Talking Novel V2');
assert.equal(manifest.iconUri,'icon.jpg');
const icon = readFileSync(new URL(manifest.iconUri,dir));
assert.equal(icon.readUInt16BE(0),0xffd8);
assert.equal(icon.readUInt16BE(icon.length-2),0xffd9);
const html = readFileSync(new URL('index.html',dir),'utf8');
assert.match(html, /<script\b[^>]*>[\s\S]+?<\/script>/i);
assert.match(html, /<style\b[^>]*>[\s\S]+?<\/style>/i);
assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/i);
assert.doesNotMatch(html, /<link\b[^>]*\brel\s*=\s*["'](?:stylesheet|modulepreload)["']/i);
assert.match(html,/Talking Novel V2/);
console.log('Layla package structure verified: app.json / icon.jpg / index.html (inline JS and CSS)');

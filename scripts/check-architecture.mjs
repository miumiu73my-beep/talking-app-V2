import ts from 'typescript';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const layers = Object.freeze({
  main: ['bootstrap'],
  bootstrap: ['bootstrap','application','ui','storage','adapters','core'],
  ui: ['ui','application','core'],
  application: ['application','core','characters','scenarios','chat','memory','llm','diagnostics'],
  ports: ['ports','core'],
  core: ['core'],
  characters: ['characters','core'],
  scenarios: ['scenarios','core'],
  chat: ['chat','core'],
  memory: ['memory','core'],
  llm: ['llm','core'],
  diagnostics: ['diagnostics','core'],
  storage: ['storage','ports','core'],
  adapters: ['adapters','ports','core'],
});
export function layer(path) {
  const parts = path.split('/');
  if (path === 'main.ts') return 'main';
  if (parts[0] === 'application' && parts[1] === 'ports') return 'ports';
  return parts.length > 1 && Object.hasOwn(layers,parts[0]) ? parts[0] : null;
}
export function permits(from,to) {
  const a=layer(from), b=layer(to);
  // Application can consume its own ports, UI must use application use cases.
  return !!a && !!b && (a==='application' && b==='ports' || layers[a].includes(b));
}
export function findImports(source, name='file.ts') {
  const tree=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true);
  const imports=[], errors=[];
  const add = node => {
    if (node && ts.isStringLiteralLike(node)) imports.push(node.text);
    else errors.push('Nonliteral import is not allowed');
  };
  const visit = node => {
    if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)){
      if(node.moduleSpecifier) add(node.moduleSpecifier);
    }else if(ts.isImportEqualsDeclaration(node)){
      errors.push('Import equals is not allowed; use ES modules');
    }else if(ts.isImportTypeNode(node)){
      if(ts.isLiteralTypeNode(node.argument)) add(node.argument.literal);
      else errors.push('Nonliteral import type');
    }else if(ts.isCallExpression(node)){
      if(node.expression.kind===ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
      if(ts.isIdentifier(node.expression)&&node.expression.text==='require') errors.push('require is not allowed');
    }
    ts.forEachChild(node,visit);
  };
  visit(tree);
  if(tree.referencedFiles.length||tree.typeReferenceDirectives.length) errors.push('Triple slash references are not allowed in application source');
  return {imports,errors};
}
function walk(dir){
  return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(resolve(dir,e.name)):e.isFile()&&/\.(?:[cm]?[jt]sx?)$/.test(e.name)?[resolve(dir,e.name)]:[]);
}
export function cycles(graph){
  const done=new Set(), active=new Set(), path=[], found=[];
  function visit(node){
    if(active.has(node)){found.push([...path.slice(path.indexOf(node)),node].join(' -> '));return;}
    if(done.has(node))return;
    active.add(node);path.push(node);
    for(const child of graph.get(node)||[])visit(child);
    path.pop();active.delete(node);done.add(node);
  }
  for(const node of graph.keys())visit(node);
  return found;
}
export function checkArchitecture(root){
  const src=resolve(root,'src'), errs=[], graph=new Map();
  const normalize=p=>relative(src,p).split(sep).join('/');
  for(const file of walk(src)){
    const from=normalize(file);
    if(!layer(from))errs.push(from+': unregistered module');
    if(!/\.tsx?$/.test(file))errs.push(from+': only TypeScript application source is allowed');
    const {imports,errors}=findImports(readFileSync(file,'utf8'),file);
    errs.push(...errors.map(e=>from+': '+e));const deps=[];graph.set(from,deps);
    for(const spec of imports){
      if(spec.endsWith('.css')){
        if((layer(from)==='main'&&spec==='./style.css')||(layer(from)==='ui'&&spec.startsWith('./')&&layer(normalize(resolve(dirname(file),spec)))==='ui'&&existsSync(resolve(dirname(file),spec))))continue;
        errs.push(from+': invalid CSS import '+spec);continue;
      }
      if(!spec.startsWith('.')){
        if(layer(from)==='adapters'&&spec==='@layla-network/sdk')continue;
        errs.push(from+': external or aliased import not permitted: '+spec);continue;
      }
      const target=resolve(dirname(file),spec), to=normalize(target);
      if(!/\.tsx?$/.test(target)||!existsSync(target)||!permits(from,to)){
        errs.push(from+': forbidden or unresolved import '+spec);continue;
      }
      deps.push(to);
    }
  }
  errs.push(...cycles(graph).map(c=>'Circular dependency: '+c));
  return errs;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const errors=checkArchitecture(fileURLToPath(new URL('../',import.meta.url)));
  if(errors.length){console.error(errors.join('\n'));process.exitCode=1;}
  else console.log('Architecture import boundaries and cycles verified');
}

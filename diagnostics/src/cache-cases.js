export const variants=[
 {id:'repeat',label:'A 同一入力'},
 {id:'append',label:'B 会話の追記'},
 {id:'loreTail',label:'C 後方ロアブック'},
 {id:'loreHead',label:'D 前方ロアブック'},
 {id:'trim',label:'E 履歴の切り詰め＋追記'},
 {id:'summary',label:'F 要約更新'}
];
export const sizes=[12,24,48];
const user=content=>({role:'user',content});
const assistant=content=>({role:'assistant',content});
const question='貸出帳面の色を漢字一文字だけで答えてください。';
const lore=value=>'補足設定：閲覧室の時計は'+value+'色。貸出帳面の色とは無関係。';
const summary=value=>'過去の要約：午前中に司書は'+value+'の棚を整理した。';
function history(i){
 return [user('第'+i+'場面。閲覧室の棚に番号札を置いた。地図と図鑑を並べ、次の来館者のために椅子を整えた。司書に確認をお願いする。'),assistant('司書は棚番号を確認し、地図と図鑑が所定の位置にあることを確かめた。貸出帳面は机の上に置いておく。')];
}
export function pair(id,size,tag){
 if(!variants.some(v=>v.id===id)||!sizes.includes(size)||typeof tag!=='string'||!tag)throw Error('invalid trial');
 const corpus=Array.from({length:size},(_,i)=>'資料'+String(i+1).padStart(3,'0')+'：架空の図書館の棚'+(i+1)+'には地図と図鑑を置く。貸出帳面は青色である。').join('\n');
 const fixed='試験識別子：'+tag+'（回答には含めない）\nあなたは架空の図書館の司書です。記録を尊重し、最後の質問に短く回答してください。\n';
 const hist=Array.from({length:8},(_,i)=>history(i+1)).flat();
 function build(changed){
   let system=fixed;
   if(id==='loreHead')system+=lore(changed?'銀':'金')+'\n';
   system+=corpus+'\n';
   if(id==='summary')system+=summary(changed?'西':'東')+'\n';
   const tail=id==='loreTail'?lore(changed?'銀':'金')+'\n':'';
   const first=[{role:'system',content:system},...hist,user(tail+question)];
   if(changed&&['append','trim'].includes(id)){
      // Continue using the expected one-character assistant response.
      // Caller flags any baseline whose observed answer is not exactly 青.
      const prior=id==='trim'?[first[0],...first.slice(3)]:first;
      return [...prior,assistant('青'),user('もう一度、'+question)];
   }
   return first;
 }
 return {baseline:build(false),changed:build(true)};
}
export function stats(messages){return {messages:messages.length,inputChars:messages.reduce((s,m)=>s+Array.from(m.content).length,0)};}
export function prefixChars(a,b){
 const serialize=m=>m.map(x=>x.role+'\n'+x.content+'\n').join('');
 const x=Array.from(serialize(a)),y=Array.from(serialize(b));
 let n=0;while(n<x.length&&n<y.length&&x[n]===y[n])n++;
 return n;
}
export function order(round){
 const shift=round%variants.length;
 return [...variants.slice(shift),...variants.slice(0,shift)].map(v=>v.id);
}
export function median(values){
 const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
 return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:null;
}
export function summarize(trials){
 return variants.map(v=>{
 const usable=trials.filter(t=>t.variant===v.id&&t.baseline?.result==='completed'&&t.changed?.result==='completed'&&t.baseline.output.trim()==='青'&&t.changed.output.trim()==='青'&&Number.isFinite(t.baseline.ttftMs)&&Number.isFinite(t.changed.ttftMs)&&t.baseline.ttftMs>0);
 return {id:v.id,label:v.label,n:usable.length,baselineMs:median(usable.map(t=>t.baseline.ttftMs)),changedMs:median(usable.map(t=>t.changed.ttftMs)),reductionPct:median(usable.map(t=>100*(1-t.changed.ttftMs/t.baseline.ttftMs)))};
 });
}

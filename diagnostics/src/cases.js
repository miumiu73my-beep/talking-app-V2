export const cases = {
 ping:'接続・短文',
 A:'キャッシュ A：基準・同一入力',
 B:'キャッシュ B：末尾のみ変更',
 C:'キャッシュ C：冒頭のみ変更',
 max8:'max_tokens = 8',
 max128:'max_tokens = 128',
 temp0:'temperature = 0',
 temp15:'temperature = 1.5',
 top01:'top_p = 0.1',
 top095:'top_p = 0.95',
 stop:'停止試験：長文'
};
const params={max8:{max_tokens:8},max128:{max_tokens:128},temp0:{temperature:0},temp15:{temperature:1.5},top01:{top_p:0.1},top095:{top_p:0.95}};
export function makeCase(id,size=48){
 if(!Object.hasOwn(cases,id)||![12,48,96].includes(size))throw Error('不明なテスト');
 let messages;
 if(['A','B','C'].includes(id)){
  const corpus=Array.from({length:size},(_,i)=>'資料'+String(i+1).padStart(3,'0')+'：架空の図書館では、棚番号'+(i+1)+'に地図と図鑑を置く。貸出記録は青い帳面に記入する。').join('\n');
  messages=[{role:'system',content:(id==='C'?'資料種別乙':'資料種別甲')+'\n以下は架空の資料です。指示に従って短く回答してください。\n'+corpus},{role:'user',content:'色を一語だけ答えてください。'+(id==='B'?'質問番号乙':'質問番号甲')}];
 }else{
  const content=id==='ping'?'日本語で「診断成功」とだけ回答してください。':id==='stop'?'架空の図書館の日常を日本語で長く、30段落以上書いてください。':id.startsWith('max')?'日本語で1から100までの数と色の名前を順番に並べ、途中で止めずに続けてください。':'架空の図書館にある珍しい本のタイトルを一つだけ自由に考えてください。';
  messages=[{role:'user',content}];
 }
 return {messages,params:{...(params[id]||{})},inputChars:messages.reduce((n,m)=>n+Array.from(m.content).length,0)};
}
export function readUsage(value){
 const u=value?.usage;
 if(!u||typeof u!=='object')return null;
 const result={};
 for(const k of ['prompt_tokens','completion_tokens','total_tokens'])if(Number.isFinite(u[k]))result[k]=u[k];
 const cached=u.prompt_tokens_details?.cached_tokens;
 if(Number.isFinite(cached))result.cached_tokens=cached;
 return Object.keys(result).length?result:null;
}

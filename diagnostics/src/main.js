import { LaylaSDK } from '@layla-network/sdk';
import { cases, makeCase, readUsage } from './cases.js';
import './style.css';
import {initCacheLab} from './cache-lab.js';
const $=id=>document.getElementById(id);
const sdk=new LaylaSDK();
const KEY='tnv2.sdkdiag.v1';
let lab=null,labLocked=false;
let logs=[], blocked=false,busy=false,active=null,engineRequest='host default / unknown',storageOK=true;
try{const saved=JSON.parse(localStorage.getItem(KEY)||'{}');logs=Array.isArray(saved.logs)?saved.logs.slice(-100):[];blocked=saved.blocked===true;$('notes').value=typeof saved.notes==='string'?saved.notes:'';}catch{storageOK=false;}
function save(){try{localStorage.setItem(KEY,JSON.stringify({logs,blocked,notes:$('notes').value}));}catch{storageOK=false;}}
function report(){return JSON.stringify({schema:'tnv2-sdk-diagnostics-v1',sdk:'7.8.1',notes:$('notes').value,localStorageAvailable:storageOK,results:logs},null,2);}
function refresh(){save();$('report').value=report();const local=$('local').checked;for(const id of ['engines','switch','reset','run'])$(id).disabled=busy||blocked||labLocked||!local;for(const id of ['dbwrite','dbread','file','export','copy'])$(id).disabled=busy||blocked||labLocked;$('stop').disabled=!active||active.stopped;$('unlock').hidden=!blocked;$('unlock').disabled=busy||labLocked;lab?.render();}
function record(test,data){logs.push({at:new Date().toISOString(),test,notes:$('notes').value,engineRequest,...data});logs=logs.slice(-100);refresh();}
function status(text){$('status').textContent=text;}
function errorText(e){return String(e?.message||e);}
function timed(fn,ms=20000){const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(),ms);return Promise.resolve().then(()=>fn(ctrl.signal)).finally(()=>clearTimeout(timer));}
async function task(name,fn){if(busy||blocked||labLocked)return;busy=true;refresh();status(name+' 実行中');try{const data=await fn();record(name,{ok:true,...data});status(data?.warning||name+' 完了');}catch(e){record(name,{ok:false,error:errorText(e)});status(name+' エラー: '+errorText(e));}finally{busy=false;refresh();}}
for(const [key,label] of Object.entries(cases)){const o=document.createElement('option');o.value=key;o.textContent=label;$('test').append(o);}
$('local').onchange=refresh;$('notes').oninput=refresh;
$('engines').onclick=()=>task('engines',async()=>{if(!$('local').checked)throw Error('ローカル確認が必要');const names=await timed(signal=>sdk.chat.getInferenceEngines({signal}));if(!Array.isArray(names)||names.some(n=>typeof n!=='string'))throw Error('一覧形式が不正');$('engine').replaceChildren(new Option('選択してください',''));for(const n of names)$('engine').add(new Option(n,n));return {names,warning:names.length===0?'保存済みエンジン0件。現在のローカルモデルで測定可能。':null};});
async function choose(name){if(!$('local').checked||!confirm('選択先がローカルエンジンであることを確認しましたか？ 推論エンジンを変更します。'))return;
 await task('setEngine',async()=>{const response=await timed(signal=>sdk.chat.setInferenceEngine(name,{signal}),60000);engineRequest=name??'host default / unknown';return {requested:name,response:response??null,verified:false};});
 $('local').checked=false;refresh();
}
$('switch').onclick=()=>{if($('engine').value)void choose($('engine').value);};$('reset').onclick=()=>void choose(null);
$('run').onclick=async()=>{if(busy||blocked||labLocked||!$('local').checked)return;
 const id=$('test').value,size=Number($('size').value),request=makeCase(id,size);busy=true;$('output').textContent='';let text='',first=null,firstReasoning=null,chunks=0,usage=null,finish=null,result='error',err=null;const start=performance.now();
 const ctrl=new AbortController();active={ctrl,stopped:false};refresh();status('生成中…');
 const timeout=setTimeout(()=>stop('timeout'),180000);
 try{
  const stream=sdk.chat.completions.stream({model:'layla',messages:request.messages,...request.params,signal:ctrl.signal});
  stream.on('chunk',chunk=>{if(active?.stopped)return;chunks++;usage=readUsage(chunk)||usage;finish=chunk?.choices?.[0]?.finish_reason??finish;});
  stream.on('reasoning',()=>{if(!active?.stopped&&firstReasoning===null)firstReasoning=performance.now()-start;});
  stream.on('content',(delta,snapshot)=>{if(active?.stopped)return;if(first===null&&(delta||snapshot))first=performance.now()-start;text=typeof snapshot==='string'?snapshot:text+String(delta||'');$('output').textContent=text;});
  stream.on('error',()=>{});
  const final=await stream.finalChatCompletion();usage=readUsage(final)||usage;finish=final?.choices?.[0]?.finish_reason??finish;text=final?.choices?.[0]?.message?.content??text;
  result=active.stopped?'abort-requested':text?'completed':'empty';
 }catch(e){err=errorText(e);result=active?.stopped?'abort-requested':'error';}
 finally{clearTimeout(timeout);const totalMs=performance.now()-start;const stopped=active?.stopped||false;if(stopped||result==='error')blocked=true;active=null;busy=false;$('output').textContent=text;record(id,{result,error:err,stopRequested:stopped,inputChars:request.inputChars,params:request.params,corpusRows:size,ttftMs:first,firstReasoningMs:firstReasoning,totalMs,chunks,outputChars:Array.from(text).length,usage,finishReason:finish,output:text.slice(0,4000)});status(blocked?'停止・エラー後はネイティブ終了未確認。Laylaを完全終了して再起動してください。':'測定完了: '+result);refresh();}
};
function stop(reason){if(!active||active.stopped)return;active.stopped=true;blocked=true;save();status('停止要求: '+reason+'（ネイティブ停止未確認）');active.ctrl.abort();refresh();}
$('stop').onclick=()=>stop('manual');
$('unlock').onclick=()=>{if(!busy&&!labLocked&&confirm('Laylaを完全に終了し、再起動したことを確認しましたか？')){blocked=false;$('local').checked=false;record('restart-confirmed',{manual:true});status('再開可能');}};
const marker='診断用 日本語・絵文字 🧪';
$('dbwrite').onclick=()=>task('sqlite-write',async()=>{const value=marker+' '+new Date().toISOString();await timed(signal=>sdk.db.executeSql('CREATE TABLE IF NOT EXISTS sdk_diag (id INTEGER PRIMARY KEY, value TEXT)',[],{signal}));await timed(signal=>sdk.db.executeSql('INSERT OR REPLACE INTO sdk_diag (id,value) VALUES (1,?)',[value],{signal}));const r=await timed(signal=>sdk.db.executeSql('SELECT value FROM sdk_diag WHERE id=1',[],{signal}));if(r.rows?.[0]?.value!==value)throw Error('保存値の不一致');return {value};});
$('dbread').onclick=()=>task('sqlite-read',async()=>{const r=await timed(signal=>sdk.db.executeSql('SELECT value FROM sdk_diag WHERE id=1',[],{signal}));const value=r.rows?.[0]?.value;if(typeof value!=='string'||!value.startsWith(marker))throw Error('保存値が見つからない');const prior=[...logs].reverse().find(x=>x.test==='sqlite-write'&&x.ok);return {value,matchesPrevious:prior?prior.value===value:null};});
function b64(s){const bytes=new TextEncoder().encode(s);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);}
$('file').onclick=()=>task('file-roundtrip',async()=>{const name='tnv2-sdk-test.txt',encoded=b64(marker);const saved=await timed(signal=>sdk.utils.saveFile(name,encoded,false,{signal}));const read=await timed(signal=>sdk.utils.readFile(name,{signal}));const payload=String(read.content_base64??'').replace(/^data:[^,]*;base64,/i,'').replace(/\s/g,'');if(payload!==encoded)throw Error('ファイルの不一致');return {saved,matched:true};});
$('export').onclick=()=>task('export',async()=>{const name='talking-novel-sdk-diagnostics-'+Date.now()+'.txt';const response=await timed(signal=>sdk.utils.saveFile(name,b64(report()),true,{signal}),60000);return {name,response:response??null,note:'OS共有先への保存完了は利用者が確認'};});
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText(report());status('コピーしました');}catch{$('report').focus();$('report').select();status('ログ欄を選択しました。手動でコピーしてください。');}};
refresh();

lab=initCacheLab({sdk,externalLocked:()=>busy||blocked,onLock:value=>{labLocked=value;refresh();},notes:()=>$('notes').value,localConfirmed:()=>$('local').checked});

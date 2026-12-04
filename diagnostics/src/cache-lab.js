import {variants,sizes,pair,stats,prefixChars,order,summarize} from './cache-cases.js';
import {readUsage} from './cases.js';
const $=id=>document.getElementById(id);
const err=e=>String(e?.message||e);
const TABLE='tnv2_cache_lab_v1';
const makeId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
export function initCacheLab({sdk,externalLocked,onLock,notes,localConfirmed}){
 let session=null,busy=false,blocked=false,ready=false,storageError='',active=null,stopRequested=false;
 const showStatus=t=>{$('lab-status').textContent=t;};
 const sql=async(q,args=[])=>{
   const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000);
   try{return await sdk.db.executeSql(q,args,{signal:ctrl.signal});}finally{clearTimeout(timer);}
 };
 function report(){
  return JSON.stringify({schema:'tnv2-cache-lab-v1',sdk:'7.8.1',sqliteError:storageError,session,summary:summarize(session?.trials||[]),notes:'TTFT includes bridge overhead; prefixChars is an estimate over role/content, not native token count. Excludes non-青 output pairs.'},null,2);
 }
 function render(){
  const disabled=!ready||busy||blocked||externalLocked()||!localConfirmed();
  $('lab-start').disabled=disabled||Boolean(storageError)||!notes().trim();
  $('lab-resume').disabled=disabled||Boolean(storageError)||!session||session.cursor>=session.plan.length;
  $('lab-stop').disabled=!busy||stopRequested;
  $('lab-restart').hidden=!blocked;$('lab-restart').disabled=busy||externalLocked();
  $('lab-reload').disabled=busy||externalLocked();
  $('lab-copy').disabled=!session;
  $('lab-export').disabled=busy||blocked||externalLocked()||!session;
  $('lab-size').disabled=busy;$('lab-rounds').disabled=busy;
  $('lab-progress').textContent=session?('完了 '+session.cursor+' / '+session.plan.length+' ペア（各2生成）'):'未測定';
  $('lab-report').value=report();
  $('lab-summary').replaceChildren();
  for(const s of summarize(session?.trials||[])){
   const row=document.createElement('tr');
   for(const value of [s.label,s.n,s.baselineMs===null?'—':(s.baselineMs/1000).toFixed(3),s.changedMs===null?'—':(s.changedMs/1000).toFixed(3),s.reductionPct===null?'—':s.reductionPct.toFixed(1)+'%']){
    const td=document.createElement('td');td.textContent=String(value);row.append(td);
   }$('lab-summary').append(row);
  }
 }
 function lock(){onLock(busy||blocked);render();}
 async function save(){
  if(!session)return;
  await sql('INSERT OR REPLACE INTO '+TABLE+' (id,payload) VALUES (1,?)',[JSON.stringify(session)]);
 }
 async function load(){
  if(busy)return;
  busy=true;lock();storageError='';
  try{
   await sql('CREATE TABLE IF NOT EXISTS '+TABLE+' (id INTEGER PRIMARY KEY,payload TEXT NOT NULL)');
   const r=await sql('SELECT payload FROM '+TABLE+' WHERE id=1');
   const raw=r.rows?.[0]?.payload;
   if(raw){
    const loaded=JSON.parse(raw);
    if(loaded.schema!==1||!Array.isArray(loaded.plan)||!Array.isArray(loaded.trials)||!Number.isInteger(loaded.cursor)||loaded.cursor<0||loaded.cursor>loaded.plan.length)throw Error('保存データ形式が不正');
    session=loaded;
    blocked=Boolean(session.inFlight||session.requiresRestart);
    if(blocked)showStatus('未完了の生成を検出。Laylaを完全終了・再起動した後、確認ボタンを押してください。中断ペアは最初から再測定します。');
    else showStatus('SQLiteから診断結果を復元しました。');
   }else{session=null;blocked=false;showStatus('SQLite診断保存の準備完了。');}
   ready=true;
  }catch(e){storageError=err(e);ready=false;showStatus('SQLiteを利用できません：'+storageError+'。再読込してください。');}
  finally{busy=false;lock();}
 }
 async function generate(messages){
  let text='',first=null,reasoning=null,chunks=0,usage=null,finish=null,error=null,result='error';
  const ctrl=new AbortController(),state={ctrl,stopped:false};active=state;
  const start=performance.now(),timer=setTimeout(()=>requestStop('timeout'),180000);
  try{
   const stream=sdk.chat.completions.stream({model:'layla',messages,signal:ctrl.signal});
   stream.on('chunk',c=>{if(state.stopped)return;chunks++;usage=readUsage(c)||usage;finish=c?.choices?.[0]?.finish_reason??finish;});
   stream.on('reasoning',()=>{if(!state.stopped&&reasoning===null)reasoning=performance.now()-start;});
   stream.on('content',(delta,snapshot)=>{if(state.stopped)return;if(first===null&&(delta||snapshot))first=performance.now()-start;text=typeof snapshot==='string'?snapshot:text+String(delta||'');$('lab-output').textContent=text;});
   stream.on('error',()=>{});
   const final=await stream.finalChatCompletion();usage=readUsage(final)||usage;finish=final?.choices?.[0]?.finish_reason??finish;text=final?.choices?.[0]?.message?.content??text;
   result=state.stopped?'abort-requested':text?'completed':'empty';
  }catch(e){error=err(e);result=state.stopped?'abort-requested':'error';}
  finally{clearTimeout(timer);active=null;}
  const totalMs=performance.now()-start;
  return {...stats(messages),ttftMs:first,firstReasoningMs:reasoning,totalMs,chunks,outputChars:Array.from(text).length,output:text.slice(0,4000),usage,finishReason:finish,result,error,stopRequested:state.stopped};
 }
 function requestStop(reason){
  stopRequested=true;
  if(active&&!active.stopped){active.stopped=true;blocked=true;active.ctrl.abort();}
  showStatus('停止要求：'+reason+'。生成中に停止した場合はLaylaの完全終了・再起動が必要です。');render();
 }
 async function run(){
  if(busy||blocked||!ready||storageError||externalLocked()||!localConfirmed()||!session)return;
  busy=true;stopRequested=false;lock();
  try{
   while(session.cursor<session.plan.length&&!stopRequested){
    const job=session.plan[session.cursor],tag=session.id+'-'+session.cursor+'-'+makeId();
    const req=pair(job.variant,session.size,tag);
    const trial={variant:job.variant,round:job.round,tag,startedAt:new Date().toISOString(),prefixChars:prefixChars(req.baseline,req.changed),baseline:null,changed:null};
    session.inFlight={cursor:session.cursor,trial};await save();
    if(stopRequested){session.inFlight=null;await save();break;}
    showStatus('ペア '+(session.cursor+1)+'/'+session.plan.length+' 基準：'+job.variant);
    $('lab-output').textContent='';
    trial.baseline=await generate(req.baseline);
    // No SQLite bridge request between successful baseline and changed generation.
    if(!stopRequested&&trial.baseline.result==='completed'){
     showStatus('ペア '+(session.cursor+1)+'/'+session.plan.length+' 変更後：'+job.variant);
     $('lab-output').textContent='';
     trial.changed=await generate(req.changed);
    }
    const bad=[trial.baseline,trial.changed].some(x=>x&&x.result!=='completed');
    if(bad||blocked){
      blocked=true;session.requiresRestart=true;session.interrupted=trial;session.inFlight=null;await save();break;
    }
    if(!trial.changed){
      session.interrupted=trial;session.inFlight=null;await save();break;
    }
    session.trials.push(trial);session.cursor++;session.inFlight=null;session.interrupted=null;await save();render();
    // Yield the UI between pairs; the next pair has an independent prefix tag.
    await new Promise(r=>setTimeout(r,100));
   }
   showStatus(blocked?'ネイティブ停止未確認。Laylaを完全終了・再起動してください。':session.cursor===session.plan.length?'全ペア完了。TXT出力してください。':'一時停止。続きから再開できます。');
  }catch(e){storageError=err(e);blocked=Boolean(session.inFlight)||blocked;showStatus('保存または実行エラー：'+storageError+'。再読込前にログをコピーしてください。');}
  finally{busy=false;lock();}
 }
 $('lab-start').onclick=async()=>{
  if(!ready||busy||blocked||externalLocked()||!localConfirmed()||storageError||!notes().trim())return;
  if(session&&!confirm('現在のSQLite診断結果を新規測定で置き換えます。必要なら先にTXTを保存してください。続けますか？'))return;
  const size=Number($('lab-size').value),rounds=Number($('lab-rounds').value);
  if(!sizes.includes(size)||![1,3,5].includes(rounds))return;
  session={schema:1,id:makeId(),createdAt:new Date().toISOString(),notes:notes().trim(),size,rounds,plan:Array.from({length:rounds},(_,round)=>order(round).map(variant=>({round:round+1,variant}))).flat(),cursor:0,trials:[],inFlight:null,requiresRestart:false};
  await run();
 };
 $('lab-resume').onclick=()=>{if(session&&confirm('前回と同じ端末・モデル・Layla設定で再開しますか？'))void run();};
 $('lab-stop').onclick=()=>requestStop('manual');
 $('lab-reload').onclick=()=>{if(!busy&&!externalLocked())void load();};
 $('lab-restart').onclick=async()=>{
  if(!blocked||busy||externalLocked()||!confirm('Laylaを完全終了し、再起動しましたか？'))return;
  busy=true;lock();
  try{
   if(session){session.interrupted=session.inFlight?.trial??session.interrupted??null;session.inFlight=null;session.requiresRestart=false;await save();}
   blocked=false;showStatus('再開可能。同じペアを基準から測り直します。');
  }catch(e){blocked=true;storageError=err(e);showStatus('保存エラー：'+storageError);}
  finally{busy=false;lock();}
 };
 $('lab-copy').onclick=async()=>{try{await navigator.clipboard.writeText(report());showStatus('コピーしました。');}catch{$('lab-report').focus();$('lab-report').select();showStatus('手動でコピーしてください。');}};
 $('lab-export').onclick=async()=>{
  if(busy||blocked||externalLocked()||!session)return;
  busy=true;lock();
  try{
   const bytes=new TextEncoder().encode(report());let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
   const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),60000);
   try{const r=await sdk.utils.saveFile('talking-novel-cache-lab-'+session.id+'.txt',btoa(s),true,{signal:ctrl.signal});showStatus(r?.success===false?'ファイル保存失敗。コピー欄を利用してください。':'共有先への保存完了を確認してください。');}finally{clearTimeout(timer);}
  }catch(e){showStatus('TXT出力エラー：'+err(e)+'。コピー欄を利用してください。');}
  finally{busy=false;lock();}
 };
 render();void load();return {render};
}

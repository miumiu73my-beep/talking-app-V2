import { comparisonChecks, comparisonCue } from './memo-comparison.ts';
import { checkExcerpt } from './excerpt-check.ts';
import { isExcerpt, memoChecks, isMemoComparison } from './memo-fixture.ts';
import { isSettingsStage } from './settings-fixture.ts';
import { privateMarker, seedCount } from './daily-fixture.ts';
import type { Generation } from '../core/domain/conversation.ts';
import { resolvedCount, harborFixture } from './harbor-fixture.ts';
import { ChatGeneration, normalOptions } from './chat-generation.ts';
import { Chat } from './chat.ts';
import { Generate } from './generate.ts';
import type { ComparisonRuns, HarborRun } from './comparison-runs.ts';
import type { LlmPort } from './ports/llm.ts';
import type { Saves } from './saves.ts';
import { previousChatStop } from '../core/domain/stop.ts';
import { chatEvaluation, reviewContext } from './chat-evaluation.ts';
import { checkCandidate } from '../llm/chat-candidate.ts';

export function longStage(room: HarborRun) {
  const stage = room.normal.integration?.stage;
  return isExcerpt(stage) || stage === 'history' || stage === 'batch' || stage === 'memory' || isMemoComparison(stage);
}

export function automaticTurn(room:HarborRun,index:number) {
  return isSettingsStage(room.normal.integration?.stage) || longStage(room) || index >= 5;
}

export function measuredMessages(room: HarborRun) {
  return room.data.messages.slice(longStage(room) ? seedCount : 0);
}

// Include public synthetic inputs only as evidence. They never become measured trials.
function pastInputs(room: HarborRun,index:number) {
  const earlier = room.inputs.slice(0,index);
  if (!longStage(room)) return earlier;
  return room.data.messages.slice(0,seedCount).flatMap(m=>
    m.origin === 'user' && m.composition && m.composition.mode !== 'thought'
      ? [{ id:m.id, ...m.composition, body:m.display[0]!.text }] : []).concat(earlier);
}

export function evaluateTrial(room: HarborRun,index:number,g:Generation,legacy=false) {
  const scene = { ...harborFixture, snapshot:room.data.rooms[0]!.snapshot, inputs:room.inputs };
  return chatEvaluation(scene,room.inputs[index]!,g.raw,g.stop?.kept ?? g.raw,pastInputs(room,index),legacy);
}

export function progressOf(room: HarborRun) {
  const done = resolvedCount(room.data);
  const input = room.inputs[done];
  const message = measuredMessages(room).filter(m => m.origin === 'user')[done];
  const last = message && room.data.generations.filter(g =>
    g.turn?.inputs.some(link => link.messageId === message.id)).pop();
  return { done, input, message, last };
}

export function assessment(room: HarborRun, index: number, id: string) {
  const g = room.data.generations.find(row => row.id === id)!;
  return checkTrial(room,index,g);
}

function checkTrial(room: HarborRun,index:number,g:Generation) {
  const context = reviewContext(room.inputs[index]!,pastInputs(room,index),g.stop?.version === previousChatStop);
  const visible = context.evidence.map(i=>i.body);
  return checkCandidate(room.data.rooms[0]!.snapshot, g.audit?.restored ?? g.stop?.kept ?? g.raw,
    g.state === 'completed' && g.nativeEnd === 'confirmed', visible, 3, context);
}

export const reasons = {
  control: '操作権違反', suspect: '代筆疑い', language: '言語混入', pace: '反復・進行の警告',
  kind: '種類不一致', format: '形式不正', speaker: '話者不明', incomplete: '応答未完了',
};

export type TrialVersion = 'A-5-3' | 'D-4' | 'E-4' | 'F-1' | 'F-2' | 'F-2 AB' | 'F-3';
export class HarborTrial {
  private readonly runs: ComparisonRuns;
  private readonly llm: LlmPort;
  private pausing = false;
  private active = false;
  private version:TrialVersion = 'A-5-3';
  get activeVersion() { return this.active ? this.version : null; }
  get running() { return this.active; }
  constructor(runs: ComparisonRuns, llm: LlmPort) { this.runs = runs; this.llm = llm; }
  pause() { this.pausing = true; }

  async play(id: string | undefined, update: (id: string) => void, decision?: { id: string; action: 'retry' }) {
    return this.start('A-5-3',id,update,decision);
  }

  playExcerpt(id:string | undefined, update:(id:string)=>void) {
    return this.start('F-3',id,update);
  }

  playComparison(id:string | undefined, update:(id:string)=>void) {
    return this.start('F-2 AB',id,update);
  }

  playMemory(id:string | undefined, update:(id:string)=>void) {
    return this.start('F-2',id,update);
  }

  playBatch(id:string | undefined, update:(id:string)=>void) {
    return this.start('F-1',id,update);
  }

  playDaily(id:string | undefined, update:(id:string)=>void) {
    return this.start('D-4',id,update);
  }

  playSettings(id:string | undefined, update:(id:string)=>void) {
    return this.start('E-4',id,update);
  }

  private async start(version:TrialVersion,id:string | undefined,update:(id:string)=>void,decision?: {id:string; action:'retry'}) {
    if (this.active || this.llm.connection() !== 'layla-bridge') throw new Error('実行中またはLayla未接続です。');
    this.active = true;
    this.version = version;
    const excerpt = version==='F-3';
    const compare = version==='F-2 AB';
    const memory = excerpt || version === 'F-2' || compare;
    const batch = version === 'F-1';
    const paired = version === 'D-4' || version === 'E-4';
    const settings = version === 'E-4';
    this.pausing = false;
    try {
      const key = id ?? await (memory ? this.runs.createMemoTrial(compare,excerpt) : batch ? this.runs.createBatchTrial() : paired ? this.runs.createDaily(settings) : this.runs.createHarbor());
      const stages = excerpt ? this.runs.excerptPair(key) : memory ? this.runs.memoRooms(key,compare) : paired ? this.runs.dailyPair(key,settings) : [this.runs.harbor(key)];
      update(key);
      for (const stage of stages) {
        const meta = stage.normal.integration;
        if (memory !== (excerpt ? isExcerpt(meta?.stage) : compare ? isMemoComparison(meta?.stage) : meta?.stage==='memory') || (paired || batch || memory) !== !!meta || batch !== (meta?.stage === 'batch')) {
          throw new Error('試験形式が違います。');
        }
        if (!progressOf(stage).input) continue;
        await this.runs.playHarbor(stage.roomId, async (saves, room) => {
          room.normal.reason = '';
          try {
            await this.execute(saves, room, () => update(key), decision);
          } catch (error) {
            if (saves.state !== 'saved') throw error;
            room.normal.reason = error instanceof Error ? error.message : '試験を中断しました。';
          }
        });
        if (progressOf(this.runs.harbor(stage.roomId)).input) break;
      }
    } finally { this.active = false; }
  }

  private async execute(saves: Saves, room: HarborRun, update: (id: string) => void,
    decision?: { id: string; action: 'retry' }) {
    const scope = { roomId: room.roomId, branchId: room.branchId };
    const chat = new Chat(saves);
    const engine = new Generate(this.llm, saves, { report: ({ generation, timing }) => {
      const { sentAt, firstTextAt, endedAt } = timing;
      const elapsed = (end: number | null) => sentAt === null || end === null ? null : Math.max(0, Math.round(end - sentAt));
      room.normal.timings.push({ id: generation.id, ttftMs: elapsed(firstTextAt), totalMs: elapsed(endedAt) });
      const meta = room.normal.integration;
      if (meta && generation.nativeEnd === 'confirmed') {
        const index = resolvedCount(room.data);
        const { version,control,suspect,requiredSpeaker,continued,obeyed,questions } = evaluateTrial(room,index,generation);
        const { warning,blocked } = checkTrial(room,index,generation);
        meta.original.push({id:generation.id,version,control,suspect,requiredSpeaker,continued,obeyed,questions,warning,blocked});
      }
    } });
    const compare=this.version==='F-2 AB';
    const cue=compare ? comparisonCue(room) : null;
    if (compare && !cue) throw new Error('宛先または確認済みメモの検査に失敗しました。');
    const excerpt = this.version==='F-3';
    const enabled = excerpt && room.normal.integration?.stage==='excerptOn';
    const batch = excerpt || this.version === 'F-1' || this.version === 'F-2' || compare;
    const gen = new ChatGeneration(engine, saves, { ...normalOptions, excerpt:enabled, ...(cue && {trialCue:cue.content}), historyMode:batch ? 'batch' : 'minimal' });
    if (gen.thoughtPolicy(scope) !== 'P2') throw new Error('心の声の送信条件が一致しません。');
    gen.setContextLength(room.normal.context);
    while (true) {
      const { done, input, message, last } = progressOf(room);
      if (!input) return;
      if (this.pausing) { room.normal.reason = '手動中断（保存済み）'; return; }
      const automatic = automaticTurn(room,done);
      gen.setAutoAccept(scope, automatic);
      const target = message?.id ?? crypto.randomUUID();
      if (!message) await chat.confirm({ ...scope, id: target, text: input.body, mode: input.mode, actorId: input.actorId });
      if (decision && decision.id !== last?.id) throw new Error('確認対象が変わりました。');
      const retry = decision?.action === 'retry';
      // A crash can leave a saved input, a prepared request, or a completed but unresolved candidate.
      const existing = last && !retry && last.state !== 'pending';
      if (batch && !existing) {
        const {request,budget} = gen.preview(scope);
        if (request.some(m=>m.content.includes(privateMarker))) throw new Error('心の声の送信除外検査に失敗しました。');
        if (excerpt) checkExcerpt(room,request,budget.usage,enabled);
        if (this.version==='F-2' || compare) {
          const checks = compare ? comparisonChecks(room,request,budget.usage,budget.extraOmitted) :
            memoChecks(room,request,budget.usage);
          const failed = Object.keys(checks).filter(key=>!checks[key as keyof typeof checks]);
          if (failed.length) throw new Error('固定メモの送信前検査で中断　'+failed.join('、'));
        }
        const {batchOmitted,extraOmitted,events} = budget;
        room.normal.windowStats = [...room.normal.windowStats!.filter(s=>s.messageId!==target),
          {messageId:target,batchOmitted,extraOmitted,events}];
      }
      // Only an explicit resume after an interrupted attempt can skip it.
      // Never retry an input that may have reached the SDK.
      const candidate = existing ? last : await gen.run(scope, true, target, retry ? last?.id : undefined);
      // A protected first line can leave an empty candidate. The SDK has
      // finished, so log the failed attempt and keep the original input.
      if (room.normal.integration && candidate.state !== 'completed' && ((candidate.nativeEnd === 'confirmed' && !candidate.stop?.sdkErrorAt) ||
          (existing && candidate.nativeEnd !== 'unknown'))) {
        await gen.discard(scope,candidate.id);
        update(room.roomId);
        continue;
      }
      if (candidate.state !== 'completed' || candidate.nativeEnd !== 'confirmed') {
        room.normal.reason = '応答未完了　' + (candidate.error ?? candidate.state);
        return;
      }
      const check = gen.review(scope, candidate.id);
      if (check.blocked) {
        await gen.discard(scope, candidate.id);
      } else if (check.warning) {
        // Only this isolated trial can confirm advisory warnings automatically.
        // Saves.resolveRoleplay still enforces every hard rejection.
        (room.normal.fallback ??= []).push(candidate.id);
        await gen.accept(scope, candidate.id, undefined, true);
      } else if (!automatic) await gen.accept(scope, candidate.id);
      else if (existing) await gen.tryAutoAccept(scope, candidate.id);
      if (progressOf(room).done !== done + 1) throw new Error('試行結果の保存を確認できません。');
      decision = undefined;
      update(room.roomId);
    }
  }
}

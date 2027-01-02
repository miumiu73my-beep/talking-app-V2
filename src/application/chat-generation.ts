export { trialPrompt, concisePrompt } from '../llm/natural-dialogue.ts';
import type { ChatPrompt } from '../core/domain/catalog.ts';
import { trialPrompt } from '../llm/natural-dialogue.ts';
import type { DialoguePrompt } from '../llm/natural-dialogue.ts';
import { currentStop, chatStop } from '../core/domain/stop.ts';
import type { StopVersion } from '../core/domain/stop.ts';
import { replyTarget } from '../llm/turn-stop.ts';
import { recordMeta, touch } from './catalog-record.ts';
import { initialQuality, presetInstructions } from '../llm/quality-preset.ts';
import type { QualitySettings } from '../llm/quality-preset.ts';
export { customFields } from '../llm/quality-preset.ts';
import { currentInput } from '../llm/roleplay-input.ts';
import type { InputVersion } from '../llm/roleplay-input.ts';
import { outputFormat } from '../llm/roleplay-output.ts';
import { checkCandidate } from '../llm/chat-candidate.ts';
import type { HistoryMode } from '../llm/context-budget.ts';
import { budgetMessage, selectHistory, contextSize, defaultContext } from '../llm/context-budget.ts';
import { prefix } from '../diagnostics/metrics.ts';
import { planTurn } from '../chat/turns.ts';
import { excerptLimit } from '../memory/excerpt.ts';
import type { PromptMode } from '../llm/roleplay-prompt.ts';
import { buildRoleplay, fixedRoleplay } from '../llm/roleplay-prompt.ts';
import { assembleRequest } from '../llm/request.ts';
import type { ConversationScope } from './chat.ts';
import type { Generate } from './generate.ts';
import type { Saves } from './saves.ts';

import type { ThoughtPolicy } from '../core/domain/thought-policy.ts';

type GenerationOptions = { excerpt?:boolean; trialCue?:string; historyMode?: HistoryMode; thoughtPolicy?: ThoughtPolicy; promptVersion?: DialoguePrompt; defaultMode?: PromptMode; inputVersion?: InputVersion; stopVersion?: StopVersion };

export const normalOptions = { excerpt:false, defaultMode: 'natural', promptVersion: trialPrompt, stopVersion: chatStop } as const;

export class ChatGeneration {
  private readonly thoughtPolicies = new Map<string, ThoughtPolicy>();
  thoughtPolicy(scope: ConversationScope): ThoughtPolicy {
    this.syncEpoch();
    return this.thoughtPolicies.get(scope.roomId) ?? this.saves.roomRecord(scope.roomId)?.defaultThought ?? this.options.thoughtPolicy ?? 'P1';
  }
  setThoughtPolicy(scope: ConversationScope, policy: ThoughtPolicy) {
    this.syncEpoch();
    this.thoughtPolicies.set(scope.roomId, policy);
  }
  private readonly modes = new Map<string, PromptMode>();
  mode(scope: ConversationScope): PromptMode { this.syncEpoch(); return this.modes.get(scope.roomId) ?? this.options.defaultMode ?? 'number'; }
  setMode(scope: ConversationScope, mode: PromptMode) {
    this.syncEpoch();
    this.modes.set(scope.roomId, mode);
    this.fixed.delete(scope.roomId);
  }
  private readonly qualities = new Map<string, QualitySettings>();
  private readonly prompts = new Map<string, ChatPrompt>();
  promptVersion(scope: ConversationScope) {
    this.syncEpoch();
    return this.prompts.get(scope.roomId) ?? this.options.promptVersion ?? trialPrompt;
  }

  // Interactive choices are written immediately. Trials use the in-memory setters only.
  async saveChoice(scope: ConversationScope, choice: { autoAccept: boolean } | { promptVersion: ChatPrompt }) {
    this.syncEpoch();
    const room = this.saves.roomRecord(scope.roomId);
    if (!room) throw new Error('ルームが見つかりません。');
    const prior = this.saves.generationOptions();
    const saved = prior?.rooms.find(row => row.roomId === scope.roomId);
    const base = saved ?? { roomId: scope.roomId, format: this.options.defaultMode ?? 'number',
      quality: initialQuality(room.snapshot.scenario) };
    this.stageOptions({ ...base, ...choice }, prior?.context ?? defaultContext);
    if ('autoAccept' in choice) this.setAutoAccept(scope, choice.autoAccept);
    else {
      this.prompts.set(scope.roomId, choice.promptVersion);
      this.fixed.delete(scope.roomId);
    }
    await this.saves.flush();
  }

  private readonly auto = new Map<string, boolean>();
  private local = false;
  get authorized() { this.syncEpoch(); return this.connected && this.local; }
  authorize(value: boolean) {
    this.syncEpoch();
    this.local = value && this.connected && !this.blocked;
  }
  hasPolicy(scope: ConversationScope) { this.syncEpoch(); return this.auto.has(scope.roomId); }

  async saveOptions(scope: ConversationScope) {
    this.syncEpoch();
    const promptVersion = this.prompts.get(scope.roomId);
    this.stageOptions({ roomId: scope.roomId, format: this.mode(scope), quality: this.quality(scope),
      thoughtPolicy: this.thoughtPolicy(scope),
      ...(this.hasPolicy(scope) ? { autoAccept: this.autoAccept(scope) } : {}),
      ...(promptVersion ? { promptVersion } : {}) }, this.limit);
    await this.saves.flush();
  }

  private stageOptions(options: NonNullable<ReturnType<Saves['generationOptions']>>['rooms'][number], context: number) {
    const now = new Date().toISOString();
    this.saves.edit(data => {
      const prior = data.preferences.find(row => !row.deletedAt);
      const rooms = prior?.generation?.rooms.filter(row => row.roomId !== options.roomId) ?? [];
      rooms.push(options);
      const generation = { context, rooms };
      if (prior) Object.assign(prior, { generation, updatedAt: touch(prior.updatedAt, now) });
      else data.preferences.push({ ...recordMeta(crypto.randomUUID(), now), appearance: 'system', replyLength: 'standard', generation });
    });
  }
  private limit = defaultContext;
  private epoch = -1;
  private readonly fixed = new Map<string, ReturnType<typeof fixedRoleplay>>();
  private readonly engine: Generate;
  private readonly saves: Saves;
  private readonly options: GenerationOptions;
  constructor(engine: Generate, saves: Saves, options: GenerationOptions = {}) {
    this.engine = engine;
    this.saves = saves;
    this.options = { ...options };
  }
  get connected() {
    const available = this.engine.connection === 'layla-bridge';
    if (!available) this.local = false;
    return available;
  }
  get mock() { return this.engine.connection === 'mock'; }
  get version() { return this.saves.dataVersion; }
  get running() { return this.engine.running; }
  get blocked() { return this.saves.nativeEndUnknown; }
  get state() { return this.saves.state; }
  subscribe(listener: () => void) { return this.engine.subscribe(listener); }

  live(scope: ConversationScope) { return this.engine.live(scope.roomId, scope.branchId); }
  noteRender(scope: ConversationScope, id: string) { this.engine.noteRender(scope.roomId, scope.branchId, id); }
  stop(scope: ConversationScope) { if (this.live(scope)) this.engine.stop(); }

  private turnPlan(scope: ConversationScope, retryId?: string) {
    const { messages, attempts } = this.saves.roleplayContext(scope);
    const tail = messages[messages.length - 1];
    return planTurn(messages, attempts, scope.branchId, tail?.id ?? '', retryId, this.thoughtPolicy(scope), this.saves.publicFixture);
  }

  offer(scope: ConversationScope, retryId?: string) {
    const plan = this.turnPlan(scope, retryId);
    return { targetId: plan.targetId, count: plan.inputs.length };
  }

  prepare(scope: ConversationScope, retryId?: string) {
    const room = this.saves.roomRecord(scope.roomId);
    if (!room) throw new Error('ルームが見つかりません。');
    const plan = this.turnPlan(scope, retryId);
    this.syncEpoch();
    let fixed = this.fixed.get(scope.roomId);
    if (!fixed) {
      fixed = fixedRoleplay(room.snapshot, 'headings', this.mode(scope), this.promptVersion(scope));
      if (this.fixed.size >= 8) {
        const oldest = this.fixed.keys().next().value;
        if (oldest !== undefined) this.fixed.delete(oldest);
      }
      this.fixed.set(scope.roomId, fixed);
    }
    // Cache only room settings. Resolve branch-specific memories again for each request and retry.
    const section = this.saves.memoSection(scope);
    if (section) fixed = { ...fixed, memory:section };
    const { variable, reserve } = presetInstructions(room.snapshot.scenario, this.qualities.get(scope.roomId) ?? initialQuality(room.snapshot.scenario));
    if (this.options.trialCue) variable.push({role:'user',content:this.options.trialCue});
    const version = this.options.inputVersion ?? (this.mode(scope) === 'natural' ? currentInput : 'R11');
    const build = (start: number) => buildRoleplay(room.snapshot, plan.history.slice(start), plan.inputs, variable, fixed, version);
    let full = build(0);
    const mode = this.options.historyMode ?? 'batch';
    let budget = selectHistory(fixed,full.parts,plan.historyEnds,this.limit,reserve,mode,this.options.excerpt ? excerptLimit : 0);
    if (budget.excerptRoom) {
      // Choose from cleaned-up turns only, so the text stays fixed until the next cleanup.
      const turns = plan.historyEnds.slice(0,budget.batchOmitted).map((end,i)=>plan.historyIds.slice(plan.historyEnds[i-1] ?? 0,end));
      const excerpt = this.saves.excerpt(scope,turns,budget.excerptRoom);
      if (excerpt) {
        fixed = { ...fixed, excerpt };
        full = build(0);
        const { batchOmitted, extraOmitted, events, excerptRoom } = budget;
        budget = { ...selectHistory(fixed,full.parts,plan.historyEnds,this.limit,reserve,mode,0,budget.usage.omitted), batchOmitted, extraOmitted, events, excerptRoom };
      }
    }
    // Rebuild input links against the exact request, including grouped inputs and P2 null links.
    const wire = budget.usage.omittedMessages ? build(budget.usage.omittedMessages) : full;
    const stop = this.mode(scope) === 'natural' ? {
      version: this.options.stopVersion ?? currentStop,
      target: replyTarget(room.snapshot, this.quality(scope), plan.inputs),
      wait: plan.inputs.some(({ message }) => message.composition?.mode === 'direction' &&
        message.display.some(part => /(?:返事|返答|判断|選択|合図|反応)を待/u.test(part.text))),
    } : undefined;
    return { ...wire, privacyExcluded:plan.privacyExcluded, stop, targetId: plan.targetId, budget };
  }

  private syncEpoch() {
    if (this.epoch !== this.saves.restoreVersion) {
      this.epoch = this.saves.restoreVersion;
      this.fixed.clear();
      this.modes.clear();
      this.thoughtPolicies.clear();
      this.auto.clear();
      this.prompts.clear();
      this.qualities.clear();
      this.local = false;
      const options = this.saves.generationOptions();
      this.limit = options?.context ?? defaultContext;
      for (const row of options?.rooms ?? []) {
        if (row.autoAccept !== undefined) this.auto.set(row.roomId, row.autoAccept);
        if (row.promptVersion) this.prompts.set(row.roomId, row.promptVersion);
        if (row.thoughtPolicy) this.thoughtPolicies.set(row.roomId, row.thoughtPolicy);
        this.modes.set(row.roomId, row.format);
        this.qualities.set(row.roomId, row.quality);
      }
    }
  }

  quality(scope: ConversationScope) {
    this.syncEpoch();
    const room = this.saves.roomRecord(scope.roomId);
    if (!room) throw new Error('ルームが見つかりません。');
    return structuredClone(this.qualities.get(scope.roomId) ?? initialQuality(room.snapshot.scenario));
  }

  setQuality(scope: ConversationScope, value: QualitySettings) {
    this.syncEpoch();
    this.qualities.set(scope.roomId, structuredClone(value));
  }

  get contextLength() { this.syncEpoch(); return this.limit; }
  setContextLength(value: number) { this.syncEpoch(); this.limit = contextSize(value); }

  preview(scope: ConversationScope) {
    const plan = this.prepare(scope);
    const request = assembleRequest(plan.parts);
    const prior = this.saves.priorRequest(scope.roomId, scope.branchId);
    return { request, privacyExcluded:plan.privacyExcluded, count: plan.links.length, budget: plan.budget, prefix: prior ? prefix(prior, request) : null,
      variableAt: plan.parts.variable.length ? plan.parts.fixed.length + plan.parts.confirmed.length + 1 : null };
  }

  async run(scope: ConversationScope, localConfirmed: boolean, expectedTarget: string, retryId?: string, timeout = 180_000) {
    if (!this.connected || !localConfirmed) throw new Error('Layla本体でローカル推論を選んだことを確認してください。');
    if (this.running || this.blocked) throw new Error('生成中、または前回の推論終了が未確認です。');
    const began = performance.now();
    const plan = this.prepare(scope, retryId);
    const promptBuildMs = performance.now() - began;
    if (plan.targetId !== expectedTarget) throw new Error('保存済み入力が変わりました。送信対象を確認してください。');
    if (plan.budget.reason) throw new Error(budgetMessage(plan.budget.reason));
    const automatic = this.autoAccept(scope);
    const candidate = await this.engine.start({ ...scope, id: crypto.randomUUID(), timeoutMs: timeout, localConfirmed,
      thoughtPolicy: this.thoughtPolicy(scope), comparison: { variant: this.mode(scope), preset: this.quality(scope).preset },
      ...(plan.stop ? { stop: plan.stop } : {}), usage:plan.budget.usage, format: outputFormat(this.mode(scope)), links: plan.links, prompt: plan.parts, promptBuildMs, ...(retryId === undefined ? {} : { retryId }) });
    if (candidate.nativeEnd === 'unknown' || candidate.state === 'failed') this.local = false;
    if (automatic && candidate.state === 'completed') await this.tryAutoAccept(scope, candidate.id);
    return candidate;
  }

  async tryAutoAccept(scope: ConversationScope, id: string) {
    if (!this.autoAccept(scope)) return;
    const assessment = this.review(scope, id);
    if (!assessment.blocked && !assessment.warning) await this.accept(scope, id);
  }

  autoAccept(scope: ConversationScope) { this.syncEpoch(); return this.auto.get(scope.roomId) ?? false; }
  setAutoAccept(scope: ConversationScope, value: boolean) {
    this.syncEpoch();
    this.auto.set(scope.roomId, value);
  }

  review(scope: ConversationScope, id: string, revised?: string) {
    const { item, userText, context } = this.saves.roleplayCandidate(scope, id);
    const room = this.saves.roomRecord(scope.roomId);
    if (!room || !item.turn) throw new Error('この候補の解析形式には対応していません。');
    const complete = item.state === 'completed' && item.nativeEnd === 'confirmed';
    return checkCandidate(room.snapshot, revised ?? item.audit?.restored ?? item.stop?.kept ?? item.raw, complete, userText, item.turn.format, context);
  }

  async accept(scope: ConversationScope, id: string, revised?: string, confirmedWarning = false) {
    await this.saves.resolveRoleplay(scope, id, { revised, confirmedWarning });
  }

  discard(scope: ConversationScope, id: string) {
    return this.saves.resolveRoleplay(scope, id);
  }

  async runMock(scope: ConversationScope, timeout = 15_000) {
    if (!this.mock) throw new Error('ロールプレイ生成は未接続です。');
    return this.engine.start({ ...scope, id: crypto.randomUUID(), timeoutMs: timeout, localConfirmed: false,
      prompt: { fixed: [], confirmed: [], variable: [], input: { role: 'user', content: '開発用の合成ストリーミング試験' } } });
  }
}

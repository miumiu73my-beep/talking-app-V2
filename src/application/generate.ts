import { analyzeSource, prepareCandidate, checkCandidate } from '../llm/chat-candidate.ts';
import { chatStop, previousChatStop } from '../core/domain/stop.ts';
import { StopMonitor } from './stop-monitor.ts';
import type { StopOptions } from './stop-monitor.ts';
import type { Comparison } from '../diagnostics/metrics.ts';
import { assessParsed, assessRoleplay, speakerAnalysis } from '../llm/control-validation.ts';
import { OutputParser } from '../llm/roleplay-output.ts';
import type { LlmPort, StreamResult } from './ports/llm.ts';
import type { Saves } from './saves.ts';
import { assembleRequest } from '../llm/request.ts';
import type { PromptParts } from '../llm/request.ts';
import type { ThoughtPolicy } from '../core/domain/thought-policy.ts';
import { planTurn } from '../chat/turns.ts';
import type { ContextUsage, Generation, RoleplayTurn } from '../core/domain/conversation.ts';

export class GenerationSaveError extends Error {
  constructor(phase: 'before-send' | 'result') {
    super(phase === 'before-send' ? '送信前の保存に失敗しました。推論は開始していません。' :
      '受信結果の保存に失敗しました。原文を保持しているため保存を再試行できます。');
  }
}

type Outcome = 'completed' | 'stopped' | 'timeout' | 'error';
export type GenerationReport = {
  r11Trace?: Generation['stop'];
  outcome: Outcome; generation: Generation; comparison?: Comparison;
  timing: { sentAt: number | null; firstEventAt: number | null; firstTextAt: number | null; endedAt: number };
  prior: readonly Generation['request'][number][] | undefined;
  sdkFinish?: StreamResult['sdkFinish'];
  exactTokens: StreamResult['exactTokens'];
  promptBuildMs?: number;
  parserMs?: number;
  renderUpdates?: number;
};

export type LiveGeneration = { id: string; roomId: string; branchId: string; raw: string;
  preview?: ReturnType<OutputParser['preview']>;
  structured?: number; phase: 'preparing' | 'waiting' | 'streaming' | 'draining' | 'stopping' | 'saving' };
type Active = LiveGeneration & { parser: OutputParser | undefined; parserMs: number; renderUpdates: number; cancel: (reason: 'stopped' | 'timeout') => void; stopReason: 'stopped' | 'timeout' | null };
type Start = { usage?: ContextUsage; thoughtPolicy?: ThoughtPolicy; id: string; roomId: string; branchId: string; prompt: PromptParts; localConfirmed: boolean; timeoutMs: number;
  comparison?: Pick<Comparison, 'variant' | 'preset'>;
  stop?: StopOptions; format?: RoleplayTurn['format']; links?: RoleplayTurn['inputs']; retryId?: string; promptBuildMs?: number };
type Events = { traceR11?: boolean; clock?: () => number; date?: () => string; report?: (report: GenerationReport) => void };

export class Generate {
  private active: Active | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly port: LlmPort;
  private readonly saves: Saves;
  private readonly clock: () => number;
  private readonly date: () => string;
  private readonly traceR11: boolean;
  private readonly report: Events['report'];

  constructor(port: LlmPort, saves: Saves, events: Events = {}) {
    this.port = port;
    this.saves = saves;
    this.clock = events.clock ?? (() => performance.now());
    this.date = events.date ?? (() => new Date().toISOString());
    this.report = events.report;
    this.traceR11 = !!events.traceR11;
  }

  get running() { return this.active !== null; }
  get activeText(): string | null { return this.active?.raw ?? null; }
  get connection() { return this.port.connection(); }
  stop(): void { if (this.active?.phase !== 'saving') this.active?.cancel('stopped'); }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  live(roomId: string, branchId: string): LiveGeneration | null {
    const active = this.active;
    if (!active || active.roomId !== roomId || active.branchId !== branchId) return null;
    const { id, raw, phase } = active;
    return { id, roomId, branchId, raw, phase, ...(active.parser ? { structured: active.parser.view().segments, preview: active.parser.preview() } : {}) };
  }

  noteRender(roomId: string, branchId: string, id: string): void {
    if (this.active?.id === id && this.active.roomId === roomId && this.active.branchId === branchId) this.active.renderUpdates++;
  }

  private publish() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* A presentation listener cannot interrupt generation. */ }
    }
  }

  async hostRestarted(): Promise<void> {
    if (this.active) throw new Error('Generation is active');
    const release = this.saves.beginGeneration();
    try {
      const now = this.date();
      this.saves.edit(data => {
        for (const generation of data.generations) {
          if (generation.nativeEnd !== 'unknown') continue;
          generation.nativeEnd = 'host-restarted';
          if (generation.state === 'pending' || generation.state === 'streaming') generation.state = 'interrupted';
          generation.updatedAt = now;
        }
      });
      await this.saves.flush();
    } finally {
      release();
    }
  }

  async start(input: Start): Promise<Generation> {
    if (this.active) throw new Error('Generation is already active');
    if (this.connection === 'unavailable') throw new Error('Layla is unavailable');
    if (this.connection === 'layla-bridge' && !input.localConfirmed) throw new Error('Confirm local Layla inference before sending');
    if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 2_147_483_647) {
      throw new Error('Invalid generation timeout');
    }
    if (this.saves.nativeEndUnknown) {
      throw new Error('Native inference end is unconfirmed. Restart Layla before continuing');
    }
    const prior = this.saves.priorRequest(input.roomId, input.branchId);
    const request = assembleRequest(input.prompt);
    let basis: string[] = [];
    let historyIds:string[] | undefined;
    if (input.links) {
      const { messages, attempts } = this.saves.roleplayContext(input);
      const last = input.links[input.links.length - 1];
      const plan = planTurn(messages, attempts, input.branchId, last?.messageId ?? '', input.retryId, input.thoughtPolicy, this.saves.publicFixture);
      if (input.usage) {
        const start = input.usage.omittedMessages;
        historyIds = plan.historyIds.slice(start);
        if (historyIds.length!==input.usage.sentMessages || plan.history.slice(start).some((row,i)=>
            request[i+1]?.role!==row.role || request[i+1]?.content!==row.content))
          throw new Error('送信履歴の由来が一致しません。');
      }
      basis = messages.map(message => message.id);
      if (plan.inputs.length !== input.links.length || plan.inputs.some(({ message, prior, omit }, index) => {
        const link = input.links?.[index];
        return link?.messageId !== message.id || (link.requestIndex === null ? !omit :
          omit || (prior && request[link.requestIndex]?.content !== prior.content));
      })) throw new Error('入力一覧が変わりました。送信内容を確認してください。');
    }
    const time = this.date();
    const generation: Generation = {
      id: input.id, roomId: input.roomId, branchId: input.branchId,
      createdAt: time, updatedAt: time, deletedAt: null, state: 'streaming',
      nativeEnd: 'unknown', raw: '', error: null, request,
      ...(input.links ? { state: 'pending' as const, nativeEnd: 'not-started' as const,
        turn: { ...(historyIds && {historyIds}), ...(input.usage ? { usage:input.usage } : {}), inputs: structuredClone(input.links), basis, dispatch: 'prepared' as const, resolution: 'open' as const,
          acceptedId: null, format: input.format ?? 1 } } : {}),
    };
    const snapshot = input.links ? this.saves.roomRecord(input.roomId)?.snapshot : undefined;
    const monitor = snapshot && input.stop ? new StopMonitor(snapshot, input.stop, this.date) : null;
    // Passive comparison telemetry only. Never use this monitor to process the R11 stream.
    const trace = monitor ?? (snapshot && this.traceR11
      ? new StopMonitor(snapshot, { version: 'R11', wait: false, target: null }, this.date) : null);
    let sdkEndAt: string | null = null;
    let shown = '';
    const controller = new AbortController();
    let notifyStop: (reason: 'stopped' | 'timeout') => void = () => {};
    const stopped = new Promise<'stopped' | 'timeout'>(resolve => { notifyStop = resolve; });
    const active: Active = {
      id: input.id, roomId: input.roomId, branchId: input.branchId, phase: 'preparing', raw: '', stopReason: null,
      parser: snapshot ? new OutputParser(snapshot, input.format) : undefined, parserMs: 0, renderUpdates: 0,
      cancel: reason => {
        if (active.stopReason !== null) return;
        if (trace && active.phase !== 'preparing') trace.abortAt = this.date();
        active.stopReason = reason;
        active.phase = 'stopping';
        this.publish();
        notifyStop(reason);
        controller.abort();
      },
    };
    const preview = (value: string) => {
      if (!active.parser || !snapshot || value === shown) return;
      const now = performance.now();
      if (!value.startsWith(shown)) {
        active.parser = new OutputParser(snapshot, input.format);
        shown = '';
      }
      active.parser.append(value.slice(shown.length));
      shown = value;
      active.parserMs += performance.now() - now;
    };
    const release = this.saves.beginGeneration();
    this.active = active;
    this.publish();
    try {
      this.saves.stageGeneration(generation);
      // Persist the crash/restart gate before handing the request to the bridge.
      try { await this.saves.flush(); }
      catch (error) {
        if (!generation.turn) throw error;
        throw new GenerationSaveError('before-send');
      }
      let sentAt: number | null = null;
      let firstEventAt: number | null = null;
      let firstTextAt: number | null = null;
      let outcome: Outcome = active.stopReason ?? 'error';
      let result: StreamResult | undefined;
      if (generation.turn && active.stopReason === null) {
        generation.turn.dispatch = 'attempted';
        generation.state = 'streaming';
        generation.nativeEnd = 'unknown';
        try { await this.persistResult(generation); }
        catch {
          // This WebView knows the bridge call was never reached. Keep the repair behind
          // the pending CAS write. A crash before that repair still leaves the durable gate.
          generation.state = 'failed';
          generation.nativeEnd = 'not-started';
          generation.error = 'before-send-save';
          this.saves.stageGeneration(generation);
          throw new GenerationSaveError('before-send');
        }
      }
      const stale = generation.turn && !this.saves.generationContextMatches(input, generation.turn.basis);
      if (active.stopReason === null && !stale) {
        sentAt = this.clock();
        active.phase = 'waiting';
        this.publish();
        const timer = setTimeout(() => active.cancel('timeout'), input.timeoutMs);
        try {
          const completion = this.port.stream(request, event => {
            if (this.active !== active || active.stopReason !== null) return;
            if (event.type === 'sdk-error') {
              if (trace) trace.sdkErrorAt = this.date();
              return;
            }
            firstEventAt ??= this.clock();
            if (event.type === 'content' && event.delta) {
              firstTextAt ??= this.clock();
              active.raw += event.delta;
              preview(monitor?.observe(active.raw, event.requestStop) ?? active.raw);
              active.phase = monitor?.decided ? 'draining' : 'streaming';
              this.publish();
            }
          }, controller.signal);
          const response = await Promise.race([completion, stopped]);
          if (active.stopReason !== null) outcome = active.stopReason;
          else if (typeof response === 'string') outcome = response;
          else {
            result = response;
            if (response.content && firstTextAt === null) firstTextAt = this.clock();
            if (trace && response.terminal === 'confirmed') sdkEndAt = this.date();
            // A final snapshot is not a new delta. Never lose streamed text to a shorter
            // cancellation snapshot or invent a suffix from a conflicting snapshot.
            const conflict = monitor && !response.content.startsWith(active.raw) && !active.raw.startsWith(response.content);
            if (!monitor || response.content.startsWith(active.raw)) active.raw = response.content;
            const kept = monitor?.observe(active.raw, undefined, true) ?? active.raw;
            preview(kept);
            outcome = !conflict && response.terminal === 'confirmed' && !response.incomplete && kept.trim() ? 'completed' : 'error';
          }
        } catch {
          outcome = active.stopReason ?? 'error';
        } finally {
          clearTimeout(timer);
        }
      }
      if (sentAt === null && active.stopReason !== null) outcome = active.stopReason;
      if (active.parser) {
        const now = performance.now();
        active.parser.finish(outcome === 'completed');
        active.parserMs += performance.now() - now;
      }
      active.phase = 'saving';
      this.publish();
      const endedAt = this.clock();
      generation.raw = active.raw;
      if (monitor) generation.stop = monitor.finish(active.raw, outcome, result, sdkEndAt);
      generation.nativeEnd = sentAt === null ? 'not-started' : result?.terminal ?? 'unknown';
      generation.state = outcome === 'completed' ? 'completed' : outcome === 'stopped' ? 'stopped' : 'failed';
      if (generation.turn && result?.terminal === 'confirmed') generation.turn.dispatch = 'responded';
      generation.error = outcome === 'timeout' ? 'timeout' : outcome === 'error' ? stale ? 'context-changed' : 'generation-error' : null;
      generation.updatedAt = this.date();
      try {
        let comparison: Comparison | undefined;
        if (input.comparison && snapshot && active.parser && outcome === 'completed') {
          const { userText, current, context } = this.saves.roleplayCandidate(input, generation.id);
          if (generation.stop?.version === chatStop || generation.stop?.version === previousChatStop) {
            generation.audit = prepareCandidate(snapshot, generation.stop.kept, generation.raw, current);
          }
          const result = generation.audit ? checkCandidate(snapshot, generation.audit.restored, true, userText, 3, context)
            : assessParsed(snapshot, active.parser.finish(true), userText, input.format ?? 1);
          if (generation.stop && input.format === 3) {
            // The streaming preview can be a shortened prefix. Score the received original separately.
            generation.speakerAnalysis = generation.audit ? analyzeSource(snapshot,generation.raw,userText,context).analysis : speakerAnalysis(generation.stop.kept === generation.raw ? result :
              assessRoleplay(snapshot, generation.raw, true, userText, 3));
          }
          const kinds = new Set(result.issues.map(issue => issue.kind));
          const ambiguous = result.recoveredLines.length > 0 || kinds.has('format') || kinds.has('speaker');
          comparison = { ...input.comparison,
            identified: ambiguous ? false : result.items.some(row => row.part.speakerId !== null) ? true : null,
            validFormat: generation.audit && generation.speakerAnalysis ? generation.speakerAnalysis.strictFormat : !ambiguous && !kinds.has('kind'), violation: kinds.has('control') || !!generation.audit?.violations,
            suspected: kinds.has('suspect'), clean: !result.blocked && !result.warning };
        }
        this.report?.({ outcome, prior, ...(comparison ? { comparison } : {}), generation: structuredClone(generation),
          ...(!monitor && trace ? { r11Trace: trace.finish(active.raw, outcome, result, sdkEndAt) } : {}),
          timing: { sentAt, firstEventAt, firstTextAt, endedAt }, exactTokens: result?.exactTokens, sdkFinish: result?.sdkFinish,
          ...(input.promptBuildMs !== undefined ? { promptBuildMs: input.promptBuildMs } : {}),
          ...(active.parser ? { parserMs: active.parserMs, renderUpdates: active.renderUpdates } : {}) });
      } catch { /* An observer failure must not prevent saving the candidate. */ }
      try { await this.persistResult(generation); }
      catch (error) {
        if (!generation.turn) throw error;
        throw new GenerationSaveError('result');
      }
      return generation;
    } finally {
      this.active = null;
      release();
      this.publish();
    }
  }

  private async persistResult(generation: Generation) {
    this.saves.stageGeneration(generation);
    await this.saves.flush();
  }
}

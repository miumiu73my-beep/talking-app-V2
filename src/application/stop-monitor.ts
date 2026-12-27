import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { chatStop, previousChatStop, focusStop } from '../core/domain/stop.ts';
import type { StopRecord, StopVersion } from '../core/domain/stop.ts';
import { TurnStop } from '../llm/turn-stop.ts';
import type { StreamResult } from './ports/llm.ts';

export type StopOptions = { version: StopVersion; target: number | null; wait: boolean };

export class StopMonitor {
  private readonly policy: TurnStop | null;
  private readonly version: StopVersion;
  private readonly date: () => string;
  private decidedAt: string | null = null;
  private requestedAt: string | null = null;
  private requestOffset = 0;
  abortAt: string | null = null;
  sdkErrorAt: string | null = null;
  get decided() { return this.decidedAt !== null; }

  constructor(snapshot: RoomSnapshot, options: StopOptions, date: () => string) {
    this.version = options.version;
    const chat = options.version === chatStop || options.version === previousChatStop;
    this.policy = options.version === 'R11' ? null : new TurnStop(snapshot, options.target, options.wait, options.version === focusStop || chat, chat, options.version === chatStop);
    this.date = date;
  }

  observe(raw: string, requestStop?: () => boolean, final = false) {
    const cut = this.policy?.scan(raw, final);
    if (!cut) return raw;
    if (!this.decidedAt) {
      this.decidedAt = this.date();
      if (!final && requestStop) {
        const time = this.date();
        try {
          if (requestStop()) {
            this.requestedAt = time;
            this.requestOffset = raw.length; // exclude overshoot in the triggering chunk
          }
        } catch { /* Keep draining the stream. No confirmed request. */ }
      }
    }
    return raw.slice(0, cut.end);
  }

  finish(raw: string, outcome: 'completed' | 'stopped' | 'timeout' | 'error', result: StreamResult | undefined,
    sdkEndAt: string | null): StopRecord {
    const kept = this.observe(raw, undefined, true);
    const decision = this.policy?.cut?.reason ?? null;
    const applied = this.requestedAt || kept !== raw;
    const completedReason = applied && decision ? decision : 'sdk';
    const reason = outcome === 'completed' ? completedReason : outcome === 'stopped' ? 'manual' : outcome;
    return { version: this.version, reason, decision, decidedAt: this.decidedAt, requestedAt: this.requestedAt,
      abortAt: this.abortAt, sdkEndAt, sdkErrorAt: this.sdkErrorAt, sdkFinish: result?.sdkFinish ?? null,
      response: this.requestedAt ? sdkEndAt ? 'end' : this.sdkErrorAt ? 'error' : 'unconfirmed' : 'not-requested',
      kept, receivedChars: Array.from(raw).length, keptChars: Array.from(kept).length, omitted: raw.slice(kept.length),
      afterRequest: this.requestedAt ? raw.slice(this.requestOffset) : '' };
  }
}

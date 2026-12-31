import type { Generation, LlmMessage, Message } from './conversation.ts';
import { neutralContinuation, visibleToModel } from './thought-policy.ts';

export function sentInputRecords(attempts: readonly Generation[]) {
  const records = new Map<string, LlmMessage | null>();
  for (const candidate of attempts) {
    if (!candidate.turn || candidate.turn.dispatch === 'prepared' || candidate.nativeEnd === 'not-started' || candidate.deletedAt) continue;
    for (const link of candidate.turn.inputs) {
      if (link.requestIndex === null) {
        if (!records.has(link.messageId)) records.set(link.messageId, null);
        continue;
      }
      const wire = candidate.request[link.requestIndex];
      if (wire && !records.has(link.messageId)) records.set(link.messageId, wire);
    }
  }
  return records;
}

// Resolve in branch order. A reply is public only if every actual dependency
// has already been established as public. basis also contains omitted turns.
export function publicHistory(messages:readonly Message[], attempts:readonly Generation[],
  fixture?:ReadonlyMap<string,{content:string; trialId?:string}>) {
  const byId = new Map(messages.map(m=>[m.id,m]));
  const generations = new Map(attempts.map(g=>[g.id,g]));
  const sent = sentInputRecords(attempts);
  const safe = new Set<string>();
  const wire = (m:Message) => m.sent ?? sent.get(m.id);
  function publicReply(m:Message) {
    const synthetic = !m.generationId && m.sent ? fixture?.get(m.id) : undefined;
    if (synthetic && synthetic.content!==m.sent?.content) return false;
    const id = m.generationId ?? synthetic?.trialId;
    if (!id) return !!synthetic;
    const g = generations.get(id);
    const turn = g?.turn;
    if (!g || g.deletedAt || !turn || (synthetic ? g.state!=='completed' || g.stop?.kept!==synthetic.content :
        turn.resolution!=='accepted' || turn.acceptedId!==m.id) ||
        g.request[0]?.role!=='system') return false;
    for (const link of turn.inputs) {
      const input = byId.get(link.messageId);
      if (!input || input.deletedAt) return false;
      if (link.requestIndex!==null && !safe.has(input.id) &&
          g.request[link.requestIndex]?.content!==neutralContinuation) return false;
    }
    if (turn.historyIds) return turn.historyIds.every((id,i)=>{
      const row = byId.get(id);
      const actual = row && wire(row);
      const expected = g.request[i+1];
      return safe.has(id) && !!actual && expected?.role===actual.role && expected.content===actual.content;
    });
    // Older D-3+ records have a measured history length but no history IDs.
    // Require each wire row to have only safe possible origins on this timeline.
    // Pre-measurement records are unknown, never infer privacy from a keyword.
    if (!turn.usage) return false;
    const known = new Map<string,boolean>();
    for (const id of turn.basis) {
      const row = byId.get(id);
      if (!row) return false;
      const actual = wire(row);
      if (!actual) continue;
      const key = actual.role + ':' + actual.content;
      known.set(key,safe.has(id) && known.get(key)!==false);
    }
    const count = turn.usage.sentMessages;
    return count < g.request.length && g.request.slice(1,1+count).every(r=>known.get(r.role+':'+r.content));
  }
  for (const m of messages) {
    if (m.deletedAt || m.origin==='legacy') continue;
    if (m.origin==='ai' ? publicReply(m) : visibleToModel(m,'P2')) safe.add(m.id);
  }
  return safe;
}

import type { ContextUsage, LlmMessage } from '../core/domain/conversation.ts';
import { excerptHeading } from '../memory/excerpt.ts';
import { fixedRoleplay } from '../llm/roleplay-prompt.ts';
import { normalOptions } from './chat-generation.ts';
import type { HarborRun } from './comparison-runs.ts';
import { privateMarker, seedCount } from './daily-fixture.ts';
import { evidence, excerptRoom } from './memo-fixture.ts';

export function sentExcerpt(request:readonly LlmMessage[] | null) {
  const fixed = request?.[0]?.content ?? '';
  const at = fixed.indexOf('\n\n'+excerptHeading);
  return at<0 ? '' : fixed.slice(at+2);
}

export function checkExcerpt(room:HarborRun, request:LlmMessage[], usage:ContextUsage, enabled:boolean) {
  const seed = excerptRoom().data;
  const expected = fixedRoleplay(seed.rooms[0]!.snapshot,'headings','natural',normalOptions.promptVersion);
  const fixed = Object.values(expected).filter(Boolean).join('\n\n');
  const excerpt = enabled ? [excerptHeading,...evidence.map(s=>'・藍「'+s+'」')].join('\n') : '';
  // Check the original seed separately. Later answers may legitimately refer to these facts.
  const intact = seed.messages.every((m,i)=>{
    const actual = room.data.messages[i];
    return actual?.origin===m.origin && actual.display[0]?.text===m.display[0]?.text &&
      actual.sent?.content===m.sent?.content;
  });
  const retained = request.slice(1,1+Math.max(0,seedCount-1-usage.omittedMessages));
  if (!intact || room.data.memories.length || usage.omittedMessages<6 ||
      request[0]?.role!=='system' || request[0].content!==fixed+(excerpt?'\n\n'+excerpt:'') ||
      retained.some(m=>evidence.some(body=>m.content.includes(body))) ||
      request.some(m=>m.content.includes(privateMarker)) || usage.after+usage.reserve>usage.limit)
    throw new Error('F-3 送信前検査に失敗しました。合成履歴・抜粋3文・心の声・予算を確認してください。');
}

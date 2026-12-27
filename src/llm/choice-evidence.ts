import { normalizeLabel } from '../core/domain/speaker-codes.ts';

// Only public user messages, ordered by the generation's confirmed branch basis.
export type Evidence = { actorId: string | null; body: string };
const route = /(?:道順|道|経路|ルート|通り|街道|坂|橋|通路|コース)$/u;
const topic = (value: string) => route.test(value) ? '道' : value;
const undecided = /(?:選んで(?:い)?(?:ない|ません)|決めて(?:い)?(?:ない|ません)|未定|未決定|白紙に戻|撤回|取り消|迷って|考え直)/u;
const decided = /^(?:今日(?:は)?|今度は|今回は|やっぱり|私は|僕は|俺は)*([^「」『』、,。!?]{1,48}?)(?:を選(?:んだ|びます|びました)|に決め(?:た|ます|ました)|にします)(?:ね|よ)?$/u;
const ambiguous = /(?:という|つもり|なら|たら|もし|場合|だと|として|例えば|仮に|心の中|内心|[がは]|さん|[「」『』"])/u;

export function choices(inputs: readonly Evidence[]) {
  const byActor = new Map<string | null, Map<string,string>>();
  for (const { actorId, body } of inputs) {
    const facts = byActor.get(actorId) ?? new Map<string,string>();
    byActor.set(actorId, facts);
    for (const sentence of normalizeLabel(body).split(/[。!\n]/u)) {
      if (undecided.test(sentence)) facts.clear();
      const clauses = sentence.split(/[、,]/u);
      const match = decided.exec(clauses.pop()!.trim());
      if (!match || clauses.some(c => /(?:なら|たら|もし|仮に|さん|[「『"]|(?:は|が)$)/u.test(c) && !/^(?:今日|今回|私|僕|俺)は$/u.test(c)) ||
          ambiguous.test(match[1]!)) continue;
      const value = match[1]!.trim();
      if (value) facts.set(topic(value), value);
    }
  }
  return byActor;
}

// An unattributed route declaration can be a premature decision, but cannot
// establish a protected speaker. It is always an advisory issue.
export function assumedRoute(text: string, facts: ReadonlyMap<string,string> | undefined) {
  const declared = /(?:^|[、,])(?:道順|ルート|経路|道)(?:は|が)(?:もう|すでに)?(?:決まりました|決定済み|決まった|決まり|確定しました)(?:ね|よ|ですね)?$/u.test(text);
  if (declared) return !facts?.has('道');
  const choice = /(?:^|[、,])(?:道順は|ルートは)?([^、,]{1,32}(?:道|経路|ルート|通り|橋))で(?:決まり|決定|確定)(?:だ|です|だね|ですね|しましたね)?$/u.exec(text);
  return !!choice && facts?.get('道') !== choice[1];
}

const delegation = /^(?:.{0,24}?(?:を|に))?(?:選んで|決めて)(?:ください|下さい|くれたら|くれるなら|いい|もいい|ほしい|くれますか|は(?:どう|いかが))|^(?:どちら|どれ|どの道|何)を(?:選ぶかは|選んでも|選びますか|決めるかは)|^(?:選ぶ|決める)(?:なら|としたら|のは|かは|こと(?:です|だ)|のがいい)|^(?:選んだ|決めた)(?:ら|なら|場合|とすれば|としたら)/u;
const additional = /足を踏み出|歩き始め|走り出|立ち上が|進んだ|そう決めた|出発し|到着し|歩き出|移動し|向かった|進み始め|頷い|うなずい|微笑|答えた|感じた|思った|安心し|決心し|承諾し|喜ん|不安にな|言った|[「『]/u;

// Return undefined for unrelated predicates so the ordinary action / feeling checks still run.
export function choiceWarning(predicate: string, facts: ReadonlyMap<string,string> | undefined) {
  if (/^(?:.{0,24}を)?(?:選んだ|決めた)(?:ら|なら|場合|とすれば|としたら)[、,]/u.test(predicate) &&
      !/(?:した|いた|った|んだ|えた|んでいる)$/u.test(predicate)) return false;
  if (additional.test(predicate)) return true;
  if (/(?:道|経路|ルート)(?:にした|にしました|で決めた|を進むことにした)(?:ね|よ)?$/u.test(predicate)) {
    const value = predicate.replace(/(?:にした|にしました|で決めた|を進むことにした)(?:ね|よ)?$/u,'');
    return facts?.get('道') !== value;
  }
  if (delegation.test(predicate) || /^(?:まだ)?(?:道順?|ルート|経路)?(?:を|は)?(?:選んで|決めて)(?:い)?(?:ない|ません)(?:ね|よ)?$/u.test(predicate)) return false;
  if (/(?:を選んだ|に決めた)(?:ら|なら|場合|とすれば|としたら)|(?:を選ぶ|にする)(?:なら|のはどう|としたら)|(?:を選び|にし)ませんか$/u.test(predicate)) return false;
  if (/(?:選択|決定|決断)(?:し|済み)|選び(?:ました|ます)|決めました/u.test(predicate) && !/を選びました|に決めました/u.test(predicate)) return true;
  const reference = /^(?:選んだ|選んでくれた|決めてくれた|決めた|指定した|お選びになった)(.+)$/u.exec(predicate);
  const declaration = /^(.{1,48}?)(?:を選んだ|を選びました|に決めた|に決めました)(?:ね|よ|のですね|んですね)?$/u.exec(predicate);
  if (!reference && !declaration) return undefined;
  if (!facts) return true;
  if (declaration) return facts.get(topic(declaration[1]!)) !== declaration[1];
  const rest = reference![1]!;
  for (const value of facts.values()) {
    const labels = route.test(value) ? [value,'道','道順','経路','ルート'] : [value];
    for (const label of labels) {
      if (!rest.startsWith(label)) continue;
      const suffix = rest.slice(label.length);
      if (/^(?:です|だ|ですね|だね|でしたね|ですよね)?$/u.test(suffix)) return false;
      if (/^(?:は|が|も)(?:確かに|とても|なかなか|やはり)?(?:安全|安心|近い|短い|遠い|よさ|良さ|危険|静か|険し|歩きやす)(?:そう|そうだ|そうです|そうだね|そうですね|だね|ですね|です|だ|ね|よ)?$/u.test(suffix)) return false;
      if (suffix.startsWith('は' + value) && /^(?:です|だ|ですね|だね|ですよね)?$/u.test(suffix.slice(value.length+1))) return false;
    }
  }
  return true;
}

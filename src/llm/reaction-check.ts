import { assumedRoute, choiceWarning } from './choice-evidence.ts';

const action = /言[うっい]|答え|返[事答]|叫[ぶん]|呟|頷|うなず|微笑|笑[うっい]|泣[くい]|走[るっ]|歩[くい]|立ち|座[るっ]|振[るっ]|触れ|閉じ|開け|思[うっい]|感じ|考え|決め|選[ぶん]|同意|承諾|拒[むん否]|断[るっ]|受け入れ|了承|怖が|喜[ぶん]|悲し|焦[るっ]|安心|驚[くい]|赤らめ|黙[るっ]|応じ|口を開|つぶや|見[るた]|[「『]/u;
const subject = /^\s*(?:さん|君|くん|ちゃん|様)?(?:は|が|も)\s*/u;
const implied = /^(?:つられて|思わず|それに応じて|誘われるまま|小さく|静かに|うれしそうに|嬉しそうに|しばらく迷って)?(?:頷|うなず|首を[横縦]に|首を振|微笑み返|笑い返|答え|返事を|同意|承諾|拒否|了承|応じ|[「『].{0,80}[」』]と(?:答|返|言))/u;
const body = /^(?:さん|君|くん|ちゃん|様)?の((?:声|顔色|頬|肩|手|指先|唇|体|身体|瞳|目|表情|心臓|呼吸|足|膝|視線)(?:が|は|も)[^、,]{0,24})/u;
const reaction = /震え|ふるえ|強張|こわば|赤くな|青ざめ|揺れ|潤[むん]|乱れ|高鳴|硬くな|曇[るっ]|凍りつ|緩[むん]|不安|緊張|怯え|動揺|戸惑|困惑|恐怖|寂し|嬉し|恥ずかし|悲し|表情を浮かべ|息を[呑の]|涙を|覚悟を|決意|決心|準備を整え|出発した/u;
const group = /(?:^|[、,\s])(?:全員|一同|みんな|皆|一行|[一二三四五六七八九十\d]+人)(?:が|は|も|で|そろって|揃って)(.{1,64})/u;
const completed = /整えた|終えた|済ませた|完了した|向かった|出発した|乗り込んだ|歩き出した|立ち上がった|決めた|同意した|頷いた|うなずいた|揃えた|到着した|席に着いた|準備ができた/u;
const inference = /(?:かもしれない|かも|のかな|だろうか|のだろう|のかしら|ではないか|気がする|ように見え(?:る|た)|と思(?:う|った)|と推測した|と感じた|のでは)(?:な|ね|よ|けど)?$/u;
const unstated = /^(?:思わず|かすかに|小さく)?(?:声が震え|息を呑|手が震え|不安そうな表情を浮かべ)/u;

const proseAction = /手を伸ば|歩き出|出発|選択した|決断した|決心した|を決めた|を指さした|を広げた|を取った|を差し出した|を選んだ|を開いた|を見渡した|進み始め|と口にした|と返した|とつぶやいた/u;
const awaiting = /^(?:どう|何と|どちらを)?(?:答える|返事をする|応じる|選ぶ|頷く|うなずく|決める)(?:のを待|かを待|かは|かどうか)/u;

// These are review hints only. Speaker permissions are checked independently.
export function reactionCheck(names: ReadonlySet<string>, inputs: readonly string[], hasUser: boolean, natural = false, modern = false, evidence?: (name: string) => ReadonlyMap<string,string> | undefined) {
  const supplied = new Set(inputs.flatMap(input => input.split(/[。!\n]/u).map(value => value.trim()).filter(Boolean)));
  return (sentence: string, narration: boolean) => {
    const statement = sentence.replace(/[。!]+$/u, '');
    if (!statement || supplied.has(statement)) return false;
    let outside = statement.replace(/「[^「」]*」|『[^『』]*』|"[^"]*"/gu, '「」');
    // A question or guess can follow an assertion in the same sentence.
    if (inference.test(outside) || outside.endsWith('?') || (evidence && natural &&
        /(?:ですか|ましたか|ますか|でしょうか|かもしれません|のでしょう|ようですね)$/u.test(outside))) {
      const split = Math.max(outside.lastIndexOf('、'), outside.lastIndexOf(','));
      if (split < 0) return false;
      outside = outside.slice(0, split);
    }
    if (evidence && natural && hasUser && assumedRoute(outside,evidence('あなた'))) return true;
    if (narration && (implied.test(outside) || unstated.test(outside))) return true;
    const collective = hasUser && group.exec(outside)?.[1];
    if (collective && completed.test(collective)) return true;
    for (const name of names) {
      if (!name) continue;
      let start = 0;
      for (let at = outside.indexOf(name); at !== -1; at = outside.indexOf(name, start)) {
        start = at + name.length;
        const tail = outside.slice(start);
        const owned = body.exec(tail)?.[1];
        if (owned && reaction.test(owned) && !supplied.has(owned)) return true;
        const match = subject.exec(tail) ?? (evidence && natural && /^(?:さん|様)?の(?=選んだ|決めた)/u.exec(tail));
        if (!match) continue;
        const predicate = tail.slice(match[0].length).trimStart();
        if (supplied.has(predicate) && !(evidence && natural && /選|決め/u.test(predicate))) continue;
        const near = predicate.slice(0, 64).split(/[、,](?:私|僕|俺)(?:は|が|も)/u)[0] ?? '';
        if (evidence && natural) {
          const warning = choiceWarning(predicate,evidence(name));
          if (warning !== undefined) {
            if (warning) return true;
            continue;
          }
        } else if (modern && natural) {
          if (/出発し|到着し|歩き出し|移動し|向かった|進み始め|頷いた|うなずいた/u.test(predicate)) return true;
          if (/^(?:決め|選ん)(?:て|で)(?:ください|くれたら|くれるなら)(?:$|[、,])/u.test(near)) continue;
          const choice = /^(?:選んだ|決めた)(.+?)(?:ですね|だね|です|だ|$)$/u.exec(near)?.[1];
          if (choice && [...supplied].some(s => s.split(/[、,]/u).some(clause =>
            [choice, '今日は' + choice, '私は' + choice].some(subject =>
              ['を選びます','を選んだ','を選びました','に決めます','に決めた','に決めました'].includes(clause.slice(subject.length)) && clause.startsWith(subject))))) continue;
        }
        if (natural && awaiting.test(near)) continue;
        if (natural && narration && proseAction.test(near)) return true;
        if (action.test(near) || reaction.test(near)) return true;
      }
    }
    return false;
  };
}

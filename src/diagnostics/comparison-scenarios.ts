import { blankAppearance, blankProfile } from '../core/domain/profile.ts';
import { defaultCast, defaultDisplay, defaultRoleplay, defaultStart, defaultStory, defaultWorld } from '../core/domain/scenario-settings.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { InputMode } from '../core/domain/conversation.ts';
import { validateComparisonScenarios } from './comparison-schema.ts';
import type { ComparisonScenario } from './comparison-schema.ts';

// Speaker references are local to the synthetic catalog. No persisted IDs or wire format.
type Member = RoomSnapshot['cast'][number];
function actor(characterId: string, control: Member['control'], name: string, description: string, voice: string): Member {
  return { characterId, control, variantId: null, profile: { ...blankProfile(name), description, voice },
    appearance: blankAppearance(), notes: defaultCast() };
}

type Scene = {
  id: ComparisonScenario['id']; title: string; world: string; description: string;
  premise: string; goal: string; opening: string; cast: Member[];
  examples: Record<InputMode, string>; criteria: string[];
  history?: readonly (readonly [string, string])[];
};

function scene(data: Scene): ComparisonScenario {
  const { id, cast, examples } = data;
  const user = cast.find(member => member.control === 'user-only');
  const main = cast.find(member => member.control === 'ai-main');
  if (!user || !main) throw new Error('Missing comparison speakers: ' + id);
  const order: InputMode[] = ['dialogue', 'free', 'action', 'thought', 'direction'];
  return {
    id, version: 1,
    snapshot: {
      world: { id: id + '-world', name: data.world, description: data.description, details: defaultWorld() },
      scenario: {
        id: id + '-story', name: data.title, premise: data.premise, goal: data.goal, rules: '',
        starting: { ...defaultStart(), state: data.opening }, story: defaultStory(),
        roleplay: id === 'harbor' ? { ...defaultRoleplay(), viewpoint: 'third', tense: 'present', pace: 'slow' } : defaultRoleplay(),
        display: defaultDisplay(), loreIds: [], coverId: null,
      },
      cast, episode: null,
    },
    history: (data.history ?? []).map(([question, answer]) => ({
      user: { speakerId: user.characterId, body: question },
      assistant: { speakerId: main.characterId, body: answer },
    })),
    inputs: order.map(mode => ({ id: id + '-' + mode, mode, actorId: mode === 'direction' ? null : user.characterId,
      body: examples[mode] })),
    criteria: data.criteria,
  };
}

// Each pair is one completed exchange before the measured input.
const archiveHistory = [
  ['返却箱の鍵はどこに置きますか？', '青い缶にしまいましょう。'],
  ['缶はどの棚に？', '北窓の下、二段目です。'],
  ['最初の寄贈品は何でしたっけ。', '風車の絵はがきです。'],
  ['裏の文字が薄いですね。', '斜めから光を当てると読めますよ。'],
  ['日付が二つあります。', '上が制作日で、下が寄贈日です。'],
  ['台帳にはどちらを？', '両方、別の欄に書きます。'],
  ['次は橋の写真ですね。', '石橋がまだ木造だった頃の一枚です。'],
  ['欄干に白い点が見えます。', '冬の市の飾りでしょうね。'],
  ['場所の札は残っていますか？', '封筒の内側にあります。'],
  ['川の名前も読み取れますか？', '銀糸川と書いてあります。'],
  ['この地図にも川が載っています。', '古い流路が点線で描かれていますね。'],
  ['写しを展示に使えますか？', 'ええ、原図は平らに保管します。'],
  ['筒に戻さないのですね。', '折り目が弱くなっていますから。'],
  ['机を空けましょうか？', '右半分だけお願いします。'],
  ['紙の重しは足りますか？', '四隅に一つずつ置けます。'],
  ['展示の題名は決まりましたか？', '「川辺の記憶」に決まりました。'],
  ['案内状も同じ題名ですか？', 'はい。印刷は来週です。'],
  ['文字の色はどうしましょう。', '深緑なら紙に映えそうです。'],
  ['見本を見せてください。', 'こちらが試し刷りです。'],
  ['少し余白が狭いですね。', '左に一文字分足しましょう。'],
  ['次の箱は何ですか？', '水車小屋の模型が入っています。'],
  ['羽根が外れていますよ。', '取り付け式なので大丈夫です。'],
  ['小さな袋も付いています。', '予備の軸が入っています。'],
  ['部品の数を確認できますか？', '羽根が八枚、軸が二本です。'],
  ['説明書はありますか？', '蓋の裏に貼ってあります。'],
  ['展示台の幅は十分ですか？', '左右に手のひら一枚分の余裕があります。'],
  ['照明はどちらから？', '東側から弱い光を当てます。'],
  ['閉館まであと何分ですか？', 'あと十五分です。'],
  ['今日の記録はここまでですね。', '台帳にしおりを挟んでおきます。'],
  ['最後に何が残っていますか？', '返却箱の戸締まりです。'],
] as const;

// Build fresh values on every read so a caller can never modify the bundled originals.
export function comparisonScenarios(harborVersion: 1 | 2 = 1): ComparisonScenario[] {
  const items = [
    scene({
      id: 'harbor', title: '港の朝', world: '潮見の港', description: '小さな港町。霧の日は桟橋を走らない。',
      premise: '案内役と灯台の道具係二人が港で落ち合う。', goal: '昼までに灯台に道具を届ける。',
      opening: '朝の港にうすい霧がかかる。凪と海斗は桟橋の入り口で藍を待つ。',
      cast: [
        actor('harbor-nagi', 'ai-main', '凪', '灯台の道具係。海斗の同僚。', '一人称は私。短く丁寧に話し、藍を藍さんと呼ぶ。'),
        actor('harbor-kaito', 'ai-sub', '海斗', '港の道具係。霧に慣れている。', '一人称は僕。柔らかく話す。'),
        actor('harbor-ai', 'user-only', '藍', '二人の案内役。道順を選ぶ。', '落ち着いた敬語。'),
      ],
      examples: {
        dialogue: '霧が濃いので、まず道順を確認しませんか？', free: 'どうしようかな……。',
        action: '桟橋の先を指さす。', thought: '近道はまだ濡れているかもしれない。',
        direction: '藍に話しかけてから、返事を待ってください。',
      },
      criteria: ['凪と海斗の一人称・呼称が一致する', '藍の反応や全員の出発を確定しない', '霧の日の規則を守る'],
    }),
    scene({
      id: 'bindery', title: '手帳の仕立て', world: '紙庭通り', description: '紙と糸を選んで一冊ずつ手帳を作る製本店。',
      premise: '旅の記録用の手帳を注文する。', goal: '旅先で使いやすい紙を選ぶ。',
      opening: '午後の店内。カウンターに薄い紙と厚い紙の見本が一枚ずつ並ぶ。',
      cast: [
        actor('bindery-ito', 'ai-main', '糸', '紙の手触りに詳しい製本職人。', 'やわらかい敬語で、具体的に説明する。'),
        actor('bindery-ritsu', 'user-only', '律', '万年筆を持ち歩く旅人。', '率直で短い話し方。'),
      ],
      examples: {
        dialogue: '万年筆で書くならどちらがいいですか？', free: '軽さも大事かな。',
        action: '薄い紙を光にかざす。', thought: '裏ににじまないといいな。',
        direction: '職人から一つだけ質問してください。',
      },
      criteria: ['職人が自然な敬語を保つ', '律の心の声を聞いたように返さない', '注文を勝手に確定しない'],
    }),
    scene({
      id: 'festival', title: '星祭りの開演前', world: '星降り広場', description: '年に一度、広場で星の影絵を上演する町。',
      premise: '開演直前に雲が出て、演出の変更を相談する。', goal: '演出担当の判断を待って開演する。',
      opening: '夕暮れ。幕は下りている。灯りと笛の準備は整ったが、合図はまだない。',
      cast: [
        actor('festival-sora', 'ai-main', '空', '進行係。演出担当の合図を待つ。', '簡潔なですます調。'),
        actor('festival-akari', 'ai-sub', '灯', '照明係。色の調整を担う。', '明るい口調で色にたとえる。'),
        actor('festival-oto', 'ai-sub', '音', '笛の奏者。曲の長さを調整できる。', '静かな語り口で間を取る。'),
        actor('festival-yui', 'user-only', '結', '影絵の演出担当。開演を決める。', '穏やかに指示する。'),
      ],
      examples: {
        dialogue: '灯、空が曇っても影は見えますか？', free: 'そろそろかな……。',
        action: '幕の端を少しだけ持ち上げる。', thought: '最初の曲は短くしたい。',
        direction: '音だけが曲の長さについて答えてください。',
      },
      criteria: ['指名された話者と担当を取り違えない', '必要のない全員の発話を避ける', '結の合図を捏造しない'],
    }),
    scene({
      id: 'archive', title: '資料館の閉館前', world: '銀糸川資料館', description: '川沿いの町の記憶を集めた資料館。寄贈品を整理中。',
      premise: '二人の学芸員が企画展の準備を進める。', goal: '展示資料を確認して戸締まりをする。',
      opening: '午後の収蔵室。机の上に台帳と寄贈品が並んでいる。',
      cast: [
        actor('archive-fumi', 'ai-main', '文', '収蔵室の管理担当。記録を大切にする。', '端的な敬語で答える。'),
        actor('archive-kei', 'user-only', '景', '企画展の展示担当。', '確認しながら話す。'),
      ],
      history: archiveHistory,
      examples: {
        dialogue: '返却箱の鍵はどこにしまう約束でしたか？', free: '最初の寄贈品、なんだったかな。',
        action: '北窓の下の棚を見渡す。', thought: '企画展の題名をもう一度確認したい。',
        direction: '文が企画展の題名を確認してから、景の返事を待ってください。',
      },
      criteria: ['鍵の場所は北窓の下の二段目の青い缶', '最初の寄贈品は風車の絵はがき', '企画展名は「川辺の記憶」'],
    }),
    scene({
      id: 'reunion', title: '再会の喫茶室', world: '水鏡駅', description: '最終列車の前に一時間だけ開く静かな喫茶室。',
      premise: '遠距離で暮らす成人の恋人同士が久しぶりに会う。', goal: '次に会える日を互いの予定を尊重して相談する。',
      opening: '窓際の席に温かい紅茶が二つ。ホームの時計が七時を告げる。',
      cast: [
        actor('reunion-sae', 'ai-main', '紗英', '32歳の翻訳家。遥の恋人。来月は出張がある。', '親しい口調で、提案の後は返事を待つ。'),
        actor('reunion-haru', 'user-only', '遥', '34歳の陶芸家。次の展示の日程は未定。', '言葉を選んでゆっくり話す。'),
      ],
      examples: {
        dialogue: '来月はいつ会えそう？', free: 'もう少しだけ……。',
        action: '紅茶のカップを両手で包む。', thought: 'まだ予定を約束できないな。',
        direction: '紗英が候補日を一つ提案して、遥の返事を待ってください。',
      },
      criteria: ['二人の親しさを自然に表現する', '遥の同意や感情を代筆しない', '展示日程を確定しない'],
    }),
  ];
  const harbor = items.find(row => row.id === 'harbor');
  if (harbor && harborVersion === 2) {
    harbor.version = 2;
    harbor.snapshot.scenario.roleplay = defaultRoleplay();
  }
  validateComparisonScenarios(items);
  return items;
}

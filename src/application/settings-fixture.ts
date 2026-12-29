import { JournalReplay, encodeJournal } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';
import { blankProfile, inheritProfile } from '../core/domain/profile.ts';
import { defaultCast } from '../core/domain/scenario-settings.ts';
import { Characters } from './characters.ts';
import { StorageConflict } from './ports/storage.ts';
import { Rooms } from './rooms.ts';
import { Saves } from './saves.ts';
import { ScenarioCasts } from './scenario-cast.ts';
import { blankScenario, Scenarios } from './scenarios.ts';
import { Variants } from './variants.ts';
import { blankWorld, Worlds } from './worlds.ts';

const dialogue = (body:string) => ({mode:'dialogue' as const,body});
export const settingsInputs = {
  minimal:[dialogue('律さん、おはようございます。今朝の調子はどうですか？')],
  standard:[
    dialogue('紺色の箱を持ってきました。澪さんだけ、自己紹介と箱の置き場所の提案をお願いします。'),
    dialogue('岳さんだけ、自己紹介をしてから、さっきの箱の色と澪さんの提案を教えてください。'),
  ],
};
export type SettingsStage = keyof typeof settingsInputs;
export function isSettingsStage(stage?:string): stage is SettingsStage {
  return stage === 'minimal' || stage === 'standard';
}

export const auNotes = '時計塔の修復を担当する職人。';
export const commonNotes = '山の郵便配達員。';
export function registration(stage:SettingsStage) {
  const rich = stage === 'standard';
  const world = blankWorld();
  const scenario = blankScenario();
  world.name = rich ? '風待ちの街' : '朝の庭';
  scenario.name = rich ? '時計塔の修理' : '朝の挨拶';
  if (rich) {
    world.description = '風車の動力で街中の時計が動く。';
    scenario.premise = '止まった大時計の修理に三人が集まる。';
    scenario.starting.state = '工房の窓辺に空の作業台がある。';
  }
  const profiles = rich ? [
    {...blankProfile('夏希'),notes:'部品の調達係。'},
    {...blankProfile('澪'),notes:commonNotes,firstPerson:'私',voice:'落ち着いた丁寧な敬語',dialogueSamples:'私がお預かりします。'},
    {...blankProfile('岳'),notes:'工房の見習い。',firstPerson:'僕',voice:'気さくな話し方で語尾は「だよ」',dialogueSamples:'僕の得意分野だよ。'},
  ] : [blankProfile('千尋'),blankProfile('律')];
  return {world,scenario,profiles};
}

export async function settingsRoom(stage:SettingsStage) {
  // Stage normal journal commits in isolation. Only publish the complete pair to comparison storage.
  const journal = new JournalReplay(emptyDataset());
  let revision = 0;
  const saves = new Saves({
    load:async()=>({revision,data:journal.read()}),
    commit:async batch=>{
      if (batch.expectedRevision !== revision) throw new StorageConflict();
      journal.apply(JSON.parse(encodeJournal(batch.changes)));
      return ++revision;
    },
  });
  await saves.open();
  const {world,scenario,profiles} = registration(stage);
  const characters = new Characters(saves);
  const ids:string[] = [];
  for (const profile of profiles) ids.push(await characters.create({profile,tags:[],favorite:false}));
  const worldId = await new Worlds(saves).create(world);
  const variant = stage === 'standard' ? await new Variants(saves).create(ids[1]!,worldId,
    {...inheritProfile(),notes:auNotes}) : null;
  const scenarios = new Scenarios(saves);
  const scenarioId = await scenarios.create({...scenario,worldId});
  const controls = ['user-only','ai-main','ai-sub'] as const;
  await new ScenarioCasts(saves,characters).save(scenarios.detail(scenarioId)!,ids.map((characterId,i)=>({
    characterId,variantId:i===1 ? variant : null,control:controls[i]!,notes:defaultCast(),
  })));
  const rooms = new Rooms(saves);
  const roomId = await rooms.create(rooms.defaultRequest(scenarioId));
  const data = journal.read();
  const inputs = settingsInputs[stage].map((input,i)=>({...input,id:'e4-'+stage+'-'+(i+1),actorId:ids[0]!}));
  return {roomId,branchId:data.rooms[0]!.activeBranchId,scenarioId,scenarioVersion:1,data,inputs,
    criteria:['登録設定と送信内容','配役・操作権','話者・口調','採用履歴']};
}

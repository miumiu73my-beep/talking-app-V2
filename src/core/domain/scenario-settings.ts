import { array, boolean, id, nullable, object, oneOf, string, text } from './schema.ts';

export const worldDetails = object({
  intro: string, era: string, setting: string, society: string, organizations: string, powers: string,
  rules: string, prohibitions: string, glossary: string, notes: string, loreIds: array(id),
});

export const storyDetails = object({
  situation: string, relationships: string, background: string, direction: string, prohibitions: string,
  notes: string, supplement: string, fixedRelationships: string,
});
export const styleOptions = {
  viewpoint: ['unspecified', 'first', 'second', 'third'],
  tense: ['unspecified', 'present', 'past'],
  style: ['balanced', 'dialogue', 'novel', 'custom'],
  pace: ['normal', 'slow', 'fast'],
  preset: ['standard', 'fast', 'quality'],
  initiative: ['medium', 'low', 'high'],
} as const;
export const roleplay = object({
  viewpoint: oneOf(...styleOptions.viewpoint), tense: oneOf(...styleOptions.tense), style: oneOf(...styleOptions.style),
  pace: oneOf(...styleOptions.pace), preset: oneOf(...styleOptions.preset), initiative: oneOf(...styleOptions.initiative),
  styleText: string, replySize: string, proportions: string, allowExtras: boolean, choices: boolean,
});
export const starting = object({ time: string, place: string, state: string, relationships: string, notes: string });
export const scenarioDisplay = object({ backgroundId: nullable(id), chatStyle: string, characters: string, infobox: boolean });
export const scenarioListing = object({ intro: string, coverId: nullable(id), tags: array(text), genre: string, favorite: boolean });
export const castNotes = object({
  relation: string, address: string, past: string, distance: string, fixed: string, forbidden: string, supplement: string,
});
export const introSegment = object({ kind: oneOf('dialogue', 'action', 'narration'), speakerId: nullable(id), body: text });
export const episodeDetails = object({
  intro: string, time: string, place: string, state: string, situation: string, dialogue: string, action: string,
  narration: string, notes: string, backgroundId: nullable(id), segments: array(introSegment),
});

export const defaultWorld = () => ({ intro: '', era: '', setting: '', society: '', organizations: '', powers: '',
  rules: '', prohibitions: '', glossary: '', notes: '', loreIds: [] });
export const defaultStory = () => ({ situation: '', relationships: '', background: '', direction: '', prohibitions: '',
  notes: '', supplement: '', fixedRelationships: '' });
export const defaultRoleplay = () => ({ viewpoint: 'unspecified', tense: 'unspecified', style: 'balanced', pace: 'normal',
  preset: 'standard', initiative: 'medium', styleText: '', replySize: '', proportions: '', allowExtras: false, choices: false } as const);
export const defaultStart = () => ({ time: '', place: '', state: '', relationships: '', notes: '' });
export const defaultDisplay = () => ({ backgroundId: null, chatStyle: '', characters: '', infobox: false });
export const defaultListing = () => ({ intro: '', coverId: null, tags: [], genre: '', favorite: false });
export const defaultCast = () => ({ relation: '', address: '', past: '', distance: '', fixed: '', forbidden: '', supplement: '' });
export const defaultEpisode = () => ({ intro: '', time: '', place: '', state: '', situation: '', dialogue: '',
  action: '', narration: '', notes: '', backgroundId: null, segments: [] });
export const scenarioDefaults = () => ({ listing: defaultListing(), story: defaultStory(), roleplay: defaultRoleplay(),
  starting: defaultStart(), display: defaultDisplay(), defaultEpisodeId: null, loreIds: [], importSource: '' });

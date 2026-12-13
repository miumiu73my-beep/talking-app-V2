import type { ChatRoom, Message } from './conversation.ts';
import type { Dataset } from './dataset.ts';

export function exportRoomText(data: Dataset, roomId: string, format: 'txt' | 'markdown'): string {
  const room = data.rooms.find(room => room.id === roomId);
  if (!room) throw new Error('Unknown room');
  const title = format === 'markdown' ? '# ' + markdown(room.name) : room.name;
  const names = new Map(room.snapshot.cast.map(member => [member.characterId, member.profile.name]));
  const lines = [title, ''];
  for (const branch of data.branches.filter(branch => branch.roomId === roomId && branch.deletedAt === null)) {
    lines.push(format === 'markdown' ? '## ' + markdown(branch.name) : branch.name, '');
    const messages = data.messages.filter(message => message.branchId === branch.id && message.deletedAt === null)
      .sort((a, b) => a.sequence - b.sequence);
    appendConversation(lines, messages, names, format);

  }
  return lines.join('\n');
}

export function formatBranchTranscript(room: ChatRoom, branch: string, rows: readonly Message[], format: 'txt' | 'markdown'): string {
  const names = new Map(room.snapshot.cast.map(member => [member.characterId, member.profile.name]));
  const heading = (value: string, prefix: string) => format === 'markdown' ? prefix + markdown(value) : value;
  const lines = [heading(room.name, '# '), heading(branch, '## '), ''];
  const episode = room.snapshot.episode;
  if (episode) {
    lines.push(heading('作者による開始場面 — ' + episode.name, '### '), '');
    const parts = [episode.opening, episode.details.narration, episode.details.dialogue, episode.details.action,
      ...episode.details.segments.map(segment => (segment.speakerId ? (names.get(segment.speakerId) ?? '') + '：' : '') + segment.body)];
    for (const part of parts.filter(Boolean)) lines.push(format === 'markdown' ? markdown(part) : part, '');
  }
  appendConversation(lines, rows, names, format);
  return lines.join('\n');
}

function appendConversation(lines: string[], messages: readonly Message[], names: ReadonlyMap<string, string>, format: 'txt' | 'markdown') {
  for (const message of messages) {
    if (message.composition?.mode === 'direction') lines.push('進行指示', '');
    for (const segment of message.display) {
      const speaker = segment.speakerId === null ? undefined : names.get(segment.speakerId);
      const plain = speaker === undefined ? segment.text : speaker + '：' + segment.text;
      lines.push(format === 'markdown' ? markdown(plain) : plain, '');
    }
  }
}

function markdown(text: string): string {
  return text.replace(/[^\p{L}\p{N}\p{Zs}\r\n]/gu, char =>
    /[\x21-\x7e]/.test(char) ? '\\' + char : char).replace(/^\s/gm, space =>
      space === ' ' || space === '\t' ? '&#32;' : space);
}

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
    for (const message of messages) {
      for (const segment of message.display) {
        const speaker = segment.speakerId === null ? undefined : names.get(segment.speakerId);
        const plain = speaker === undefined ? segment.text : speaker + '：' + segment.text;
        lines.push(format === 'markdown' ? markdown(plain) : plain, '');
      }
    }
  }
  return lines.join('\n');
}

function markdown(text: string): string {
  return text.replace(/[^\p{L}\p{N}\p{Zs}\r\n]/gu, char =>
    /[\x21-\x7e]/.test(char) ? '\\' + char : char).replace(/^\s/gm, space =>
      space === ' ' || space === '\t' ? '&#32;' : space);
}

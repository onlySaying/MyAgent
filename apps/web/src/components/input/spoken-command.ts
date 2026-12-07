// A vocative at the start of a dictated sentence overrides the selected chat partner for this turn.
export function spokenCommand(transcript: string): string {
  const text = transcript.trim();
  const called = /^(노이\s*야|시안\s*아|시아나)[\s,，.!?~]*(.+)$/u.exec(text);
  if (!called) return text;
  const request = called[2].trim();
  return request ? '@' + (called[1].startsWith('노이') ? '노이' : '시안') + ' ' + request : text;
}

import { describe, it, expect } from 'vitest';
import { claudePrompts } from '../claude';

const AT = '2026-12-04T20:00:00Z';

function user(content: unknown, extra: Record<string, unknown> = {}) {
  return {
    type: 'user',
    uuid: 'u1',
    sessionId: 's1',
    timestamp: AT,
    isSidechain: false,
    message: { role: 'user', content },
    ...extra,
  };
}

const text = (value: string) => ({ type: 'text', text: value });
const human = { origin: { kind: 'human' } };

const count = (...records: Record<string, unknown>[]) =>
  claudePrompts(records, 'file').length;

describe('claudePrompts', () => {
  it('counts a prompt with IDE notes attached in front', () => {
    const record = user(
      [
        text('<ide_opened_file>The user opened a.ts</ide_opened_file>'),
        text('<browser_instruction>Use the browser</browser_instruction>'),
        text('Fix the bug'),
      ],
      human,
    );

    expect(claudePrompts([record], 'file')).toEqual([
      { id: 'u1', sessionId: 's1', timestamp: AT },
    ]);
  });

  it.each([
    ['assistant replies', { ...user('Done'), type: 'assistant' }],
    ['tool results', user([{ type: 'tool_result', content: 'ok' }])],
    ['subagent prompts', user('Search', { ...human, isSidechain: true })],
    ['meta records', user('Caveat', { isMeta: true })],
    ['compaction summaries', user('Summary', { isCompactSummary: true })],
    [
      'records from something other than a person',
      user('Finished', { origin: { kind: 'task-notification' } }),
    ],
    [
      'slash commands',
      user(
        '<command-name>/clear</command-name>\n' +
          '<command-message>clear</command-message>\n' +
          '<command-args></command-args>',
      ),
    ],
    [
      'slash commands labelled as human',
      user('<command-message>clear</command-message>', human),
    ],
  ])('does not count %s', (_label, record) => {
    expect(count(record)).toBe(0);
  });

  describe('without an origin, as older versions wrote', () => {
    it('counts plain text, attached notes plus text, and images', () => {
      expect(count(user('Fix the bug'))).toBe(1);
      expect(
        count(user('<system-reminder>Note</system-reminder>\nFix the bug')),
      ).toBe(1);
      expect(count(user([{ type: 'image' }]))).toBe(1);
    });

    it('counts a prompt that is only pasted HTML', () => {
      expect(count(user('<div>Why is this broken?</div>'))).toBe(1);
    });

    it('does not count attached notes alone or an interruption marker', () => {
      expect(
        count(user('<local-command-stdout>ok</local-command-stdout>')),
      ).toBe(0);
      expect(count(user([text('[Request interrupted by user]')]))).toBe(0);
    });
  });

  it('falls back to the file name when a record has no session ID', () => {
    const record = user('Hi', { ...human, sessionId: undefined });

    expect(claudePrompts([record], 'file')[0].sessionId).toBe('file');
  });
});

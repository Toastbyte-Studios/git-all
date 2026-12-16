import { describe, it, expect } from 'vitest';
import { codexPrompts } from '../codex';

const AT = '2026-08-20T20:00:00Z';

const meta = (payload: Record<string, unknown> = {}) => ({
  timestamp: AT,
  type: 'session_meta',
  payload: { id: 's1', source: 'vscode', ...payload },
});

const event = (payload: Record<string, unknown>) => ({
  timestamp: AT,
  type: 'event_msg',
  payload,
});

const TURN = '019b2c3d-0000-7000-8000-00000000ea02';

// Item IDs restart at `item-1` in every file, as in real session files.
const userItem = (id: string, turn_id = TURN) =>
  event({ type: 'item_completed', turn_id, item: { type: 'UserMessage', id } });

const legacyUser = event({ type: 'user_message', message: 'Fix the bug' });

describe('codexPrompts', () => {
  it('counts UserMessage items', () => {
    const records = [
      meta(),
      event({ type: 'task_started' }),
      {
        timestamp: AT,
        type: 'response_item',
        payload: { type: 'message', role: 'user' },
      },
      userItem('item-1'),
      event({ type: 'item_completed', item: { type: 'AgentMessage' } }),
    ];

    expect(codexPrompts(records, 'file')).toEqual([
      { id: `${TURN}/item-1`, sessionId: 's1', timestamp: AT },
    ]);
  });

  it('counts user_message events when a file has no UserMessage items', () => {
    expect(codexPrompts([meta(), legacyUser], 'file')).toEqual([
      { sessionId: 's1', timestamp: AT },
    ]);
  });

  it('never counts both formats for one file', () => {
    expect(
      codexPrompts([meta(), legacyUser, userItem('item-1')], 'file'),
    ).toEqual([{ id: `${TURN}/item-1`, sessionId: 's1', timestamp: AT }]);
  });

  it.each([
    ['subagent', { source: { subagent: 'review' } }],
    ['internal', { source: { internal: 'guardian' } }],
    ['subagent thread', { thread_source: 'subagent' }],
  ])('skips %s sessions', (_label, payload) => {
    expect(codexPrompts([meta(payload), userItem('item-1')], 'file')).toEqual(
      [],
    );
  });

  it('counts sessions from other apps built on Codex', () => {
    const records = [
      meta({ source: { custom: 'my-app' } }),
      userItem('item-1'),
    ];

    expect(codexPrompts(records, 'file')).toHaveLength(1);
  });

  it("keeps a forked session's own ID when it copies its parent's", () => {
    const records = [meta({ id: 'fork' }), meta({ id: 'parent' })];

    expect(
      codexPrompts([...records, userItem('item-1')], 'file')[0],
    ).toMatchObject({ sessionId: 'fork' });
  });

  it('leaves out the ID when the turn ID could repeat in another file', () => {
    // Older files number their turns instead of using UUIDs.
    const records = [meta(), userItem('item-1', 'rollout-4')];

    expect(codexPrompts(records, 'file')).toEqual([
      { sessionId: 's1', timestamp: AT },
    ]);
  });
});

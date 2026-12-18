import { redirect } from 'next/navigation';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getAgentActivity } from '@/lib/agent-activity-store';
import { getAuthSession, type AuthSession } from '@/lib/auth-session';
import WhoAmIPage, { type ClientSession } from '../page';

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

vi.mock('@/lib/auth-session', () => ({
  getAuthSession: vi.fn(),
}));

vi.mock('@/lib/agent-activity-store', () => ({
  getAgentActivity: vi.fn(async () => []),
}));

vi.mock('@/lib/oauth-providers', () => ({
  getAvailableOAuthProviders: vi.fn().mockReturnValue(['github']),
}));

vi.mock('../WhoAmIClient', () => ({
  WhoAmIClient: vi.fn().mockReturnValue(null),
}));

const SAMPLE_SESSION: AuthSession = {
  primary: 'github',
  connections: {
    github: {
      provider: 'github',
      accountId: '123',
      username: 'testuser',
      avatarUrl: 'https://avatars.githubusercontent.com/u/123',
      accessToken: 'gho_test',
      verifiedAt: Date.now(),
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('WhoAmIPage auth gate', () => {
  it('redirects to /?signin=required when there is no session', async () => {
    vi.mocked(getAuthSession).mockResolvedValue(null);

    await WhoAmIPage();

    expect(redirect).toHaveBeenCalledWith('/?signin=required');
  });

  it('redirects to /?signin=required when connections are empty', async () => {
    vi.mocked(getAuthSession).mockResolvedValue({
      primary: 'github',
      connections: {},
    } satisfies AuthSession);

    await WhoAmIPage();

    expect(redirect).toHaveBeenCalledWith('/?signin=required');
  });

  it('does not redirect when a valid session is present', async () => {
    vi.mocked(getAuthSession).mockResolvedValue(SAMPLE_SESSION);

    await WhoAmIPage();

    expect(redirect).not.toHaveBeenCalled();
  });

  it('strips accessToken from session props passed to WhoAmIClient', async () => {
    vi.mocked(getAuthSession).mockResolvedValue(SAMPLE_SESSION);

    // WhoAmIPage returns a React element; inspect its props without rendering.
    const element = (await WhoAmIPage()) as {
      props: { session: ClientSession };
    } | null;
    expect(element).not.toBeNull();

    const session = element!.props.session;
    const ghConnection = session.connections.github;
    expect(ghConnection).toBeDefined();
    expect(ghConnection).not.toHaveProperty('accessToken');
    expect(ghConnection?.username).toBe('testuser');
    expect(ghConnection?.provider).toBe('github');
  });

  it('passes all connected providers to WhoAmIClient', async () => {
    vi.mocked(getAuthSession).mockResolvedValue({
      primary: 'gitlab',
      connections: {
        github: SAMPLE_SESSION.connections.github,
        gitlab: {
          provider: 'gitlab',
          accountId: '456',
          username: 'gitlabuser',
          avatarUrl: 'https://gitlab.com/avatar.png',
          accessToken: 'glpat-test',
          verifiedAt: Date.now(),
        },
      },
    } satisfies AuthSession);

    const element = (await WhoAmIPage()) as {
      props: { session: ClientSession };
    } | null;
    expect(element).not.toBeNull();

    const session = element!.props.session;
    expect(Object.keys(session.connections)).toHaveLength(2);
    expect(session.primary).toBe('gitlab');
  });

  it("passes the owner's imported agent activity", async () => {
    const activity = {
      activity: [
        {
          source: 'claude' as const,
          days: [{ date: '2026-12-01', sessions: 1, messages: 2 }],
        },
      ],
      removals: 0,
    };
    vi.mocked(getAuthSession).mockResolvedValue({
      ...SAMPLE_SESSION,
      userId: 'USER1',
    });
    vi.mocked(getAgentActivity).mockResolvedValue(activity);

    const element = (await WhoAmIPage()) as {
      props: { session: ClientSession };
    } | null;

    expect(getAgentActivity).toHaveBeenCalledWith('USER1');
    expect(element!.props.session.agentActivity).toEqual(activity);
  });

  it('loads, and says so, when agent activity cannot be read', async () => {
    vi.mocked(getAuthSession).mockResolvedValue({
      ...SAMPLE_SESSION,
      userId: 'USER1',
    });
    vi.mocked(getAgentActivity).mockRejectedValue(new Error('D1 down'));

    const element = (await WhoAmIPage()) as {
      props: { session: ClientSession };
    } | null;

    expect(element!.props.session.agentActivity).toBeNull();
  });
});

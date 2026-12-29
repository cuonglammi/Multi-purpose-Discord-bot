import './env.js';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, mock, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Client, GuildMember, Message } from 'discord.js';
import { createApp } from '../src/api/app.js';
import { config } from '../src/config.js';
import { commandData } from '../src/discord/commands.js';
import { MAX_ATTEMPTS, runDueAnnouncements } from '../src/jobs/announcementRunner.js';
import { prisma } from '../src/lib/prisma.js';
import { handleAntiSpam } from '../src/services/antiSpam.js';
import { outranks } from '../src/services/permissions.js';
import { buildRankCardAttachment } from '../src/services/xp.js';

// Prisma delegates are proxies, so replace methods directly and restore them afterwards.
const restores: (() => void)[] = [];
function stub(model: string, method: string, impl: (...args: any[]) => unknown) {
  const delegate = (prisma as any)[model];
  const original = delegate[method];
  const fn = mock.fn(impl);
  delegate[method] = fn;
  restores.push(() => { delegate[method] = original; });
  return fn;
}
afterEach(() => { restores.splice(0).forEach((restore) => restore()); mock.restoreAll(); });

function member(id: string, rank: number, ownerId = 'owner') {
  const highest = { rank, comparePositionTo: (other: { rank: number }) => rank - other.rank };
  return { id, guild: { ownerId }, roles: { highest } } as unknown as GuildMember;
}

test('moderators can only act on lower-ranked members', () => {
  assert.equal(outranks(member('mod', 2), member('user', 1)), true);
  assert.equal(outranks(member('mod', 2), member('peer', 2)), false);
  assert.equal(outranks(member('mod', 2), member('admin', 3)), false);
  assert.equal(outranks(member('owner', 0), member('admin', 3)), true);
  assert.equal(outranks(member('mod', 2), member('owner', 0)), false);
});

test('every reason option is capped at the audit log limit', () => {
  const reasons = commandData.flatMap((command) => (command.options ?? []).filter((option) => option.name === 'reason'));
  assert.equal(reasons.length, 4);
  for (const reason of reasons) assert.equal((reason as { max_length?: number }).max_length, 512);
});

test('PORT takes precedence over BACKEND_PORT', () => assert.equal(config.port, 4321));

async function request(path: string, init: RequestInit = {}) {
  const server = createApp({ guilds: { cache: new Map([['1', {}]]) } } as unknown as Client).listen(0);
  try {
    // The signed-cookie format that cookie-parser verifies.
    const signature = createHmac('sha256', process.env.COOKIE_SECRET!).update('sid').digest('base64').replace(/=+$/, '');
    const sid = encodeURIComponent(`s:sid.${signature}`);
    return await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      ...init, headers: { cookie: `sid=${sid}`, 'content-type': 'application/json' }
    });
  } finally {
    server.close();
  }
}

test('invalid settings return 400 and name the field', async () => {
  stub('session', 'findUnique', async () => ({ id: 'sid', accessToken: 't', expiresAt: new Date(Date.now() + 60_000), user: {} }));
  stub('guild', 'upsert', async () => ({}));
  const response = await request('/api/guilds/1/config', { method: 'PATCH', body: JSON.stringify({ welcomeMessage: '' }) });
  assert.equal(response.status, 400);
  assert.match((await response.json() as { error: string }).error, /welcomeMessage/);
});

test('a database failure during authentication returns 500', async () => {
  mock.method(console, 'error', () => undefined);
  stub('session', 'findUnique', async () => { throw new Error('database down'); });
  assert.equal((await request('/api/auth/me')).status, 500);
});

async function runAnnouncement(row: object, send: () => Promise<void>) {
  mock.method(console, 'error', () => undefined);
  const announcement = { id: 'a', failedAttempts: 0, intervalMinutes: null, ...row };
  stub('scheduledAnnouncement', 'findMany', async () => [announcement]);
  stub('scheduledAnnouncement', 'findFirst', async () => announcement);
  const update = stub('scheduledAnnouncement', 'updateMany', async () => ({ count: 1 }));
  const channel = { isTextBased: () => true, send };
  await runDueAnnouncements({ guilds: { fetch: async () => ({ channels: { fetch: async () => channel } }) } } as unknown as Client);
  return (update.mock.calls[0]!.arguments[0] as { data: Record<string, unknown> }).data;
}
const fail = async () => { throw new Error('Missing Access'); };

test('announcements are marked sent only after delivery', async () => {
  const sent = await runAnnouncement({}, async () => undefined);
  assert.equal(sent.enabled, false);
  assert.ok(sent.lastSentAt instanceof Date);
});

test('failed announcements are retried, then stopped with the error kept', async () => {
  const first = await runAnnouncement({}, fail);
  assert.deepEqual(first, { lastError: 'Missing Access', failedAttempts: 1 });
  const last = await runAnnouncement({ failedAttempts: MAX_ATTEMPTS - 1 }, fail);
  assert.deepEqual(last, { lastError: 'Missing Access', failedAttempts: 0, enabled: false });
});

test('an announcement paused or deleted after selection is not sent', async () => {
  const paused = new Set<string>();
  const sent: string[] = [];
  const row = (id: string) => ({ id, message: id, failedAttempts: 0, intervalMinutes: null });
  stub('scheduledAnnouncement', 'findMany', async () => [row('first'), row('second')]);
  stub('scheduledAnnouncement', 'findFirst', async ({ where }) => paused.has(where.id) ? null : row(where.id));
  stub('scheduledAnnouncement', 'updateMany', async () => ({ count: 1 }));
  const channel = { isTextBased: () => true, send: async (message: string) => { sent.push(message); paused.add('second'); } };
  await runDueAnnouncements({ guilds: { fetch: async () => ({ channels: { fetch: async () => channel } }) } } as unknown as Client);
  assert.deepEqual(sent, ['first']);
});

test('anti-spam records nothing for members it cannot time out', async () => {
  stub('guildConfig', 'findUnique', async () => ({ antiSpamEnabled: true, antiSpamMaxMessages: 1, antiSpamWindowSeconds: 8, antiSpamTimeoutSeconds: 60 }));
  const create = stub('moderationAction', 'create', async () => ({}));
  const send = mock.fn(async () => undefined);
  await handleAntiSpam({ author: { id: 'admin', bot: false, send }, guild: { id: 'g' }, member: { moderatable: false } } as unknown as Message<true>);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(send.mock.callCount(), 0);
});

test('rank cards are PNG images', async () => {
  stub('member', 'findUnique', async () => ({ xp: 250, level: 1 }));
  const card = await buildRankCardAttachment({ id: 'u', guild: { id: 'g' }, displayName: 'Zoë <Test>' } as unknown as GuildMember);
  assert.equal(card.name, 'rank-card.png');
  assert.equal((card.attachment as Buffer).subarray(1, 4).toString(), 'PNG');
});

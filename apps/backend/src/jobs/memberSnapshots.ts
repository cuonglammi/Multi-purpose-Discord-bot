import type { Client, Guild } from 'discord.js';
import { prisma } from '../lib/prisma.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function recordMemberSnapshot(guild: Guild) {
  await prisma.memberSnapshot
    .create({ data: { guildId: guild.id, memberCount: guild.memberCount } })
    .catch((error) => console.error(`Member snapshot failed for guild ${guild.id}:`, error));
}

// Startup and guild-join snapshots are written by the Discord event handlers.
export function startMemberSnapshotRunner(client: Client) {
  setInterval(async () => {
    for (const guild of client.guilds.cache.values()) await recordMemberSnapshot(guild);
  }, DAY_MS).unref();
}

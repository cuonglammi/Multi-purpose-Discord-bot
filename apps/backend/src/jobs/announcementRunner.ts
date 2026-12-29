import type { Client, GuildTextBasedChannel } from 'discord.js';
import type { ScheduledAnnouncement } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

// The runner ticks once a minute, so this allows about ten minutes of retries.
export const MAX_ATTEMPTS = 10;

async function sendAnnouncement(client: Client, announcement: ScheduledAnnouncement) {
  const guild = await client.guilds.fetch(announcement.guildId);
  const channel = await guild.channels.fetch(announcement.channelId);
  if (!channel?.isTextBased()) throw new Error('Channel is missing or is not text-based.');
  await (channel as GuildTextBasedChannel).send(announcement.message);
}

async function processAnnouncement(client: Client, announcement: ScheduledAnnouncement) {
  let failure: string | null = null;
  try {
    await sendAnnouncement(client, announcement);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`Announcement ${announcement.id} failed:`, error);
  }

  const failedAttempts = failure ? announcement.failedAttempts + 1 : 0;
  const finished = !failure || failedAttempts >= MAX_ATTEMPTS;

  // updateMany: the row may have been deleted from the dashboard while sending.
  await prisma.scheduledAnnouncement.updateMany({
    where: { id: announcement.id },
    data: {
      lastError: failure,
      failedAttempts: finished ? 0 : failedAttempts,
      ...(failure ? {} : { lastSentAt: new Date() }),
      ...(finished && announcement.intervalMinutes
        ? { sendAt: new Date(Date.now() + announcement.intervalMinutes * 60_000) }
        : {}),
      // Never write enabled: true, which would undo a pause made while sending.
      ...(finished && !announcement.intervalMinutes ? { enabled: false } : {})
    }
  });
}

export async function runDueAnnouncements(client: Client) {
  const due = await prisma.scheduledAnnouncement.findMany({
    where: { enabled: true, sendAt: { lte: new Date() } },
    orderBy: [{ failedAttempts: 'asc' }, { sendAt: 'asc' }],
    take: 25
  });

  for (const { id } of due) {
    try {
      // Re-read: it may have been paused or deleted while earlier announcements were sent.
      const announcement = await prisma.scheduledAnnouncement.findFirst({ where: { id, enabled: true } });
      if (announcement) await processAnnouncement(client, announcement);
    } catch (error) {
      console.error(`Could not process announcement ${id}:`, error);
    }
  }
}

export function startAnnouncementRunner(client: Client) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runDueAnnouncements(client);
    } catch (error) {
      console.error('Announcement runner failed:', error);
    } finally {
      running = false;
    }
  }, 60_000).unref();
}

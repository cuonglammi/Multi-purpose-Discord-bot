import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Guild,
  type ChatInputCommandInteraction,
  type Message
} from 'discord.js';
import { prisma } from '../lib/prisma.js';
import { getOrCreateGuildConfig } from './guildConfig.js';

function escapeHtml(input: string) {
  return input.replace(/[<>&"']/g, (char) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '"': '&quot;',
    "'": '&#039;'
  }[char] ?? char));
}

async function saveClosedTicket(ticketId: string, closedById: string | null) {
  const messages = await prisma.ticketMessage.findMany({ where: { ticketId }, orderBy: { createdAt: 'asc' } });
  const rows = messages.map((msg) => {
    return `<p><strong>${escapeHtml(msg.authorTag)}</strong> <small>${msg.createdAt.toISOString()}</small><br/>${escapeHtml(msg.content)}</p>`;
  }).join('\n');

  const transcript = `<!doctype html><html><head><meta charset="utf-8"><title>Ticket transcript</title><style>body{font-family:system-ui;padding:24px;line-height:1.45}p{border-bottom:1px solid #ddd;padding:12px 0}</style></head><body><h1>Ticket ${ticketId}</h1>${rows}</body></html>`;

  await prisma.ticket.update({
    where: { id: ticketId },
    data: { status: 'CLOSED', transcriptHtml: transcript, closedById, closedAt: new Date() }
  });
}

export async function closeTicketForDeletedChannel(channelId: string) {
  const ticket = await prisma.ticket.findFirst({ where: { channelId, status: 'OPEN' } });
  if (ticket) await saveClosedTicket(ticket.id, null);
}

async function channelExists(guild: Guild, channelId: string) {
  try {
    return Boolean(await guild.channels.fetch(channelId));
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel) return false;
    // Missing access still means the channel exists; other errors should not close a live ticket.
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.MissingAccess) return true;
    throw error;
  }
}

export async function createTicket(interaction: ChatInputCommandInteraction<'cached'>) {
  await interaction.deferReply({ ephemeral: true });

  const existing = await prisma.ticket.findFirst({
    where: {
      guildId: interaction.guildId,
      openerId: interaction.user.id,
      status: 'OPEN'
    }
  });

  if (existing?.channelId) {
    if (await channelExists(interaction.guild, existing.channelId)) {
      await interaction.editReply(`You already have an open ticket: <#${existing.channelId}>`);
      return;
    }
    // The channel was deleted while the bot was offline, so channelDelete never arrived.
    await saveClosedTicket(existing.id, null);
  }

  const { ticketStaffRoleId } = await getOrCreateGuildConfig(interaction.guildId);
  const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];

  const channel = await interaction.guild.channels.create({
    name: `ticket-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 90),
    type: ChannelType.GuildText,
    reason: `Ticket opened by ${interaction.user.tag}`,
    permissionOverwrites: [
      {
        id: interaction.guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: interaction.user.id,
        allow
      },
      {
        id: interaction.client.user.id,
        allow
      },
      // Skip a configured role that has since been deleted; Discord would reject the channel.
      ...(ticketStaffRoleId && interaction.guild.roles.cache.has(ticketStaffRoleId) ? [{ id: ticketStaffRoleId, allow }] : [])
    ]
  });

  await prisma.ticket.create({
    data: {
      guildId: interaction.guildId,
      channelId: channel.id,
      openerId: interaction.user.id
    }
  });

  await channel.send(`Hi ${interaction.user}. Staff will be with you soon. Use \`/ticket close\` when finished.`);
  await interaction.editReply(`Ticket created: ${channel}`);
}

export async function captureTicketMessage(message: Message<true>) {
  if (message.author.bot) return;
  const ticket = await prisma.ticket.findFirst({
    where: { guildId: message.guild.id, channelId: message.channel.id, status: 'OPEN' }
  });
  if (!ticket) return;

  await prisma.ticketMessage.create({
    data: {
      ticketId: ticket.id,
      authorId: message.author.id,
      authorTag: message.author.tag,
      content: message.content || '[non-text message]'
    }
  });
}

export async function closeTicket(interaction: ChatInputCommandInteraction<'cached'>) {
  await interaction.deferReply({ ephemeral: true });

  const ticket = await prisma.ticket.findFirst({
    where: { guildId: interaction.guildId, channelId: interaction.channelId, status: 'OPEN' }
  });

  if (!ticket) {
    await interaction.editReply('This channel is not an open ticket.');
    return;
  }

  await saveClosedTicket(ticket.id, interaction.user.id);
  await interaction.editReply('Ticket closed.');
  await interaction.followUp('Ticket closed. This channel will be locked. Transcript was saved to the dashboard.');

  const channel = interaction.channel;
  if (channel?.isTextBased() && 'permissionOverwrites' in channel) {
    await channel.permissionOverwrites.edit(ticket.openerId, { SendMessages: false }).catch(() => undefined);
  }
}

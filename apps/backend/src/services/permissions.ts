import type { GuildMember } from 'discord.js';

export const ADMINISTRATOR = 0x8n;

export function hasAdministratorPermission(permissionValue: string | number | bigint | undefined | null, owner = false) {
  if (owner) return true;
  if (permissionValue === undefined || permissionValue === null) return false;
  return (BigInt(permissionValue) & ADMINISTRATOR) === ADMINISTRATOR;
}

/** Mirrors Discord's own rule: act only on members ranked strictly below you, unless you own the server. */
export function outranks(actor: GuildMember, target: GuildMember) {
  if (target.id === target.guild.ownerId) return false;
  if (actor.id === actor.guild.ownerId) return true;
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

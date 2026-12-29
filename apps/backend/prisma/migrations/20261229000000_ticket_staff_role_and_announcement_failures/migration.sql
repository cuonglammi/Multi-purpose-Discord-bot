-- AlterTable
ALTER TABLE "GuildConfig" ADD COLUMN     "ticketStaffRoleId" TEXT;

-- AlterTable
ALTER TABLE "ScheduledAnnouncement" ADD COLUMN     "failedAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastError" TEXT;


-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REMINDER';

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "reminderKey" TEXT,
ALTER COLUMN "actorUserId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "reminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "minutesBefore" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder_wake" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "wakeAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reminder_wake_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reminder_eventId_idx" ON "reminder"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_userId_eventId_minutesBefore_key" ON "reminder"("userId", "eventId", "minutesBefore");

-- CreateIndex
CREATE UNIQUE INDEX "notification_reminderKey_key" ON "notification"("reminderKey");

-- AddForeignKey
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CHECK constraints Prisma can't express in the schema. The new enum value is compared
-- as text: Postgres doesn't allow using it in the transaction that adds it.

-- A reminder has no actor and has a reminderKey; a change has an actor and no key.
ALTER TABLE "notification" ADD CONSTRAINT "notification_reminder_check" CHECK (
  ("kind"::text = 'REMINDER') = ("actorUserId" IS NULL)
  AND ("kind"::text = 'REMINDER') = ("reminderKey" IS NOT NULL)
);

-- From when it starts to 4 weeks before.
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_minutes_before_check" CHECK (
  "minutesBefore" BETWEEN 0 AND 40320
);

ALTER TABLE "reminder_wake" ADD CONSTRAINT "reminder_wake_single_row_check" CHECK ("id" = 1);

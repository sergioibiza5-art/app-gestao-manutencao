ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'COMMUNICATION';

CREATE TABLE "CommunicationTicket" (
  "id" TEXT NOT NULL,
  "number" SERIAL NOT NULL,
  "requestKey" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'OTHER',
  "priority" TEXT NOT NULL DEFAULT 'NORMAL',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "department" TEXT NOT NULL DEFAULT '',
  "desiredAt" TIMESTAMP(3),
  "dueAt" TIMESTAMP(3),
  "referenceUrl" TEXT NOT NULL DEFAULT '',
  "resolution" TEXT NOT NULL DEFAULT '',
  "version" INTEGER NOT NULL DEFAULT 1,
  "resolvedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "requesterId" TEXT NOT NULL,
  "assigneeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunicationTicket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunicationTicket_status_check" CHECK ("status" IN ('OPEN','TRIAGE','IN_PROGRESS','WAITING','RESOLVED','CLOSED','CANCELED')),
  CONSTRAINT "CommunicationTicket_priority_check" CHECK ("priority" IN ('LOW','NORMAL','HIGH','CRITICAL')),
  CONSTRAINT "CommunicationTicket_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CommunicationTicket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CommunicationTicket_number_key" ON "CommunicationTicket"("number");
CREATE UNIQUE INDEX "CommunicationTicket_requesterId_requestKey_key" ON "CommunicationTicket"("requesterId", "requestKey");
CREATE INDEX "CommunicationTicket_requesterId_status_createdAt_idx" ON "CommunicationTicket"("requesterId", "status", "createdAt");
CREATE INDEX "CommunicationTicket_status_priority_createdAt_idx" ON "CommunicationTicket"("status", "priority", "createdAt");
CREATE INDEX "CommunicationTicket_assigneeId_status_idx" ON "CommunicationTicket"("assigneeId", "status");
CREATE INDEX "CommunicationTicket_dueAt_idx" ON "CommunicationTicket"("dueAt");

CREATE TABLE "CommunicationTicketEvent" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "internal" BOOLEAN NOT NULL DEFAULT false,
  "referenceUrl" TEXT NOT NULL DEFAULT '',
  "changes" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunicationTicketEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunicationTicketEvent_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "CommunicationTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CommunicationTicketEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "CommunicationTicketEvent_ticketId_createdAt_idx" ON "CommunicationTicketEvent"("ticketId", "createdAt");

CREATE TABLE "CommunicationNotice" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "emailRequired" BOOLEAN NOT NULL DEFAULT false,
  "emailSentAt" TIMESTAMP(3),
  "pushAttemptedAt" TIMESTAMP(3),
  "lastAttemptAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunicationNotice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunicationNotice_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CommunicationTicketEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CommunicationNotice_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CommunicationNotice_notificationId_key" ON "CommunicationNotice"("notificationId");
CREATE INDEX "CommunicationNotice_emailSentAt_lastAttemptAt_idx" ON "CommunicationNotice"("emailSentAt", "lastAttemptAt");

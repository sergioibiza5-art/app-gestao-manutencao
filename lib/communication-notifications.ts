import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { sendGmail } from "@/lib/gmail";
import { sendPushNotifications } from "@/lib/push-notifications";
import { absoluteUrl, escapeHtml, isDeliverableEmail } from "@/lib/email-alerts";
import { communicationNumber, communicationPath, canManageCommunication } from "@/lib/communication-tickets";

export async function queueCommunicationNotice(
  tx: Prisma.TransactionClient,
  ticket: { id: string; number: number; subject: string; requesterId: string },
  eventId: string,
  kind: "NEW" | "RESOLVED",
) {
  const recipients = await tx.user.findMany({
    where: kind === "NEW"
      ? { active: true, role: "COMMUNICATION", productionCoordinator: false }
      : { id: ticket.requesterId, active: true },
    select: { id: true, email: true },
  });
  for (const recipient of recipients) {
    await tx.notification.create({
      data: {
        userId: recipient.id,
        title: `${kind === "NEW" ? "Novo ticket" : "Ticket resolvido"} · ${communicationNumber(ticket.number)}`,
        body: ticket.subject,
        href: `${communicationPath}/${ticket.id}`,
        communicationNotice: { create: { eventId, kind, emailRequired: isDeliverableEmail(recipient.email) } },
      },
    });
  }
}

// Persist first, deliver afterwards: an SMTP outage must never lose a ticket.
export async function deliverCommunicationNotices(
  options: { eventId?: string; mail?: typeof sendGmail; push?: typeof sendPushNotifications; now?: Date } = {},
) {
  const db = getPrisma(), now = options.now || new Date();
  const notices = await db.communicationNotice.findMany({
    where: {
      ...(options.eventId ? { eventId: options.eventId } : {}),
      OR: [{ emailRequired: true, emailSentAt: null }, { pushAttemptedAt: null }],
      AND: [{ OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(now.getTime() - 300000) } }] }],
    },
    select: { id: true }, orderBy: { createdAt: "asc" }, take: 50,
  });
  const result = { emails: 0, pushes: 0, failed: 0 };
  for (const item of notices) {
    try {
      const delivery = await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"ic-notice/" + item.id}))`;
        const notice = await tx.communicationNotice.findUniqueOrThrow({
          where: { id: item.id },
          include: { notification: { include: { user: true } }, event: { include: { ticket: true } } },
        });
        if (notice.lastAttemptAt && notice.lastAttemptAt.getTime() > now.getTime() - 300000) return { emails: 0, pushes: 0, failed: 0 };
        const { user } = notice.notification, ticket = notice.event.ticket;
        if (!user.active || (notice.kind === "NEW" && (user.role !== "COMMUNICATION" || !canManageCommunication(user))) ||
          (notice.kind === "RESOLVED" && (ticket.requesterId !== user.id || !["RESOLVED", "CLOSED"].includes(ticket.status)))) {
          await tx.communicationNotice.update({ where: { id: item.id }, data: { emailRequired: false, pushAttemptedAt: now, lastAttemptAt: now } });
          return { emails: 0, pushes: 0, failed: 0 };
        }
        const sent = { emails: 0, pushes: 0, failed: 0 };
        let lastError = "";
        const data: Prisma.CommunicationNoticeUpdateInput = { lastAttemptAt: now, attempts: { increment: 1 } };
        if (notice.emailRequired && !notice.emailSentAt) {
          if (!isDeliverableEmail(user.email)) data.emailRequired = false;
          else try {
            const subject = `${notice.notification.title} · Imagem e Comunicação`;
            const esc = escapeHtml;
            const html = `<h2>${esc(notice.notification.title)}</h2><p><strong>${esc(ticket.subject)}</strong></p><p>${esc(notice.kind === "NEW" ? ticket.description : notice.event.body).replaceAll("\n", "<br>")}</p><p><a href="${esc(absoluteUrl(`${communicationPath}/${ticket.id}`))}">Abrir ticket</a></p>`;
            await (options.mail || sendGmail)(user.email, subject, html, `ic-${notice.id}`);
            data.emailSentAt = now;
            sent.emails++;
          } catch { lastError = "Falha no envio de email. Nova tentativa pendente."; sent.failed++; }
        }
        if (!notice.pushAttemptedAt) {
          try {
            const push = await (options.push || sendPushNotifications)([user.id], {
              title: notice.notification.title, body: ticket.subject,
              url: `${communicationPath}/${ticket.id}`, tag: `ic-${notice.id}`,
            }, { ttlSeconds: 86400, urgency: "high" });
            sent.pushes += push.sent;
            if (!push.sent && push.skipped && !push.disabled && await tx.pushSubscription.count({ where: { userId: user.id, active: true } })) throw new Error("Push delivery pending");
            data.pushAttemptedAt = now;
          } catch { lastError += " Falha no envio de notificação push."; sent.failed++; }
        }
        data.lastError = lastError.trim();
        await tx.communicationNotice.update({ where: { id: item.id }, data });
        return sent;
      }, { timeout: 45000 });
      result.emails += delivery.emails;
      result.pushes += delivery.pushes;
      result.failed += delivery.failed;
    } catch { result.failed++; console.error("Falha na entrega de aviso I&C", item.id); }
  }
  return result;
}

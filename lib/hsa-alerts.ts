import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import {
  hsaCircuits,
  hsaDueItems,
  hsaLeakAlerts,
  hsaAlertDueItems,
} from "@/lib/hsa-data";
import { isDeliverableEmail } from "@/lib/email-alerts";
import { sendGmail } from "@/lib/gmail";

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export async function sendHsaAlerts(
  options: {
    recipientIds?: string[];
    mailer?: typeof sendGmail;
    now?: Date;
  } = {},
) {
  const db = getPrisma(),
    now = options.now || new Date();
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Lisbon",
  }).format(now);
  const items = [
    ...hsaDueItems(await hsaCircuits(), now),
    ...hsaAlertDueItems(await hsaLeakAlerts()),
  ];
  if (!items.length) return { sent: 0, failed: 0, notifications: 0 };
  const users = await db.user.findMany({
    where: {
      active: true,
      productionCoordinator: false,
      role: { in: ["HSA", "ADMIN"] },
      ...(options.recipientIds ? { id: { in: options.recipientIds } } : {}),
    },
    select: { id: true, email: true },
  });
  const subject = `HSA · Prazos de gases fluorados · ${day}`;
  const base = (
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://app-gestao-manutencao.vercel.app"
  ).replace(/\/$/, "");
  const html = `<h2>Prazos e intervenções de gases fluorados</h2><p>Existem ${items.length} situações por acompanhar, vencidas ou com prazo nos próximos 30 dias.</p><ul>${items.map((i) => `<li>${escape(i.title)} · ${i.due.toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" })}</li>`).join("")}</ul><p><a href="${escape(base)}/hsa">Abrir HSA</a></p>`;
  let sent = 0,
    failed = 0,
    notifications = 0;
  for (const user of users) {
    try {
      notifications += await db.$transaction(async (tx) => {
        const channel = "hsa-app";
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${channel}), hashtext(${user.id}))`;
        const where = {
          userId_digestDate_channel: {
            userId: user.id,
            digestDate: day,
            channel,
          },
        };
        if (await tx.alertDigestDelivery.findUnique({ where })) return 0;
        await tx.notification.create({
          data: {
            userId: user.id,
            title: subject,
            body: `${items.length} situações por acompanhar. ${items[0].title}`,
            href: "/hsa",
          },
        });
        await tx.alertDigestDelivery.create({
          data: { userId: user.id, digestDate: day, channel, subject },
        });
        return 1;
      });
      if (!isDeliverableEmail(user.email)) continue;
      const delivered = await db.$transaction(
        async (tx) => {
          const channel = "hsa-email";
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${channel}), hashtext(${user.id}))`;
          if (
            await tx.alertDigestDelivery.findUnique({
              where: {
                userId_digestDate_channel: {
                  userId: user.id,
                  digestDate: day,
                  channel,
                },
              },
            })
          )
            return false;
          const key = createHash("sha256")
            .update([channel, user.id, day].join(":"))
            .digest("hex");
          await (options.mailer || sendGmail)(user.email, subject, html, key);
          await tx.alertDigestDelivery.create({
            data: { userId: user.id, digestDate: day, channel, subject },
          });
          return true;
        },
        { timeout: 30000 },
      );
      if (delivered) sent++;
    } catch (e) {
      failed++;
      console.error(
        "Falha no aviso HSA",
        user.id,
        e instanceof Error ? e.message : "Erro desconhecido",
      );
    }
  }
  return { sent, failed, notifications };
}

import { getCurrentUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canManageCommunication } from "@/lib/communication-tickets";

export const dynamic = "force-dynamic";
export async function GET() {
  const user = await getCurrentUser(), headers = { "Cache-Control": "private, no-store" };
  if (!user || user.mustChangePassword) return Response.json({ notices: [] }, { status: 401, headers });
  const notices = await getPrisma().notification.findMany({
    where: { userId: user.id, readAt: null, communicationNotice: canManageCommunication(user) ? { isNot: null } : { is: { event: { ticket: { requesterId: user.id } } } } },
    select: { id: true, title: true, body: true, href: true }, orderBy: { createdAt: "desc" }, take: 20,
  });
  return Response.json({ notices }, { headers });
}

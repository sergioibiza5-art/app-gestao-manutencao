import { getCurrentUser } from "@/lib/auth";
import { canHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword || !canHsa(user))
    return new Response(null, { status: 403 });
  const url = new URL(request.url),
    report = url.searchParams.get("report"),
    template = url.searchParams.get("template");
  const row = report
    ? await getPrisma().hsaReport.findUnique({
        where: { id: report },
        select: { content: true, fileName: true },
      })
    : template
      ? await getPrisma().hsaTemplate.findUnique({
          where: { id: template },
          select: { content: true, fileName: true },
        })
      : null;
  if (!row) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(row.content), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

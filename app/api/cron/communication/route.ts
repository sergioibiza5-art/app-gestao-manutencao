import { deliverCommunicationNotices } from "@/lib/communication-notifications";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return new Response(null, { status: 401 });
  const result = await deliverCommunicationNotices();
  return Response.json(result, { status: result.failed ? 502 : 200 });
}

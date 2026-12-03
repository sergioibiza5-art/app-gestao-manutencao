import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
export function canHsa(user: { role: string; productionCoordinator: boolean }) {
  return !user.productionCoordinator && ["ADMIN", "HSA"].includes(user.role);
}
export async function requireHsa() {
  const user = await requireUser();
  if (!canHsa(user)) redirect("/");
  return user;
}

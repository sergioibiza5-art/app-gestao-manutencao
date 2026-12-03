import { createHash } from "node:crypto";
import { isGasDetection, validateFollowup } from "@/lib/hsa-fgas";
import { formatLisbonDateTimeInput } from "@/lib/lisbon-time";

export function gasEventDateInput(date: Date) {
  return `${formatLisbonDateTimeInput(date)}:${String(date.getUTCSeconds()).padStart(2, "0")}`;
}

export function gasEventRevision(event: object) {
  return createHash("sha256").update(JSON.stringify(event)).digest("hex");
}
type IncidentEvent = {
  kind: string;
  occurredAt: Date;
  createdAt: Date;
  result: string;
  description: string;
  operatingHours: { toString(): string } | number | null;
};
export function replayGasIncident(input: IncidentEvent[]) {
  const events = [...input].sort(
    (a, b) =>
      a.occurredAt.valueOf() - b.occurredAt.valueOf() ||
      a.createdAt.valueOf() - b.createdAt.valueOf(),
  );
  const first = events[0];
  if (!first || !isGasDetection(first))
    throw new Error(
      "A deteção da fuga deve ser anterior às intervenções associadas.",
    );
  let repairedAt: Date | null =
      first.kind === "VISIT" && first.result === "REPAIRED"
        ? first.occurredAt
        : null,
    verifiedAt: Date | null = null;
  for (const event of events.slice(1)) {
    if (verifiedAt)
      throw new Error(
        "Existem intervenções posteriores ao fecho da fuga. Corrige primeiro esses registos.",
      );
    if (event.kind === "REPAIR") {
      if (repairedAt)
        throw new Error(
          "A alteração colocaria duas reparações seguidas sem verificação.",
        );
      repairedAt = event.occurredAt;
    } else if (event.kind === "FOLLOWUP") {
      if (!repairedAt)
        throw new Error("A verificação deve ser posterior à reparação.");
      validateFollowup(
        repairedAt,
        event.occurredAt,
        event.operatingHours == null ? null : Number(event.operatingHours),
      );
      if (event.result === "PASS") verifiedAt = event.occurredAt;
      else repairedAt = null;
    } else throw new Error("Sequência de intervenções da fuga inválida.");
  }
  return {
    detectedAt: first.occurredAt,
    description: first.description,
    repairedAt,
    verifiedAt,
  };
}

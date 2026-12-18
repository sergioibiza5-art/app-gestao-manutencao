"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { configureBankSchedule, previewPositiveBankDays, approvePositiveBankDays, previewAttendance, confirmAttendance, reviewBankDay, approveBankDays, rejectBankDay, configureBank, adjustBank, recordBankPayment, type BankPreview, type PositiveBankPreview } from "@/lib/time-bank-service";
import { bankTime, signedBankMinutes, TimeBankError } from "@/lib/time-bank";

export type BankResult = { error?: string; success?: string; preview?: BankPreview; positivePreview?: PositiveBankPreview };
const value = (f: FormData, key: string) => String(f.get(key) ?? "").trim();
const number = (f: FormData, key: string) => { const v = value(f, key); if (!/^\d{1,8}$/.test(v)) throw new TimeBankError("Valor numérico inválido."); return Number(v); };
export async function timeBankAction(_previous: BankResult, form: FormData): Promise<BankResult> {
  const actor = await requireUser();
  try {
    const command = value(form, "command");
    let success = "Guardado.";
    if (command === "positive-preview") {
      return { positivePreview: await previewPositiveBankDays(actor) };
    } else if (command === "positive-approve") {
      if (value(form, "confirmed") !== "true") throw new TimeBankError("Confirma a aprovação das horas positivas apresentadas.");
      const result = await approvePositiveBankDays(actor, value(form, "previewId"));
      success = `${result.count} dia(s) ${result.repeated ? "já estavam aprovados" : "aprovado(s)"} · ${bankTime(result.minutes)} de crédito. Banco de horas atualizado.`;
    } else if (command === "preview") {
      const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
      if (files.length > 10 || files.reduce((n, f) => n + f.size, 0) > 4_000_000) throw new TimeBankError("Máximo de 10 ficheiros e 4 MB por envio.");
      const contents = [];
      for (const file of files) contents.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      return { preview: await previewAttendance(actor, contents, value(form, "from"), value(form, "to")) };
    } else if (command === "confirm") {
      if (value(form, "confirmed") !== "true") throw new TimeBankError("Confirma a importação.");
      const result = await confirmAttendance(actor, value(form, "uploadId"));
      success = `${result.changed} dia(s) importado(s): ${result.automatic} automático(s), ${result.configuration} com pausa por definir e ${result.changed - result.automatic - result.configuration} para validação; ${result.same} sem alterações.`;
    } else if (command === "review") {
      const intervals = Array.from({ length: 4 }, (_, i) => ({ start: value(form, `start${i}`), end: value(form, `end${i}`), returned: value(form, `returned${i}`) === "true" })).filter(i => i.start || i.end);
      const kind = value(form, "kind");
      const justifiedMinutes = kind === "EXEMPT" && value(form, "fullExemption") !== "true" ? signedBankMinutes(value(form, "justified")) : null;
      const result = await reviewBankDay(actor, value(form, "dayId"), number(form, "revision"), { intervals, kind, justifiedMinutes, morningOnly: value(form, "morningOnly") === "true", noWorkConfirmed: value(form, "noWorkConfirmed") === "true", lunchMinutes: value(form, "lunchMinutes") ? number(form, "lunchMinutes") : null, lunchAfter: value(form, "lunchAfter") ? number(form, "lunchAfter") : null, notes: value(form, "notes"), reason: value(form, "reason"), scheduleOverride: value(form, "scheduleOverride") === "true", scheduleStart: value(form, "scheduleStart"), scheduleEnd: value(form, "scheduleEnd") });
      success = result.automatic ? "Dia tratado automaticamente. Banco de horas atualizado." : "Dia revisto. Falta a aprovação do administrador ou gestor do departamento.";
    } else if (command === "approve") {
      if (value(form, "confirmed") !== "true") throw new TimeBankError("Confirma os créditos e débitos selecionados.");
      const selected = form.getAll("selected").map(item => { const [id, revision] = String(item).split(":"); if (!id || !/^\d+$/.test(revision)) throw new TimeBankError("Seleção inválida."); return { id, revision: Number(revision) }; });
      const count = await approveBankDays(actor, selected); success = `${count} dia(s) aprovado(s). Banco de horas atualizado.`;
    } else if (command === "reject") {
      await rejectBankDay(actor, value(form, "dayId"), number(form, "revision"), value(form, "reason")); success = "Revisão rejeitada. Valores anteriormente aprovados mantêm-se.";
    } else if (command === "schedule") {
      const result = await configureBankSchedule(actor, value(form, "userId"), number(form, "revision"), { from: value(form, "from"), start: value(form, "start"), end: value(form, "end"), applyExisting: value(form, "applyExisting") === "true", reason: value(form, "reason") });
      success = `Horário guardado. ${result.changed} dia(s) recalculado(s), ${result.automatic} tratado(s) automaticamente. Dias já aprovados e horários específicos preservados.`;
    } else if (command === "lunch" || command === "opening") {
      if (command === "opening" && value(form, "confirmed") !== "true") throw new TimeBankError("Confirma o saldo anterior e a data de referência.");
      const result = await configureBank(actor, value(form, "userId"), number(form, "revision"), command, { lunchMinutes: value(form, "lunchMinutes") ? number(form, "lunchMinutes") : undefined, applyExisting: value(form, "applyExisting") === "true", through: value(form, "through"), amount: value(form, "amount"), reason: value(form, "reason") });
      if (command === "lunch") success = `Pausa guardada. ${result.changedDays} dia(s) recalculado(s), ${result.automaticDays} tratado(s) automaticamente. Janeiro de 2026 mantém 1 hora. Aprovações anteriores preservadas.`;
    } else if (command === "payment") {
      if (value(form, "confirmed") !== "true") throw new TimeBankError("Confirma que as horas já foram pagas e devem ser descontadas do banco.");
      await recordBankPayment(actor, value(form, "userId"), value(form, "day"), value(form, "amount"), value(form, "reason"), value(form, "requestId"));
      success = "Horas pagas registadas e descontadas do banco. As horas trabalhadas foram mantidas.";
    } else if (command === "adjust") {
      if (value(form, "confirmed") !== "true") throw new TimeBankError("Confirma o ajuste manual.");
      await adjustBank(actor, value(form, "userId"), value(form, "day"), value(form, "amount"), value(form, "reason"), value(form, "requestId"));
    } else throw new TimeBankError("Operação indisponível.");
    revalidatePath("/departamentos/horas"); revalidatePath("/banco-horas");
    return { success };
  } catch (error) {
    if (error instanceof TimeBankError) return { error: error.message };
    console.error("Banco de horas:", error instanceof Error ? error.message : "Erro ao guardar");
    return { error: "Não foi possível concluir. Os campos foram mantidos; tenta novamente." };
  }
}

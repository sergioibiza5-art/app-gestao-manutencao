export const calibrationPeriodicities = ["Mensal", "Trimestral", "Quadrimestral", "Semestral", "Anual", "Bienal", "Trienal", "Quinquenal"];

export function calibrationDescription(description: string | null | undefined, periodicity?: string | null) {
  const title = description?.trim() || "Calibração";
  const legacyPeriodicity = calibrationPeriodicities.find(value => value.toLocaleLowerCase("pt-PT") === title.toLocaleLowerCase("pt-PT"));
  return { title: legacyPeriodicity ? "Calibração" : title, periodicity: periodicity?.trim() || legacyPeriodicity || null };
}

export const calibrationImportTemplate = "codigo_equipamento;equipamento;descricao;periodicidade;numero_certificado;data_calibracao;proxima_validade;resultado;aprovado;link_certificado;nome_ficheiro;notas\nEQ-001;Nome do equipamento;Calibração;Anual;CERT-001;2026-01-10;2027-01-10;Conforme;sim;https://...;certificado.pdf;\n";

export const gasCatalogVersion = "2026-12-03";
export const gasGwpSourceUrl =
  "https://www.environmental-agency.gi/environmental-protection/ozone-depleting-substances";
export const gasRegulationUrl =
  "https://eur-lex.europa.eu/eli/reg/2024/573/oj?locale=pt";

const values = [
  ["R32", 675],
  ["R134a", 1430],
  ["R404A", 3922],
  ["R407C", 1774],
  ["R410A", 2088],
  ["R507A", 3985],
] as const;

export const gasCatalog = values.map(([gas, gwp]) => ({
  gas,
  gwp,
  annex: "I" as const,
  source: `${gas}: PAG100 ${gwp}. Regulamento (UE) 2024/573, anexos I e VI; tabela Environmental Agency Gibraltar: ${gasGwpSourceUrl} (catálogo ${gasCatalogVersion}).`,
}));

export function selectedGasPreset(value: string) {
  if (!value || value === "MANUAL") return null;
  const preset = gasCatalog.find((p) => p.gas === value);
  if (!preset)
    throw new Error(
      "Gás predefinido inválido. Seleciona um gás da lista ou a opção manual.",
    );
  return preset;
}

export type CircuitGasValues = {
  gas: string;
  annex: string;
  gwp: string;
  gwpSource: string;
};
export function initialGasPreset(value: CircuitGasValues) {
  if (!value.gas) return "";
  const preset = gasCatalog.find(
    (p) =>
      p.gas === value.gas &&
      p.annex === value.annex &&
      String(p.gwp) === value.gwp &&
      p.source === value.gwpSource,
  );
  // Keep historical/manual data unchanged until a user explicitly selects a preset.
  return preset?.gas || "MANUAL";
}

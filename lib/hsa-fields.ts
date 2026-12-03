export const reportKinds = {
  MATRIX: "Matriz de consumos",
  SEVESO: "Comunicação de acidentes graves",
  FGAS: "Gases fluorados",
};
export const datasetLabels: Record<string, string> = {
  CHEMICALS: "Produtos químicos",
  GASES: "Circuitos de gás",
  EVENTS: "Intervenções de gás",
  WATER: "Água",
  ELECTRICITY: "Eletricidade",
  GASOLINE: "Gasolina",
  DIESEL: "Gasóleo",
  VEHICLE_ELECTRICITY: "Carregamentos elétricos",
};
export const datasets: Record<string, Record<string, string>> = {
  CHEMICALS: {
    name: "Produto",
    reference: "Referência",
    fdsDate: "Data FDS",
    hazards: "Advertências de perigo",
    categories: "Classificação Seveso",
    applicable: "Seveso aplicável",
    ler: "LER recomendado",
    quantity: "Entradas (unidade de stock)",
    unit: "Unidade de stock",
    packageQuantity: "Quantidade por embalagem",
    measure: "Tipo de medida",
    total: "Total L ou kg",
    maximumTonnes: "Máximo (toneladas)",
    physicalState: "Estado físico",
    storage: "Armazenagem",
    designated: "Substância designada",
    H: "Secção H",
    P: "Secção P",
    E: "Secção E",
    O: "Secção O",
    ghs01: "GHS01",
    ghs02: "GHS02",
    ghs03: "GHS03",
    ghs04: "GHS04",
    ghs05: "GHS05",
    ghs06: "GHS06",
    ghs07: "GHS07",
    ghs08: "GHS08",
    ghs09: "GHS09",
  },
  GASES: {
    equipment: "Equipamento",
    circuit: "Circuito",
    gas: "Gás",
    kg: "Carga nominal (kg)",
    co2: "t CO2eq",
    openingKg: "Existente em 1 de janeiro (kg)",
    chargedKg: "Carregado (kg)",
    recoveredKg: "Recuperado (kg)",
    lostKg: "Perda conhecida (kg)",
    same: "Recuperado: mesmo equipamento",
    other: "Recuperado: outro equipamento",
    recycle: "Recuperado: reciclagem",
    reclaim: "Recuperado: valorização",
    destroy: "Recuperado: destruição",
  },
  EVENTS: {
    equipment: "Equipamento",
    circuit: "Circuito",
    gas: "Gás",
    kind: "Intervenção",
    date: "Data",
    chargedKg: "Carregado (kg)",
    recoveredKg: "Recuperado (kg)",
    lostKg: "Perda (kg)",
    lossMethod: "Método da perda",
    company: "Empresa",
    technician: "Técnico",
    certificate: "Certificado",
    description: "Trabalho realizado",
  },
};
for (const k of [
  "WATER",
  "ELECTRICITY",
  "GASOLINE",
  "DIESEL",
  "VEHICLE_ELECTRICITY",
])
  datasets[k] = {
    month: "Mês",
    quantity: "Quantidade",
    unit: "Unidade",
    cost: "Custo sem IVA",
    invoice: "Fatura",
    notes: "Observações",
  };
export type HsaMapping = {
  dataset: string;
  field: string;
  sheet: string;
  cell: string;
  rows: number;
};

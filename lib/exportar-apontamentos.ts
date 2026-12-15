import * as XLSX from "xlsx";
import type { ControleKm, Frota } from "@/lib/supabase/hooks";
import { analisarApontamentos, calcularLacunasKm, resumirCoberturaKm } from "@/lib/frota-alertas";

type Relatorio = {
  frota: Pick<Frota, "id" | "placa" | "modelo" | "gera_alerta">;
  apontamentos: ControleKm[];
  funcionarios: { id: string; nome: string }[];
  periodo: { ini: string; fim: string } | null;
  ordem: "km" | "data";
};

function dataHora(valor: string | null) {
  if (!valor || !Number.isFinite(new Date(valor).getTime())) return "";
  return new Date(valor).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

export function criarRelatorioApontamentos({ frota, apontamentos, funcionarios, periodo, ordem }: Relatorio) {
  const porId = new Map(apontamentos.map(a => [a.id, a]));
  const nomes = new Map(funcionarios.map(p => [p.id, p.nome]));
  const resumo = resumirCoberturaKm(apontamentos);
  const { inconsistencias, informativos } = analisarApontamentos(frota.gera_alerta === false ? [] : apontamentos);
  const lacunas = frota.gera_alerta === false ? [] : calcularLacunasKm(apontamentos);
  const lacunaPorId = new Map(lacunas.map(l => [l.proximoId, l]));
  const base = () => ({
    Tipo: "", Placa: frota.placa, Modelo: frota.modelo, Funcionário: "",
    "Início (Brasília)": "", "Fim (Brasília)": "",
    "KM inicial": null as number | null, "KM final": null as number | null, "Distância (km)": null as number | null,
    Status: "", Destino: "", Motivo: "", Observação: "", Ocorrência: "", Divergências: "", Informativos: "", "Registro de origem": "",
  });
  const linhaLacuna = (l: typeof lacunas[number]) => ({
    ...base(), Tipo: "Lacuna", "Início (Brasília)": dataHora(porId.get(l.anteriorId)?.data_fim ?? null),
    "Fim (Brasília)": dataHora(porId.get(l.proximoId)?.data_inicio ?? null),
    "KM inicial": l.kmInicio, "KM final": l.kmFim, "Distância (km)": l.lacunaKm,
    Status: "Sem apontamento", "Registro de origem": `${l.anteriorId} → ${l.proximoId}`,
  });
  const historico: ReturnType<typeof base>[] = [];
  for (const a of apontamentos) {
    historico.push({
      ...base(), Tipo: "Apontamento", Funcionário: nomes.get(a.usuario_id) ?? "—",
      "Início (Brasília)": dataHora(a.data_inicio), "Fim (Brasília)": dataHora(a.data_fim),
      "KM inicial": a.km_inicial, "KM final": a.km_final,
      "Distância (km)": a.km_final == null ? null : a.km_final - a.km_inicial,
      Status: a.status === "finalizado" ? "Finalizado" : "Em andamento",
      Destino: a.destino ?? "", Motivo: a.motivo ?? "", Observação: a.observacao ?? "", Ocorrência: a.ocorrencia ?? "",
      Divergências: (inconsistencias.get(a.id) ?? []).join("; "), Informativos: (informativos.get(a.id) ?? []).join("; "),
      "Registro de origem": a.id,
    });
    const lacuna = lacunaPorId.get(a.id);
    if (lacuna) historico.push(linhaLacuna(lacuna));
  }
  const workbook = XLSX.utils.book_new();
  const sheetResumo = XLSX.utils.aoa_to_sheet([
    ["Relatório de apontamentos e lacunas"],
    ["Placa", frota.placa], ["Modelo", frota.modelo],
    ["Período", periodo ? `${periodo.ini.split("-").reverse().join("/")} a ${periodo.fim.split("-").reverse().join("/")}` : "Todo o histórico"],
    ["Ordenação", ordem === "km" ? "KM — maior para menor" : "Data do apontamento — mais recentes primeiro"],
    ["Escopo", "Relatório completo do período selecionado"], ["Fuso horário", "Brasília (America/Sao_Paulo)"],
    ["Apontamentos", apontamentos.length], ["Apontamentos com divergências", inconsistencias.size], ["Intervalos sem apontamentos", lacunas.length],
    ["KM total percorrido", resumo.kmTotalPercorrido], ["Menor KM inicial", resumo.menorKmInicial], ["Maior KM final", resumo.maiorKmFinal],
    ["KM do intervalo", resumo.intervaloCoberto], ["KM não cobertos", resumo.diferenca == null ? null : Math.abs(resumo.diferenca)],
    ["Gera alerta", frota.gera_alerta === false ? "Não" : "Sim"],
  ]);
  sheetResumo["!cols"] = [{ wch: 38 }, { wch: 65 }];
  XLSX.utils.book_append_sheet(workbook, sheetResumo, "Resumo");
  for (const [nome, dados] of [["Histórico", historico], ["Lacunas", lacunas.map(linhaLacuna)]] as const) {
    const sheet = XLSX.utils.json_to_sheet(dados, { header: Object.keys(base()) });
    sheet["!cols"] = [14, 12, 40, 35, 23, 23, 14, 14, 17, 20, 35, 35, 45, 35, 65, 65, 78].map(wch => ({ wch }));
    sheet["!autofilter"] = { ref: sheet["!ref"]! };
    XLSX.utils.book_append_sheet(workbook, sheet, nome);
  }
  return workbook;
}

export function baixarRelatorioApontamentos(dados: Relatorio) {
  const placa = dados.frota.placa.replace(/[^a-zA-Z0-9-]/g, "");
  const periodo = dados.periodo ? `${dados.periodo.ini}_${dados.periodo.fim}` : "historico-completo";
  XLSX.writeFile(criarRelatorioApontamentos(dados), `Apontamentos_${placa}_${periodo}.xlsx`);
}

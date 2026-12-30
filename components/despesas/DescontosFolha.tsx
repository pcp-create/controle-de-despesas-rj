"use client";

import { useState } from "react";
import * as XLSX from "xlsx";
import { formatCurrency } from "@/lib/helpers";
import type { Despesa, Profile } from "@/lib/supabase/hooks";

export default function DescontosFolha({ despesas, profiles }: { despesas: Despesa[]; profiles: Profile[] }) {
  const [competencia, setCompetencia] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()));
  const itens = despesas.filter(d => d.competencia_desconto?.slice(0, 7) === competencia && d.status_aprovacao === "AprovadoGestor" && d.valor_desconto_funcionario != null);
  const totais = itens.reduce((mapa, d) => {
    mapa.set(d.tecnico_id, (mapa.get(d.tecnico_id) ?? 0) + Number(d.valor_desconto_funcionario));
    return mapa;
  }, new Map<string, number>());
  const nome = (id: string) => profiles.find(p => p.id === id)?.nome ?? id;
  const linhas = Array.from(totais.entries()).sort(([a], [b]) => nome(a).localeCompare(nome(b), "pt-BR"));
  function exportar() {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(linhas.map(([id, valor]) => ({ Funcionário: nome(id), "ID do funcionário": id, "Diferença para desconto": Math.round(valor * 100) / 100 }))), "Resumo");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(itens.map(d => ({ Funcionário: nome(d.tecnico_id), "ID do funcionário": d.tecnico_id, "ID da despesa": d.id, Cliente: d.cliente, OS: d.numero_os, Parcela: d.parcela_atual, "Valor original": Number(d.valor), "Pagamento pela empresa": Number(d.valor_aprovado_empresa), "Diferença para desconto": Number(d.valor_desconto_funcionario), "Comentário do desconto": d.comentario_desconto ?? "" }))), "Detalhes");
    XLSX.writeFile(workbook, `descontos-folha-${competencia}.xlsx`);
  }
  return <details className="rounded-xl border border-border bg-white p-4">
    <summary className="cursor-pointer font-semibold">Descontos por funcionário para folha</summary>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <label htmlFor="competencia-desconto" className="text-sm">Mês da aprovação</label>
      <input id="competencia-desconto" type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} className="rounded-lg border border-input px-3 py-2 text-sm" />
      {linhas.length > 0 && <button type="button" onClick={exportar} className="rounded-lg border border-input px-3 py-2 text-sm">Exportar planilha</button>}
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Valores para conferência e lançamento em folha; o desconto não é executado automaticamente.</p>
    {linhas.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nenhum desconto neste mês.</p> : <div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th>Funcionário</th><th className="text-right">Diferença para desconto</th></tr></thead><tbody>{linhas.map(([id, valor]) => <tr key={id} className="border-t border-border"><td className="py-2">{nome(id)}</td><td className="text-right">{formatCurrency(valor)}</td></tr>)}</tbody></table></div>}
  </details>;
}

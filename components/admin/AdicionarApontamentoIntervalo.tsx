"use client";

import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";

type Props = {
  frota: { id: string; placa: string };
  intervalo: { kmInicio: number; kmFim: number; usuarioId: string };
  funcionarios: { id: string; nome: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
};

export default function AdicionarApontamentoIntervalo({ frota, intervalo, funcionarios, onClose, onSaved }: Props) {
  const [form, setForm] = useState({ usuario_id: intervalo.usuarioId, data_inicio: "", data_fim: "", destino: "", motivo: "", observacao: "" });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const inputClass = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm";

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setErro("");
    const inicio = new Date(form.data_inicio);
    const fim = new Date(form.data_fim);
    if (!Number.isFinite(inicio.getTime()) || !Number.isFinite(fim.getTime()) || fim < inicio) {
      setErro("Informe as datas e horários. O fim deve ser igual ou posterior ao início.");
      return;
    }
    setSalvando(true);
    try {
      const response = await fetch("/api/controle-km-admin", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, frota_id: frota.id, km_inicial: intervalo.kmInicio, km_final: intervalo.kmFim, data_inicio: inicio.toISOString(), data_fim: fim.toISOString() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Não foi possível salvar o apontamento.");
      await onSaved();
      onClose();
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível salvar o apontamento.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="novo-apontamento-titulo" className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-background shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 id="novo-apontamento-titulo" className="font-semibold">Adicionar apontamento</h2>
          <button type="button" onClick={onClose} disabled={salvando} aria-label="Fechar" className="rounded-lg p-1.5 hover:bg-muted"><X className="h-5 w-5" /></button>
        </div>
        <form onSubmit={salvar} className="flex flex-col gap-4 p-5">
          <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
            <strong>{frota.placa}</strong> · KM {intervalo.kmInicio.toLocaleString("pt-BR")} → {intervalo.kmFim.toLocaleString("pt-BR")}<br />
            {(intervalo.kmFim - intervalo.kmInicio).toLocaleString("pt-BR")} km no intervalo selecionado
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Funcionário *
            <select required value={form.usuario_id} onChange={e => setForm({ ...form, usuario_id: e.target.value })} className={inputClass}>
              <option value="">Selecione</option>
              {funcionarios.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium">Início *
              <input type="datetime-local" required value={form.data_inicio} onChange={e => setForm({ ...form, data_inicio: e.target.value })} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">Fim *
              <input type="datetime-local" required value={form.data_fim} onChange={e => setForm({ ...form, data_fim: e.target.value })} className={inputClass} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Informe quando o trajeto ocorreu. Sobreposições de horário são apenas informativas.</p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Destino *
            <input required maxLength={500} value={form.destino} onChange={e => setForm({ ...form, destino: e.target.value })} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Motivo *
            <input required maxLength={500} value={form.motivo} onChange={e => setForm({ ...form, motivo: e.target.value })} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">Observação
            <textarea maxLength={2000} rows={2} value={form.observacao} onChange={e => setForm({ ...form, observacao: e.target.value })} className={inputClass} />
          </label>
          {erro && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">{erro}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={salvando} onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancelar</button>
            <button disabled={salvando} type="submit" className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-white disabled:opacity-50">
              {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {salvando ? "Salvando..." : "Salvar apontamento"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

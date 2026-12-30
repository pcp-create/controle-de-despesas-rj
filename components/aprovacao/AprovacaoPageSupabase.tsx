"use client";

import DescontosFolha from "@/components/despesas/DescontosFolha";
import { MoneyInput } from "@/components/ui/money-input";
import { motivoBloqueioAprovacao } from "@/lib/aprovacao-regras";

import { useState, useMemo, useEffect, useRef } from "react";
import { useFiltrosPersistidos } from "@/lib/supabase/use-filtros-persistidos";
import type { FiltrosAprovacao } from "@/lib/supabase/use-filtros-persistidos";
import { useAppStore } from "@/lib/store";
import { useDespesas, useTiposDespesa, useProfiles, type Despesa } from "@/lib/supabase/hooks";
import { registrarAuditoria } from "@/lib/supabase/audit";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, formatDate, getStatusGeral, statusGeralConfig, pagamentoTipoConfig } from "@/lib/helpers";
import DespesaExpandida from "@/components/despesas/DespesaExpandida";
import {
  Search,
  Filter,
  CheckCircle,
  XCircle,
  ChevronDown,
  MessageSquare,
  Layers,
} from "lucide-react";

const statusAprovacaoConfig = {
  AguardandoGestor: { label: "Aguardando Aprovação", color: "bg-warning/10 text-warning" },
  AprovadoGestor:   { label: "Aprovado",             color: "bg-success/10 text-success" },
  Reprovado:        { label: "Devolvido para ajuste", color: "bg-destructive/10 text-destructive" },
};

// ─── Tipo de agrupamento ──────────────────────────────────────────────────────
interface GrupoDespesa {
  chave: string;
  despesaPrincipal: Despesa;
  parcelas: Despesa[];
  valorTotal: number;
  parcelado: boolean;
  numeroParcelas: number;
}

export default function AprovacaoPageSupabase() {
  const { currentUser, loadSupabaseData } = useAppStore();
  const { despesas, isLoading, mutate } = useDespesas(undefined, currentUser?.perfil);
  const { tiposDespesa } = useTiposDespesa();
  const { profiles } = useProfiles();
  
  const { filtrosSalvos: filtrosApr, carregado: carregadoApr, salvar: salvarApr } = useFiltrosPersistidos<FiltrosAprovacao>(currentUser?.id, "aprovacao");
  const aplicadoApr = useRef(false);

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("AguardandoGestor");
  const [filterFuncionario, setFilterFuncionario] = useState<string>("todos");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Restaurar filtros salvos ao montar
  // Restaurar filtros salvos ao montar — roda uma única vez quando carregado=true
  useEffect(() => {
    if (!carregadoApr || aplicadoApr.current) return;
    aplicadoApr.current = true;
    if (!filtrosApr) return;
    setFilterStatus(filtrosApr.filterStatus);
    setFilterFuncionario(filtrosApr.filterFuncionario);
  }, [carregadoApr, filtrosApr]);

  // Salvar ao alterar filtros
  useEffect(() => {
    if (!carregadoApr || !aplicadoApr.current) return;
    salvarApr({ filterStatus, filterFuncionario });
  }, [filterStatus, filterFuncionario]); // eslint-disable-line react-hooks/exhaustive-deps
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; msg: string } | null>(null);
  const [feedbackSaindo, setFeedbackSaindo] = useState(false);
  useEffect(() => {
    setFeedbackSaindo(false);
    if (!feedback) return;
    const duracao = feedback.type === "error" ? 6000 : 3000;
    const sair = window.setTimeout(() => setFeedbackSaindo(true), duracao);
    const remover = window.setTimeout(() => setFeedback(null), duracao + 250);
    return () => {
      window.clearTimeout(sair);
      window.clearTimeout(remover);
    };
  }, [feedback]);

  const [reprovandoChave, setReprovandoChave] = useState<string | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [parcialChave, setParcialChave] = useState<string | null>(null);
  const [valorDesconto, setValorDesconto] = useState("");
  const [comentarioDesconto, setComentarioDesconto] = useState("");
  const [aprovacaoChave, setAprovacaoChave] = useState<string | null>(null);
  const [observacaoAprovacao, setObservacaoAprovacao] = useState("");
  const [salvandoParcial, setSalvandoParcial] = useState(false);

  const aprovacoesEmAndamento = useRef(new Set<string>());
  const [aprovando, setAprovando] = useState<Set<string>>(new Set());

  // ─── Agrupa despesas parceladas pelo grupo_parcela_id ────────────────────────
  const grupos = useMemo<GrupoDespesa[]>(() => {
    if (!currentUser) return [];

    const visiveis = despesas.filter((d) => {
      if (aprovando.has(d.grupo_parcela_id ?? d.id)) return false;
      if (!d.status_erp || d.status_erp === "Rascunho") return false;
      // Gestor, administrador e financeiro visualizam todas as despesas enviadas
      if (
        currentUser.perfil === "administrador" ||
        currentUser.perfil === "gestor" ||
        currentUser.perfil === "financeiro"
      ) return true;
      // Funcionário vê apenas as próprias
      return d.tecnico_id === currentUser.id;
    });

    const mapa = new Map<string, Despesa[]>();
    for (const d of visiveis) {
      const chave = d.grupo_parcela_id ?? d.id;
      const lista = mapa.get(chave) ?? [];
      lista.push(d);
      mapa.set(chave, lista);
    }

    const resultado: GrupoDespesa[] = [];
    for (const [chave, lista] of mapa.entries()) {
      const ordenadas = lista.sort((a, b) => a.parcela_atual - b.parcela_atual);
      const principal = ordenadas[0];
      const valorTotal = ordenadas.reduce((acc, p) => acc + Number(p.valor), 0);
      const parcelado = principal.parcelado === true && lista.length > 1;

      resultado.push({
        chave,
        despesaPrincipal: principal,
        parcelas: ordenadas,
        valorTotal,
        parcelado,
        numeroParcelas: parcelado ? lista.length : 1,
      });
    }

    return resultado
      .filter((g) => {
        const d = g.despesaPrincipal;
        if (filterStatus !== "todos" && d.status_aprovacao !== filterStatus) return false;
        if (filterFuncionario !== "todos" && d.tecnico_id !== filterFuncionario) return false;
        if (search) {
          const term = search.toLowerCase();
          const tipo = tiposDespesa.find((t) => t.id === d.tipo_despesa_id);
          const tecnico = profiles.find((p) => p.id === d.tecnico_id);
          return (
            d.cliente.toLowerCase().includes(term) ||
            d.numero_os.toLowerCase().includes(term) ||
            (tipo?.nome || "").toLowerCase().includes(term) ||
            (tecnico?.nome || "").toLowerCase().includes(term)
          );
        }
        return true;
      })
      .sort((a, b) =>
        new Date(b.despesaPrincipal.created_at).getTime() -
        new Date(a.despesaPrincipal.created_at).getTime()
      );
  }, [despesas, aprovando, currentUser, profiles, search, filterStatus, filterFuncionario, tiposDespesa]);

  // Funcionários que têm despesas visíveis (para o select de filtro)
  const isGestorOuAdmin = currentUser?.perfil === "gestor" || currentUser?.perfil === "administrador" || currentUser?.perfil === "financeiro";
  const funcionariosComDespesas = useMemo(() => {
    if (!isGestorOuAdmin) return [];
    const ids = new Set(despesas.filter((d) => d.status_erp && d.status_erp !== "Rascunho").map((d) => d.tecnico_id));
    return profiles.filter((p) => ids.has(p.id)).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [despesas, profiles, isGestorOuAdmin]);

  const pendentes = grupos.filter((g) => g.despesaPrincipal.status_aprovacao === "AguardandoGestor").length;

  // Retira o grupo da fila imediatamente; cada gravação segue independente das demais.
  const handleAprovar = async (grupo: GrupoDespesa, observacao = "") => {
    if (!currentUser || aprovacoesEmAndamento.current.has(grupo.chave)) return;
    const bloqueio = grupo.parcelas.map(p => motivoBloqueioAprovacao(currentUser, p.tecnico_id, profiles.find(u => u.id === p.tecnico_id)?.perfil)).find(Boolean);
    if (bloqueio) { setFeedback({ type: "error", msg: bloqueio }); return; }
    const supabase = createClient();
    if (!supabase) { setFeedback({ type: "error", msg: "Supabase não disponível" }); return; }

    aprovacoesEmAndamento.current.add(grupo.chave);
    setAprovando(new Set(aprovacoesEmAndamento.current));
    setExpandedId((atual) => atual === grupo.chave ? null : atual);
    setFeedback(null);
    const ids = grupo.parcelas.map((p) => p.id);
    const campos = {
      status_aprovacao: "AprovadoGestor" as const,
      status_erp: "AprovadoGestorERPAtualizado" as const,
      gestor_aprovador_id: currentUser.id,
      data_aprovacao: new Date().toISOString(),
      observacao_aprovacao: observacao.trim() || null,
    };

    try {
      // Uma única requisição para todas as parcelas, em vez de uma por parcela.
      const { data, error } = await supabase.from("despesas")
        .update(campos).in("id", ids).select("id");
      if (error) throw new Error(error.message);
      if (data?.length !== ids.length) {
        void mutate().catch(console.error);
        throw new Error("Não foi possível confirmar a aprovação de todas as parcelas. Confira suas permissões.");
      }
    } catch (error) {
      setFeedback({ type: "error", msg: `Aprovação não concluída (${grupo.despesaPrincipal.cliente || grupo.chave}): ${error instanceof Error ? error.message : "Falha de conexão. Tente novamente."}` });
      aprovacoesEmAndamento.current.delete(grupo.chave);
      setAprovando(new Set(aprovacoesEmAndamento.current));
      return;
    }

    // Mescla apenas este grupo; aprovações simultâneas não sobrescrevem umas às outras.
    try {
      await mutate((atuais) => atuais?.map((d) => ids.includes(d.id) ? { ...d, ...campos } : d), { revalidate: false });
    } catch (error) {
      console.error(error);
      setFeedback({ type: "error", msg: "Aprovação salva, mas não foi possível atualizar a lista. Atualize a página." });
      void mutate().catch(console.error);
    } finally {
      aprovacoesEmAndamento.current.delete(grupo.chave);
      setAprovando(new Set(aprovacoesEmAndamento.current));
    }
    setFeedback((atual) => atual?.type === "error" ? atual : {
      type: "success",
      msg: "Despesa aprovada",
    });
    // Auditoria não bloqueia a próxima aprovação nem desfaz uma gravação confirmada.
    void registrarAuditoria({
      acao: "APPROVE", entidade: "despesa", entidadeId: grupo.chave,
      usuarioId: currentUser.id,
      detalhes: grupo.parcelado
        ? `Grupo de ${grupo.numeroParcelas} parcelas aprovado pelo gestor${observacao.trim() ? `; observação: ${observacao.trim()}` : ""}`
        : `Despesa aprovada pelo gestor${observacao.trim() ? `; observação: ${observacao.trim()}` : ""}`,
    }).catch(console.error);
  };

  // Reprova todas as parcelas do grupo
  const handleReprovar = async (grupo: GrupoDespesa) => {
    if (!justificativa.trim()) {
      setFeedback({ type: "error", msg: "Informe o motivo da devolução" });
      return;
    }

    const supabase = createClient();
    if (!supabase) { setFeedback({ type: "error", msg: "Supabase não disponível" }); return; }

    for (const parcela of grupo.parcelas) {
      const { error } = await supabase
        .from("despesas")
        .update({
          // Retorna ao criador para correção mantendo status "Reprovado" visível
          status_aprovacao: "Reprovado",
          status_erp: "Rascunho",
          gestor_aprovador_id: currentUser?.id ?? null,
          data_aprovacao: new Date().toISOString(),
          justificativa_reprovacao: justificativa,
        })
        .eq("id", parcela.id);

      if (error) { setFeedback({ type: "error", msg: error.message }); return; }
    }

    await registrarAuditoria({
      acao: "REJECT",
      entidade: "despesa",
      entidadeId: grupo.chave,
      usuarioId: currentUser?.id || "sistema",
      detalhes: grupo.parcelado
        ? `Grupo de ${grupo.numeroParcelas} parcelas reprovado e retornado ao criador: ${justificativa}`
        : `Despesa reprovada e retornada ao criador: ${justificativa}`,
    });

    const msg = grupo.parcelado
      ? `${grupo.numeroParcelas} parcelas devolvidas para ajuste`
      : "Despesa devolvida para ajuste";
    setFeedback({ type: "success", msg });
    setReprovandoChave(null);
    setJustificativa("");
    await mutate();
  };

  const handleDescontarFuncionario = async (grupo: GrupoDespesa) => {
    if (salvandoParcial) return;
    const valor = Number(valorDesconto);
    if (!valorDesconto || !Number.isFinite(valor) || valor <= 0 || Math.round(valor * 100) > Math.round(grupo.valorTotal * 100)) {
      setFeedback({ type: "error", msg: "Informe um desconto maior que zero e no máximo igual ao total da despesa." });
      return;
    }
    const bloqueio = motivoBloqueioAprovacao(currentUser, grupo.despesaPrincipal.tecnico_id, profiles.find(p => p.id === grupo.despesaPrincipal.tecnico_id)?.perfil);
    if (bloqueio) { setFeedback({ type: "error", msg: bloqueio }); return; }
    const supabase = createClient();
    if (!supabase) { setFeedback({ type: "error", msg: "Supabase não disponível" }); return; }
    setSalvandoParcial(true);
    try {
      const { error } = await supabase.rpc("descontar_funcionario_despesa", { p_despesa_id: grupo.despesaPrincipal.id, p_valor_desconto: valor, p_comentario: comentarioDesconto.trim() || null });
      if (error) throw error;
      setParcialChave(null);
      setValorDesconto("");
      setComentarioDesconto("");
      setFeedback({ type: "success", msg: "Desconto do funcionário registrado com sucesso." });
      await mutate();
    } catch (error) {
      setFeedback({ type: "error", msg: error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "Não foi possível registrar o desconto do funcionário." });
    } finally { setSalvandoParcial(false); }
  };


  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-foreground">Aprovação de Despesas</h1>
          <p className="text-sm text-muted-foreground">
            {pendentes} despesa(s) aguardando aprovação
          </p>
        </div>
      </div>

      {aprovando.size > 0 && (
        <div role="status" className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-primary">
          Confirmando {aprovando.size} aprovação(ões) em segundo plano. Você pode continuar aprovando outras despesas. Mantenha esta página aberta até concluir.
        </div>
      )}

      {/* Notificação visível mesmo com a despesa expandida no fim da página. */}
      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          aria-live={feedback.type === "error" ? "assertive" : "polite"}
          aria-atomic="true"
          className={`${feedbackSaindo ? "animate-out fade-out slide-out-to-bottom-2" : "animate-in fade-in slide-in-from-bottom-2"} duration-250 ease-out motion-reduce:animate-none fixed left-1/2 bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:bottom-6 z-[100] -translate-x-1/2 w-max max-w-[calc(100vw-2rem)] flex items-center gap-3 rounded-xl px-5 py-3 text-sm font-medium text-white shadow-lg ${
            feedback.type === "success" ? "bg-green-600/80 backdrop-blur-sm" : "bg-red-600/80 backdrop-blur-sm"
          }`}
        >
          {feedback.type === "success" ? <CheckCircle className="h-5 w-5 shrink-0" /> : <XCircle className="h-5 w-5 shrink-0" />}
          <span>{feedback.msg}</span>
        </div>
      )}

      {isGestorOuAdmin && <DescontosFolha despesas={despesas} profiles={profiles} />}

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por funcionário, cliente, OS..."
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-white text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        {/* Filtro por funcionário — visível apenas para gestor/admin */}
        {isGestorOuAdmin && funcionariosComDespesas.length > 0 && (
          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <select
              value={filterFuncionario}
              onChange={(e) => setFilterFuncionario(e.target.value)}
              className="pl-9 pr-8 py-2 rounded-lg border border-input bg-white text-sm focus:outline-none focus:ring-2 focus:ring-ring appearance-none min-w-[180px]"
            >
              <option value="todos">Todos os Funcionários</option>
              {funcionariosComDespesas.map((p) => (
                <option key={p.id} value={p.id}>{p.nome}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          </div>
        )}

        <div className="relative">
          <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="pl-9 pr-8 py-2 rounded-lg border border-input bg-white text-sm focus:outline-none focus:ring-2 focus:ring-ring appearance-none"
          >
            <option value="todos">Todos os Status</option>
            <option value="AguardandoGestor">Aguardando Aprovação</option>
            <option value="AprovadoGestor">Aprovados</option>
            <option value="Reprovado">Devolvidos para ajuste</option>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Lista */}
      {grupos.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
            <CheckCircle className="w-8 h-8 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold text-foreground">Nenhuma despesa para aprovar</h3>
          <p className="text-sm text-muted-foreground mt-1">As despesas pendentes aparecerão aqui</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {grupos.map((grupo) => {
            const d = grupo.despesaPrincipal;
            const tipo        = tiposDespesa.find((t) => t.id === d.tipo_despesa_id);
            const funcionario = profiles.find((p) => p.id === d.tecnico_id);
            const gestor      = profiles.find((p) => p.id === d.gestor_aprovador_id);
            const sg          = getStatusGeral(d.status_erp, d.status_aprovacao);
            const status      = statusGeralConfig[sg];
            const isExpanded  = expandedId === grupo.chave;
            const isReprovando = reprovandoChave === grupo.chave;
            const isParcial = parcialChave === grupo.chave;
            const isAprovandoComObservacao = aprovacaoChave === grupo.chave;

            return (
              <div key={grupo.chave} className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
                {/* Cabeçalho do card */}
                <button
                  onClick={() => setExpandedId(isExpanded ? null : grupo.chave)}
                  className="w-full p-4 flex items-center gap-3 text-left"
                >
                  {/* Avatar técnico */}
                  <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm shrink-0 uppercase">
                    {funcionario?.nome?.[0] ?? "?"}
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Linha 1: tipo + badge parcelas + valor total */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-foreground truncate">{tipo?.nome || "Despesa"}</span>
                        {grupo.parcelado && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">
                            <Layers className="w-3 h-3" />
                            {grupo.numeroParcelas}x
                          </span>
                        )}
                      </div>
                      <span className="text-base font-bold text-foreground shrink-0">
                        {formatCurrency(grupo.valorTotal)}
                      </span>
                    </div>
                    {/* Linha 2: técnico • cliente • OS • data • valor/parcela */}
                    <div className="flex items-center gap-2 mt-0.5 text-sm text-muted-foreground flex-wrap">
                      <span className="font-medium text-foreground/70">{funcionario?.nome ?? "-"}</span>
                      {d.cliente && <><span>•</span><span>{d.cliente}</span></>}
                      {d.numero_os && <><span>•</span><span>{d.numero_os}</span></>}
                      <span>•</span>
                      <span>{formatDate(d.data_despesa)}</span>
                      {grupo.parcelado && (
                        <>
                          <span>•</span>
                          <span className="text-primary font-medium">
                            {formatCurrency(grupo.valorTotal / grupo.numeroParcelas)}/parcela
                          </span>
                        </>
                      )}
                    </div>
                    {/* Linha 3: status + forma de pagamento */}
                    <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${status.color}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
                        {status.label}
                      </span>
                      {(() => {
                        const pc = pagamentoTipoConfig[d.pagamento_tipo ?? "cartao"];
                        return pc ? (
                          <span className={`inline-flex items-center text-xs font-medium px-2.5 py-1 rounded-full ${pc.color}`}>
                            {pc.label}
                          </span>
                        ) : null;
                      })()}
                    </div>
                  </div>

                  <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform shrink-0 ${isExpanded ? "rotate-180" : ""}`} />
                </button>

                {/* Detalhes expandidos — usa o mesmo componente de Todas as Despesas */}
                {isExpanded && (
                  <DespesaExpandida
                    d={d}
                    parcelas={grupo.parcelas}
                    parcelado={grupo.parcelado}
                    numeroParcelas={grupo.numeroParcelas}
                    profiles={profiles}
                    acoes={
                      <div className="w-full min-w-0 sm:w-auto flex flex-col gap-3">
                        {/* Formulário de reprovação */}
                        {isReprovando && (
                          <div className="p-3 rounded-lg bg-destructive/5 border border-destructive/20 space-y-2">
                            <label className="text-sm font-medium text-foreground flex items-center gap-2">
                              <MessageSquare className="w-4 h-4" />
                              Motivo da devolução
                              {grupo.parcelado && (
                                <span className="text-xs font-normal text-muted-foreground ml-1">
                                  (será aplicada às {grupo.numeroParcelas} parcelas)
                                </span>
                              )}
                            </label>
                            <textarea
                              value={justificativa}
                              onChange={(e) => setJustificativa(e.target.value)}
                              placeholder="Informe o que precisa ser ajustado..."
                              rows={2}
                              className="w-full px-3 py-2 rounded-lg border border-input bg-white text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                            />
                            <div className="flex gap-2">
                              <button
                                onClick={() => { setReprovandoChave(null); setJustificativa(""); }}
                                className="flex-1 py-2 rounded-lg border border-input text-sm hover:bg-muted transition"
                              >
                                Cancelar
                              </button>
                              <button
                                onClick={() => handleReprovar(grupo)}
                                className="flex-1 py-2 rounded-lg bg-destructive text-white text-sm hover:bg-destructive/90 transition font-medium"
                              >
                                Confirmar devolução
                              </button>
                            </div>
                          </div>
                        )}

                        {isParcial && (
                          <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 space-y-2">
                            <p className="text-sm">Valor total da despesa: <strong>{formatCurrency(grupo.valorTotal)}</strong></p>
                            <label htmlFor={`valor-desconto-${grupo.chave}`} className="block text-sm font-medium">Valor a descontar do funcionário</label>
                            <MoneyInput id={`valor-desconto-${grupo.chave}`} value={valorDesconto} onValueChange={setValorDesconto} className="w-full px-3 py-2 rounded-lg border border-input bg-white text-sm" />
                            <label htmlFor={`comentario-desconto-${grupo.chave}`} className="block text-sm font-medium">Comentário sobre o desconto (opcional)</label>
                            <textarea id={`comentario-desconto-${grupo.chave}`} value={comentarioDesconto} onChange={e => setComentarioDesconto(e.target.value)} maxLength={2000} rows={2} placeholder="Informe o motivo do desconto" className="w-full px-3 py-2 rounded-lg border border-input bg-white text-sm" />
                            <p className="text-sm">Pagamento pela empresa: <strong>{formatCurrency(Math.max(0, (Math.round(grupo.valorTotal * 100) - Math.round((Number(valorDesconto) || 0) * 100)) / 100))}</strong></p>
                            <p className="text-xs text-muted-foreground">O valor original será mantido na integração com o ERP. O desconto será registrado para a folha no mês desta aprovação.</p>
                            <div className="flex gap-2"><button type="button" onClick={() => setParcialChave(null)} disabled={salvandoParcial} className="flex-1 py-2 rounded-lg border border-input text-sm">Cancelar</button><button type="button" onClick={() => handleDescontarFuncionario(grupo)} disabled={salvandoParcial} className="flex-1 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50">{salvandoParcial ? "Salvando..." : "Confirmar desconto"}</button></div>
                          </div>
                        )}

                        {isAprovandoComObservacao && (
                          <div className="p-3 rounded-lg bg-success/5 border border-success/20 space-y-2">
                            <label htmlFor={`observacao-aprovacao-${grupo.chave}`} className="block text-sm font-medium">Observação da aprovação (opcional)</label>
                            <textarea id={`observacao-aprovacao-${grupo.chave}`} value={observacaoAprovacao} onChange={e => setObservacaoAprovacao(e.target.value)} maxLength={2000} rows={2} placeholder="Informe a justificativa da aprovação" className="w-full px-3 py-2 rounded-lg border border-input bg-white text-sm" />
                            <p className="text-xs text-muted-foreground">A observação ficará disponível para o funcionário.</p>
                            <div className="flex gap-2"><button type="button" onClick={() => { setAprovacaoChave(null); setObservacaoAprovacao(""); }} className="flex-1 py-2 rounded-lg border border-input text-sm">Cancelar</button><button type="button" onClick={() => { void handleAprovar(grupo, observacaoAprovacao); setAprovacaoChave(null); setObservacaoAprovacao(""); }} className="flex-1 py-2 rounded-lg bg-success text-white text-sm">Confirmar aprovação</button></div>
                          </div>
                        )}

                        {/* Botões de ação */}
                        <div className="flex flex-wrap items-stretch gap-1.5 sm:gap-2">
                          {d.status_aprovacao === "AguardandoGestor" && !isReprovando && !isParcial && !isAprovandoComObservacao && (
                            <>
                              <button
                                onClick={() => setReprovandoChave(grupo.chave)}
                                className="flex flex-1 basis-0 min-w-0 items-center justify-center gap-1 px-1.5 py-2 sm:flex-none sm:basis-auto sm:gap-1.5 sm:px-3 sm:py-1.5 rounded-lg border border-destructive/30 text-destructive text-xs sm:text-sm hover:bg-destructive/10 transition"
                              >
                                <XCircle className="hidden min-[380px]:block w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                <span className="min-w-0">{grupo.parcelado ? `Devolver ${grupo.numeroParcelas} parcelas para ajuste` : "Devolver para ajuste"}</span>
                              </button>
                              <button type="button" onClick={() => { setParcialChave(grupo.chave); setValorDesconto(""); setComentarioDesconto(""); }} disabled={!!motivoBloqueioAprovacao(currentUser, d.tecnico_id, funcionario?.perfil)} className="flex flex-1 basis-0 min-w-0 items-center justify-center px-3 py-2 rounded-lg border border-primary text-primary text-xs sm:text-sm disabled:opacity-40">Descontar funcionário</button>
                              <button
                                onClick={() => { setAprovacaoChave(grupo.chave); setObservacaoAprovacao(""); }}
                                disabled={!!motivoBloqueioAprovacao(currentUser, d.tecnico_id, funcionario?.perfil)}
                                title={motivoBloqueioAprovacao(currentUser, d.tecnico_id, funcionario?.perfil) ?? undefined}
                                className="flex flex-1 basis-0 min-w-0 items-center justify-center gap-1 px-1.5 py-2 sm:flex-none sm:basis-auto sm:gap-1.5 sm:px-3 sm:py-1.5 rounded-lg bg-success text-white text-xs sm:text-sm hover:bg-success/90 transition font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                <CheckCircle className="hidden min-[380px]:block w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                <span className="min-w-0">{grupo.parcelado ? `Aprovar ${grupo.numeroParcelas} Parcelas` : "Aprovar"}</span>
                              </button>
                            </>
                          )}

                        </div>
                      </div>
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


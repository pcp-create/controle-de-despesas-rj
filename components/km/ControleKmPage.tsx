"use client";

import { paraDataHoraLocal, dataHoraEditada } from "@/lib/datas-apontamento";

import { useState, useMemo, useEffect, useRef } from "react";
import { useControleKm, useFrotas, useProfiles, type ControleKm } from "@/lib/supabase/hooks";
import { useAppStore } from "@/lib/store";
import {
  Car,
  Play,
  Square,
  Search,
  Filter,
  ChevronDown,
  Gauge,
  Clock,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  X,
  Loader2,
  Trash2,
  Route,
  CalendarDays,
  User,
  Download,
  Pencil,
} from "lucide-react";

function formatDuracao(minutos: number | null): string {
  if (!minutos) return "—";
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  if (h === 0) return `${m}min`;
  return `${h}h ${m}min`;
}

function formatKm(val: number | null | undefined): string {
  if (val == null) return "—";
  return val.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 1 }) + " km";
}

function ElapsedTimer({ start }: { start: string }) {
  const [elapsed, setElapsed] = useState("");

  useEffect(() => {
    const calc = () => {
      const diff = Math.floor((Date.now() - new Date(start).getTime()) / 1000);
      const h = Math.floor(diff / 3600);
      const m = Math.floor((diff % 3600) / 60);
      const s = diff % 60;
      if (h > 0) {
        setElapsed(`${h}h ${String(m).padStart(2, "0")}min ${String(s).padStart(2, "0")}s`);
      } else if (m > 0) {
        setElapsed(`${m}min ${String(s).padStart(2, "0")}s`);
      } else {
        setElapsed(`${s}s`);
      }
    };
    calc();
    const t = setInterval(calc, 1000);
    return () => clearInterval(t);
  }, [start]);

  return <span className="font-mono text-sm text-warning font-semibold">{elapsed}</span>;
}

type ModalType = "iniciar" | "finalizar" | "delete" | "editar" | null;

const EMPTY_FORM = {
  frota_id: "",
  km_inicial: "",
  destino: "",
  motivo: "",
  observacao: "",
};

const EMPTY_FIN = {
  km_final: "",
  observacao: "",
  ocorrencia: "",
  houve_ocorrencia: false,
};

const EMPTY_EDIT = {
  data_inicio: "",
  data_fim: "",
  frota_id: "",
  km_inicial: "",
  km_final: "",
  destino: "",
  motivo: "",
  observacao: "",
  ocorrencia: "",
};

export default function ControleKmPage() {
  const { currentUser } = useAppStore();

  // Controle de perfil
  // Administrador, gestor e financeiro podem ver viagens de todos os funcionários
  const isGestorOuAdmin = currentUser?.perfil === "administrador" || currentUser?.perfil === "gestor";
  const isFinanceiro = currentUser?.perfil === "financeiro";
  const podeVerTodos = isGestorOuAdmin || isFinanceiro;

  const { registros, isLoading, iniciarKm, finalizarKm, deleteControleKm, editarKm } = useControleKm(
    podeVerTodos ? undefined : currentUser?.id
  );
  const { frotas } = useFrotas();
  const { profiles } = useProfiles();

  // Filtros
  const [search, setSearch] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<"todos" | "aberto" | "finalizado">("todos");
  const [filtroFrota, setFiltroFrota] = useState("");
  const [filtroFuncionario, setFiltroFuncionario] = useState("");

  // Modal
  const [modal, setModal] = useState<ModalType>(null);
  const [targetRegistro, setTargetRegistro] = useState<ControleKm | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [fin, setFin] = useState({ ...EMPTY_FIN });
  const [edit, setEdit] = useState({ ...EMPTY_EDIT });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; msg: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [mostrarListaVeiculos, setMostrarListaVeiculos] = useState(false);
  const [buscaVeiculo, setBuscaVeiculo] = useState("");
  const [filtroFrotaAberto, setFiltroFrotaAberto] = useState(false);
  const [filtroFrotaBusca, setFiltroFrotaBusca] = useState("");
  const [setupSql, setSetupSql] = useState<string | null>(null);

  // Verifica se a tabela controle_km existe no banco
  useEffect(() => {
    fetch("/api/setup-controle-km")
      .then((r) => r.json())
      .then((d) => { if (d.needsMigration) setSetupSql(d.sql); })
      .catch(() => {});
  }, []);

  const [kmAbertoConfirmacao, setKmAbertoConfirmacao] = useState<
    { id: string; usuario_nome: string; km_inicial: number; data_inicio: string; destino: string | null }[] | null
  >(null);

  // Registro aberto do usuário logado
  const registroAberto = useMemo(
    () => registros.find((r) => r.usuario_id === currentUser?.id && r.status === "aberto"),
    [registros, currentUser]
  );

  // Frotas ativas disponíveis (sem viagem aberta)
  const frotasComViagem = useMemo(
    () => new Set(registros.filter((r) => r.status === "aberto").map((r) => r.frota_id)),
    [registros]
  );

  // Veículos com viagem aberta de outro usuário continuam disponíveis: ao abrir
  // um novo apontamento, o anterior é encerrado automaticamente pelo sistema.
  const frotasDisponiveis = frotas.filter((f) => f.ativo);

  // Lista filtrada — somente funcionário vê apenas os próprios registros
  const registrosFiltrados = useMemo(() => {
    let list = [...registros];

    // Restrição por perfil — funcionário vê as próprias viagens + viagens do veículo padrão
    // Financeiro, gestor e administrador veem todos sem restrição
    if (!podeVerTodos && currentUser?.id) {
      const frotaPadraoId = (currentUser as any)?.frota_padrao_id as string | null;
      list = list.filter(
        (r) =>
          r.usuario_id === currentUser.id ||
          (frotaPadraoId != null && r.frota_id === frotaPadraoId)
      );
    }

    if (filtroStatus !== "todos") list = list.filter((r) => r.status === filtroStatus);
    if (filtroFrota) list = list.filter((r) => r.frota_id === filtroFrota);
    if (podeVerTodos && filtroFuncionario) {
      list = list.filter((r) => r.usuario_id === filtroFuncionario);
    }
    if (search) {
      const t = search.toLowerCase();
      list = list.filter((r) => {
        const frota = frotas.find((f) => f.id === r.frota_id);
        const usuario = profiles.find((p) => p.id === r.usuario_id);
        return (
          frota?.placa.toLowerCase().includes(t) ||
          frota?.modelo.toLowerCase().includes(t) ||
          usuario?.nome.toLowerCase().includes(t) ||
          r.destino?.toLowerCase().includes(t) ||
          r.motivo?.toLowerCase().includes(t)
        );
      });
    }
    return list;
  }, [registros, filtroStatus, filtroFrota, filtroFuncionario, search, frotas, profiles, podeVerTodos, currentUser]);

  // Stats — sempre baseadas na lista com todos os filtros ativos
  const totalKm = useMemo(
    () =>
      registrosFiltrados
        .filter((r) => r.status === "finalizado")
        .reduce((s, r) => {
          const percorrido =
            r.km_percorrido != null
              ? r.km_percorrido
              : r.km_final != null
              ? r.km_final - r.km_inicial
              : 0;
          return s + percorrido;
        }, 0),
    [registrosFiltrados]
  );
  const abertosCount = registrosFiltrados.filter((r) => r.status === "aberto").length;
  const finalizadosCount = registrosFiltrados.filter((r) => r.status === "finalizado").length;

  // Somatória do tempo de todas as viagens finalizadas (em segundos)
  const totalSegundos = useMemo(
    () =>
      registrosFiltrados
        .filter((r) => r.status === "finalizado" && r.data_fim)
        .reduce((s, r) => {
          const secs = Math.floor(
            (new Date(r.data_fim!).getTime() - new Date(r.data_inicio).getTime()) / 1000
          );
          return s + (secs > 0 ? secs : 0);
        }, 0),
    [registrosFiltrados]
  );

  const formatTotalTempo = (secs: number) => {
    if (secs === 0) return "0s";
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}min`;
    if (m > 0) return `${m}min ${String(s).padStart(2, "0")}s`;
    return `${s}s`;
  };

  // ─── Handlers ─────────────────���─────────────────────────

  const openIniciar = () => {
    if (registroAberto) {
      setFeedback({ type: "error", msg: "Você já possui uma viagem em aberto. Finalize antes de iniciar uma nova." });
      setTimeout(() => setFeedback(null), 4000);
      return;
    }
    // Pré-selecionar veículo padrão do funcionário (se disponível e não estiver em uso)
    const veiculoPadrao = currentUser && "frota_padrao_id" in currentUser
      ? (currentUser as any).frota_padrao_id as string | null
      : null;
    const padraodDisponivel = veiculoPadrao && frotas.some((f) => f.id === veiculoPadrao && f.ativo);
    setForm({ ...EMPTY_FORM, frota_id: padraodDisponivel ? veiculoPadrao! : "" });
    setErrors({});
    setFeedback(null);
    // Se tem veículo padrão dispon��vel, começa com lista fechada; senão, abre direto
    setMostrarListaVeiculos(!padraodDisponivel);
    setBuscaVeiculo("");
    setModal("iniciar");
  };

  const openFinalizar = (r: ControleKm) => {
    setTargetRegistro(r);
    setFin({ ...EMPTY_FIN });
    setErrors({});
    setFeedback(null);
    setModal("finalizar");
  };

  const openDelete = (r: ControleKm) => {
    setTargetRegistro(r);
    setModal("delete");
  };

  // Somente Gestor/Administrador podem ajustar um apontamento já lançado
  // (corrigir km_inicial/km_final digitados errado, destino, motivo, etc.)
  const openEditar = (r: ControleKm) => {
    setTargetRegistro(r);
    setEdit({
      data_inicio: paraDataHoraLocal(r.data_inicio),
      data_fim: paraDataHoraLocal(r.data_fim),
      frota_id: r.frota_id,
      km_inicial: String(r.km_inicial),
      km_final: r.km_final != null ? String(r.km_final) : "",
      destino: r.destino ?? "",
      motivo: r.motivo ?? "",
      observacao: r.observacao ?? "",
      ocorrencia: r.ocorrencia ?? "",
    });
    setErrors({});
    setFeedback(null);
    setModal("editar");
  };

  const closeModal = () => {
    setModal(null);
    setTargetRegistro(null);
    setFeedback(null);
    setErrors({});
  };

  const validateIniciar = () => {
    const e: Record<string, string> = {};
    if (!form.frota_id) e.frota_id = "Selecione o veículo";
    if (!form.km_inicial.trim() || isNaN(Number(form.km_inicial)) || Number(form.km_inicial) < 0)
      e.km_inicial = "Informe o KM inicial válido";
    return e;
  };

  const validateFinalizar = () => {
    const e: Record<string, string> = {};
    if (!fin.km_final.trim() || isNaN(Number(fin.km_final)) || Number(fin.km_final) < 0)
      e.km_final = "Informe o KM final válido";
    if (targetRegistro && Number(fin.km_final) < targetRegistro.km_inicial)
      e.km_final = `KM final deve ser maior que o inicial (${targetRegistro.km_inicial})`;
    return e;
  };

  const handleIniciar = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateIniciar();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    if (!currentUser?.id) return;

    setLoading(true);
    try {
      const res = await fetch(
        `/api/controle-km-encerrar-aberto?frota_id=${encodeURIComponent(form.frota_id)}&usuario_id=${encodeURIComponent(currentUser.id)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setLoading(false);
        setFeedback({ type: "error", msg: data.error ?? "Não foi possível verificar o veículo." });
        return;
      }
      if (Array.isArray(data.abertos) && data.abertos.length > 0) {
        setLoading(false);
        setKmAbertoConfirmacao(data.abertos);
        return;
      }
    } catch {
      setLoading(false);
      setFeedback({ type: "error", msg: "Não foi possível verificar o veículo." });
      return;
    }

    await executarIniciar();
  };

  const executarIniciar = async () => {
    if (!currentUser?.id) return;
    setKmAbertoConfirmacao(null);
    setLoading(true);
    const frota = frotas.find((f) => f.id === form.frota_id);
    const kmInicialNum = Number(form.km_inicial);

    const result = await iniciarKm({
      frota_id: form.frota_id,
      usuario_id: currentUser.id,
      km_inicial: kmInicialNum,
      destino: form.destino.trim() || undefined,
      motivo: form.motivo.trim() || undefined,
      observacao: form.observacao.trim() || undefined,
    });

    setLoading(false);
    if (result.error) {
      setFeedback({ type: "error", msg: result.error });
    } else {
      const encerrados = "encerradosAutomaticamente" in result ? Number(result.encerradosAutomaticamente ?? 0) : 0;
      setFeedback({
        type: "success",
        msg:
          `Viagem iniciada! Veículo: ${frota?.placa}` +
          (encerrados > 0 ? ". O apontamento em aberto de outro usuário foi encerrado automaticamente." : ""),
      });
      setTimeout(() => closeModal(), 1200);
    }
  };

  const handleFinalizar = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateFinalizar();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    if (!targetRegistro) return;

    setLoading(true);
    const result = await finalizarKm(
      targetRegistro.id,
      Number(fin.km_final),
      fin.observacao.trim() || undefined,
      targetRegistro.frota_id,
      fin.houve_ocorrencia ? (fin.ocorrencia.trim() || undefined) : undefined,
    );
    setLoading(false);

    if (result.error) {
      setFeedback({ type: "error", msg: result.error });
    } else {
      setFeedback({ type: "success", msg: "Viagem finalizada com sucesso!" });
      setTimeout(() => closeModal(), 1200);
    }
  };

  const validateEditar = () => {
    const e: Record<string, string> = {};
    if (!edit.data_inicio || !Number.isFinite(new Date(edit.data_inicio).getTime())) e.data_inicio = "Informe a data e hora de início";
    if (targetRegistro?.status === "finalizado" && !edit.data_fim) e.data_fim = "Informe a data e hora de fim";
    else if (edit.data_fim && (!Number.isFinite(new Date(edit.data_fim).getTime()) || new Date(edit.data_fim) < new Date(edit.data_inicio))) e.data_fim = "O fim deve ser igual ou posterior ao início";
    if (!edit.frota_id) e.frota_id = "Selecione o veículo";
    else if (
      targetRegistro?.status === "aberto" &&
      edit.frota_id !== targetRegistro.frota_id &&
      frotasComViagem.has(edit.frota_id)
    )
      e.frota_id = "Este veículo já possui uma viagem em aberto";
    if (!edit.km_inicial.trim() || isNaN(Number(edit.km_inicial)) || Number(edit.km_inicial) < 0)
      e.km_inicial = "Informe o KM inicial válido";
    if (edit.km_final.trim()) {
      if (isNaN(Number(edit.km_final)) || Number(edit.km_final) < 0) {
        e.km_final = "Informe o KM final válido";
      } else if (Number(edit.km_final) < Number(edit.km_inicial)) {
        e.km_final = "KM final deve ser maior ou igual ao KM inicial";
      }
    }
    return e;
  };

  const handleEditar = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateEditar();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    if (!targetRegistro) return;

    setLoading(true);
    const result = await editarKm(targetRegistro.id, {
      data_inicio: dataHoraEditada(edit.data_inicio, targetRegistro.data_inicio)!,
      data_fim: dataHoraEditada(edit.data_fim, targetRegistro.data_fim),
      frota_id: edit.frota_id,
      km_inicial: Number(edit.km_inicial),
      km_final: edit.km_final.trim() ? Number(edit.km_final) : null,
      destino: edit.destino,
      motivo: edit.motivo,
      observacao: edit.observacao,
      ocorrencia: edit.ocorrencia,
    });
    setLoading(false);

    if (result.error) {
      setFeedback({ type: "error", msg: result.error });
    } else {
      setFeedback({ type: "success", msg: "Apontamento ajustado com sucesso!" });
      setTimeout(() => closeModal(), 1200);
    }
  };

  const handleDelete = async () => {
    if (!targetRegistro) return;
    // Somente gestor ou administrador podem excluir apontamentos de KM
    if (!isGestorOuAdmin) {
      closeModal();
      return;
    }
    setLoading(true);
    await deleteControleKm(targetRegistro.id);
    setLoading(false);
    closeModal();
  };

  // ─── Exportar CSV ───────────────────────────────────────
  const exportarCSV = () => {
    const rows = registrosFiltrados.map((r) => {
      const frota = frotas.find((f) => f.id === r.frota_id);
      const usuario = profiles.find((p) => p.id === r.usuario_id);
      return [
        new Date(r.data_inicio).toLocaleString("pt-BR"),
        r.data_fim ? new Date(r.data_fim).toLocaleString("pt-BR") : "",
        usuario?.nome ?? "",
        frota ? `${frota.placa} - ${frota.marca} ${frota.modelo}` : "",
        r.km_inicial,
        r.km_final ?? "",
        r.km_percorrido ?? (r.km_final != null ? r.km_final - r.km_inicial : "") ,
        r.duracao_minutos != null ? formatDuracao(r.duracao_minutos) : "",
        r.destino ?? "",
        r.motivo ?? "",
        r.observacao ?? "",
        r.ocorrencia ?? "",
        r.status === "aberto" ? "Em Andamento" : "Finalizado",
      ];
    });

    const header = ["Início", "Fim", "Funcionário", "Veículo", "KM Inicial", "KM Final", "KM Percorrido", "Duração", "Destino", "Motivo", "Observação", "Ocorrência", "Status"];
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `controle-km-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ─── Render ────────────────��────────────────────────────

  return (
    <>
    <div className="flex flex-col gap-5">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex-1">
          <h1 className="text-xl font-bold text-foreground">Controle de KM</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {podeVerTodos
              ? "Acompanhe e gerencie o uso dos veículos da frota"
              : "Registre e acompanhe suas viagens"}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {podeVerTodos && (
            <button
              onClick={exportarCSV}
              className="flex items-center gap-2 px-3 py-2 border border-input bg-background text-sm font-medium rounded-lg hover:bg-muted transition"
            >
              <Download className="w-4 h-4" />
              Exportar CSV
            </button>
          )}
          <button
            onClick={openIniciar}
            className="flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-lg text-sm font-medium hover:bg-accent/90 transition"
          >
            <Play className="w-4 h-4" />
            Iniciar Viagem
          </button>
        </div>
      </div>

      {/* Banner de setup — tabela controle_km ainda não existe */}
      {setupSql && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
            <p className="text-sm font-medium text-foreground">Configuração necessária: tabela de Controle de KM</p>
          </div>
          <p className="text-xs text-muted-foreground">
            A tabela <code className="font-mono bg-muted px-1 rounded">controle_km</code> ainda não existe no banco.
            Execute o SQL abaixo no <strong>Supabase SQL Editor</strong> (Dashboard → SQL Editor) e recarregue a página.
          </p>
          <pre className="bg-muted text-foreground text-xs px-3 py-2 rounded-md overflow-x-auto font-mono whitespace-pre-wrap break-all">
            {setupSql}
          </pre>
        </div>
      )}

      {/* Feedback global */}
      {feedback && (
        <div className={`flex items-center gap-2 px-4 py-3 rounded-lg text-sm border ${
          feedback.type === "success"
            ? "bg-success/10 border-success/20 text-success"
            : "bg-destructive/10 border-destructive/20 text-destructive"
        }`}>
          {feedback.type === "success"
            ? <CheckCircle2 className="w-4 h-4 shrink-0" />
            : <AlertTriangle className="w-4 h-4 shrink-0" />}
          {feedback.msg}
        </div>
      )}

      {/* Viagem aberta do usuário */}
      {registroAberto && (() => {
        const frota = frotas.find((f) => f.id === registroAberto.frota_id);
        return (
          <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex items-center gap-3 flex-1">
              <div className="w-10 h-10 rounded-full bg-warning/20 flex items-center justify-center shrink-0">
                <Car className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Viagem em andamento</p>
                <p className="text-xs text-muted-foreground">
                  {frota?.placa} — {frota?.marca} {frota?.modelo}
                  {registroAberto.destino && ` · ${registroAberto.destino}`}
                </p>
                <div className="flex items-center gap-1 mt-0.5 text-xs text-muted-foreground">
                  <Gauge className="w-3.5 h-3.5" />
                  KM inicial: <strong>{formatKm(registroAberto.km_inicial)}</strong>
                  <span className="mx-1">·</span>
                  <Clock className="w-3.5 h-3.5" />
                  <ElapsedTimer start={registroAberto.data_inicio} />
                </div>
              </div>
            </div>
            <button
              onClick={() => openFinalizar(registroAberto)}
              className="flex items-center gap-2 px-4 py-2 bg-warning text-white rounded-lg text-sm font-medium hover:bg-warning/90 transition shrink-0"
            >
              <Square className="w-4 h-4" />
              Finalizar
            </button>
          </div>
        );
      })()}

      {/* Cards de métricas */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-border shadow-sm p-4">
          <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-3">
            <Route className="w-5 h-5" />
          </div>
          <p className="text-2xl font-bold text-foreground">{formatKm(totalKm)}</p>
          <p className="text-xs text-muted-foreground mt-1">Total percorrido</p>
        </div>
        <div className="bg-white rounded-xl border border-border shadow-sm p-4">
          <div className="w-9 h-9 rounded-lg bg-warning/10 text-warning flex items-center justify-center mb-3">
            <Clock className="w-5 h-5" />
          </div>
          <p className="text-2xl font-bold text-foreground">{formatTotalTempo(totalSegundos)}</p>
          <p className="text-xs text-muted-foreground mt-1">Tempo percorrido</p>
        </div>
        <div className="bg-white rounded-xl border border-border shadow-sm p-4">
          <div className="w-9 h-9 rounded-lg bg-success/10 text-success flex items-center justify-center mb-3">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <p className="text-2xl font-bold text-foreground">{finalizadosCount}</p>
          <p className="text-xs text-muted-foreground mt-1">Finalizadas</p>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-xl border border-border p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-44">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar placa, motorista, destino..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="relative">
          <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <select
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value as typeof filtroStatus)}
            className="pl-9 pr-8 py-2 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring appearance-none"
          >
            <option value="todos">Todos</option>
            <option value="aberto">Em andamento</option>
            <option value="finalizado">Finalizadas</option>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
        </div>
        {/* Filtro de veículo — combobox suspenso */}
        <div className="relative">
          <div
            className="flex items-center gap-2 pl-3 pr-8 py-2 rounded-lg border border-input bg-background text-sm cursor-pointer focus-within:ring-2 focus-within:ring-ring min-w-[180px]"
            onClick={() => { setFiltroFrotaAberto(true); setFiltroFrotaBusca(""); }}
          >
            <Car className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className={filtroFrota ? "text-foreground" : "text-muted-foreground"}>
              {filtroFrota
                ? frotas.find((f) => f.id === filtroFrota)?.placa ?? "Veículo"
                : "Todos os veículos"}
            </span>
            {filtroFrota && (
              <button
                type="button"
                onMouseDown={(e) => { e.stopPropagation(); setFiltroFrota(""); setFiltroFrotaAberto(false); }}
                className="ml-auto text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />

          {filtroFrotaAberto && (
            <div className="absolute left-0 top-full mt-1 z-50 w-72 rounded-lg border border-border bg-white shadow-lg overflow-hidden">
              {/* Input de busca */}
              <div className="p-2 border-b border-border">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                  <input
                    type="text"
                    autoFocus
                    value={filtroFrotaBusca}
                    onChange={(e) => setFiltroFrotaBusca(e.target.value)}
                    onBlur={() => setTimeout(() => setFiltroFrotaAberto(false), 150)}
                    placeholder="Buscar por placa, marca ou modelo..."
                    className="w-full pl-9 pr-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>
              {/* Lista filtrada */}
              <div className="max-h-56 overflow-y-auto">
                {/* Opção "Todos" */}
                <button
                  type="button"
                  onMouseDown={() => { setFiltroFrota(""); setFiltroFrotaAberto(false); setFiltroFrotaBusca(""); }}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50 transition-colors border-b border-border/50 ${!filtroFrota ? "bg-primary/5" : ""}`}
                >
                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                    <Car className="w-3.5 h-3.5 text-muted-foreground" />
                  </div>
                  <span className="text-sm font-medium text-foreground">Todos os veículos</span>
                </button>
                {(() => {
                  const q = filtroFrotaBusca.toLowerCase();
                  const lista = frotas.filter((f) => f.ativo && (
                    !q ||
                    f.placa.toLowerCase().includes(q) ||
                    f.marca.toLowerCase().includes(q) ||
                    f.modelo.toLowerCase().includes(q) ||
                    (f.tipo ?? "").toLowerCase().includes(q) ||
                    (f.cor ?? "").toLowerCase().includes(q) ||
                    String(f.ano ?? "").includes(q) ||
                    (f.observacao ?? "").toLowerCase().includes(q)
                  ));
                  if (lista.length === 0) return (
                    <p className="px-4 py-4 text-sm text-muted-foreground text-center">Nenhum veículo encontrado.</p>
                  );
                  return lista.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onMouseDown={() => { setFiltroFrota(f.id); setFiltroFrotaAberto(false); setFiltroFrotaBusca(""); }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50 transition-colors border-b border-border/50 last:border-0 ${filtroFrota === f.id ? "bg-primary/5" : ""}`}
                    >
                      <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                        <Car className="w-3.5 h-3.5 text-muted-foreground" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{f.placa}</p>
                        <p className="text-xs text-muted-foreground truncate">{f.marca} {f.modelo}{f.ano ? ` · ${f.ano}` : ""}</p>
                      </div>
                    </button>
                  ));
                })()}
              </div>
            </div>
          )}
        </div>
        {podeVerTodos && (
          <div className="relative">
            <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <select
              value={filtroFuncionario}
              onChange={(e) => setFiltroFuncionario(e.target.value)}
              className="pl-9 pr-8 py-2 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring appearance-none"
            >
              <option value="">Todos os funcionários</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.nome}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          </div>
        )}
      </div>

      {/* Lista */}
      {isLoading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-accent" />
        </div>
      ) : registrosFiltrados.length === 0 ? (
        <div className="bg-white rounded-xl border border-border p-12 flex flex-col items-center gap-3 text-center">
          <Route className="w-12 h-12 text-muted-foreground/30" />
          <p className="font-medium text-foreground">Nenhum registro encontrado</p>
          <p className="text-sm text-muted-foreground">Inicie uma viagem clicando em &quot;Iniciar Viagem&quot;.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {registrosFiltrados.map((r) => {
            const frota = frotas.find((f) => f.id === r.frota_id);
            const usuario = profiles.find((p) => p.id === r.usuario_id);
            const isAberto = r.status === "aberto";
            const isOwner = r.usuario_id === currentUser?.id;

            return (
              <div
                key={r.id}
                className={`bg-white rounded-xl border shadow-sm p-4 flex flex-col sm:flex-row sm:items-start gap-4 ${
                  isAberto ? "border-warning/40" : "border-border"
                }`}
              >
                {/* Ícone + status */}
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                    isAberto ? "bg-warning/15" : "bg-success/10"
                  }`}>
                    <Car className={`w-5 h-5 ${isAberto ? "text-warning" : "text-success"}`} />
                  </div>

                  <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                    {/* Linha 1: placa + badge */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-foreground tracking-wider text-sm">
                        {frota?.placa ?? "—"}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {frota?.marca} {frota?.modelo}
                      </span>
                      <span className={`ml-auto text-xs px-2 py-0.5 rounded-full font-medium ${
                        isAberto
                          ? "bg-warning/15 text-warning"
                          : "bg-success/10 text-success"
                      }`}>
                        {isAberto ? "Em andamento" : "Finalizada"}
                      </span>
                    </div>

                    {/* Linha 2: motorista + data */}
                    <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                      <span className="flex items-center gap-1">
                        <User className="w-3.5 h-3.5" />
                        {usuario?.nome ?? "—"}
                      </span>
                      <span className="flex items-center gap-1">
                        <CalendarDays className="w-3.5 h-3.5" />
                        {new Date(r.data_inicio).toLocaleString("pt-BR")}
                      </span>
                    </div>

                    {/* Linha 3: destino / motivo */}
                    {(r.destino || r.motivo) && (
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {[r.destino, r.motivo].filter(Boolean).join(" · ")}
                        </span>
                      </div>
                    )}

                    {/* Linha 4: KMs + duração */}
                    <div className="flex items-center gap-4 text-xs flex-wrap mt-0.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-muted-foreground">KM Inicial</span>
                        <span className="font-semibold text-foreground">{formatKm(r.km_inicial)}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-muted-foreground">KM Final</span>
                        <span className="font-semibold text-foreground">
                          {r.km_final != null ? formatKm(r.km_final) : (
                            isAberto ? <ElapsedTimer start={r.data_inicio} /> : "—"
                          )}
                        </span>
                      </div>
                      {(r.km_percorrido != null || r.km_final != null) && (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-muted-foreground">Percorrido</span>
                          <span className="font-semibold text-primary">{formatKm(r.km_percorrido ?? (r.km_final != null ? r.km_final - r.km_inicial : null))}</span>
                        </div>
                      )}
                      {isAberto ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-muted-foreground">Tempo</span>
                          <ElapsedTimer start={r.data_inicio} />
                        </div>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-muted-foreground">Duração</span>
                          <span className="font-semibold text-foreground">
                            {(() => {
                              // duracao_minutos pode não existir na tabela — calcular na app
                              const minutos =
                                r.duracao_minutos != null
                                  ? r.duracao_minutos
                                  : r.data_fim
                                  ? Math.floor((new Date(r.data_fim).getTime() - new Date(r.data_inicio).getTime()) / 1000 / 60)
                                  : null;
                              if (minutos == null) return "—";
                              const h = Math.floor(minutos / 60);
                              const m = minutos % 60;
                              const totalSecs = r.data_fim
                                ? Math.floor((new Date(r.data_fim).getTime() - new Date(r.data_inicio).getTime()) / 1000)
                                : null;
                              const s = totalSecs != null ? totalSecs % 60 : 0;
                              if (h > 0) return `${h}h ${String(m).padStart(2, "0")}min ${String(s).padStart(2, "0")}s`;
                              if (m > 0) return `${m}min ${String(s).padStart(2, "0")}s`;
                              return `${s}s`;
                            })()}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Ações */}
                <div className="flex items-center gap-2 shrink-0">
                  {isAberto && isOwner && (
                    <button
                      onClick={() => openFinalizar(r)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-warning text-white hover:bg-warning/90 transition"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Finalizar
                    </button>
                  )}
                  {isGestorOuAdmin && (
                    <button
                      onClick={() => openEditar(r)}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition"
                      title="Editar apontamento"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {isGestorOuAdmin && (
                    <button
                      onClick={() => openDelete(r)}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition"
                      title="Excluir registro"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>

    {/* ── Modal Iniciar Viagem ── */}
    {modal === "iniciar" && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
        <div className="bg-background rounded-2xl border border-border shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto" onMouseDown={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2.5">
              <Play className="w-5 h-5 text-accent" />
              <h2 className="font-bold text-foreground">Iniciar Viagem</h2>
            </div>
            <button onClick={closeModal} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition">
              <X className="w-5 h-5" />
            </button>
          </div>

          {feedback && (
            <div className={`mx-5 mt-4 flex items-center gap-2 px-4 py-3 rounded-lg text-sm border ${
              feedback.type === "success"
                ? "bg-success/10 border-success/20 text-success"
                : "bg-destructive/10 border-destructive/20 text-destructive"
            }`}>
              {feedback.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
              {feedback.msg}
            </div>
          )}

          {kmAbertoConfirmacao && (
            <div
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="km-aberto-titulo"
              aria-describedby="km-aberto-descricao"
            >
              <div className="w-full max-w-md rounded-xl bg-card border border-border shadow-xl">
                <div className="flex items-start gap-3 p-5 border-b border-border">
                  <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5 text-amber-600" />
                  </div>
                  <div>
                    <h3 id="km-aberto-titulo" className="text-base font-semibold text-foreground">
                      Veículo com KM em aberto
                    </h3>
                    <p id="km-aberto-descricao" className="text-sm text-muted-foreground mt-1">
                      Este veículo já possui um apontamento em aberto. Se seguir, ele será encerrado automaticamente com KM final{" "}
                      <span className="font-semibold text-foreground">
                        {Number(form.km_inicial || 0).toLocaleString("pt-BR")} km
                      </span>
                      .
                    </p>
                  </div>
                </div>

                <ul className="flex flex-col gap-2 p-5">
                  {kmAbertoConfirmacao.map((r) => (
                    <li key={r.id} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                      <p className="text-sm font-semibold text-foreground">{r.usuario_nome}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {"Aberto em "}
                        {new Date(r.data_inicio).toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {" · KM inicial "}
                        {r.km_inicial.toLocaleString("pt-BR")}
                        {r.destino ? ` · Destino: ${r.destino}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>

                <div className="flex justify-end gap-2 px-5 pb-5">
                  <button
                    type="button"
                    onClick={() => setKmAbertoConfirmacao(null)}
                    className="px-4 py-2 rounded-lg border border-input text-sm font-medium text-foreground hover:bg-muted transition-colors"
                  >
                    Não, cancelar
                  </button>
                  <button
                    type="button"
                    onClick={executarIniciar}
                    disabled={loading}
                    className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-60"
                  >
                    Sim, seguir
                  </button>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleIniciar} className="p-5 flex flex-col gap-4">
            {/* Veículo */}
            {(() => {
              const padrao = (currentUser as any)?.frota_padrao_id as string | null;
              const veiculoPadrao = padrao ? frotasDisponiveis.find((f) => f.id === padrao) : null;
              const veiculoSelecionado = form.frota_id ? frotasDisponiveis.find((f) => f.id === form.frota_id) : null;

              return (
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">Veículo <span className="text-destructive">*</span></label>

                  {frotasDisponiveis.length === 0 ? (
                    <p className="text-sm text-muted-foreground italic">Nenhum veículo disponível no momento.</p>
                  ) : !mostrarListaVeiculos ? (
                    /* ── Modo card: mostra o veículo padrão (ou selecionado) ── */
                    <div className="flex flex-col gap-2">
                      {veiculoSelecionado ? (
                        <div className="flex items-center justify-between px-4 py-3 rounded-lg border-2 border-primary bg-primary/5">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                              <Car className="w-4 h-4 text-primary" />
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-foreground">
                                {veiculoSelecionado.placa}
                                {veiculoSelecionado.id === padrao && (
                                  <span className="ml-2 text-xs font-normal px-1.5 py-0.5 rounded-full bg-primary/15 text-primary">Padrão</span>
                                )}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {veiculoSelecionado.marca} {veiculoSelecionado.modelo}
                                {veiculoSelecionado.ano ? ` · ${veiculoSelecionado.ano}` : ""}
                                {" · "}{veiculoSelecionado.quilometragem.toLocaleString("pt-BR")} km
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setMostrarListaVeiculos(true)}
                            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 shrink-0 ml-2"
                          >
                            Usar outro
                          </button>
                        </div>
                      ) : null}
                      {veiculoSelecionado && frotasComViagem.has(veiculoSelecionado.id) && (
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                          Este veículo possui um apontamento em aberto de outro usuário. Ao iniciar, ele será encerrado automaticamente com o KM final igual ao KM inicial informado aqui.
                        </p>
                      )}
                      {!veiculoSelecionado && (
                        <button
                          type="button"
                          onClick={() => setMostrarListaVeiculos(true)}
                          className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border-2 border-dashed border-input hover:border-primary hover:bg-primary/5 transition-colors text-sm text-muted-foreground hover:text-primary"
                        >
                          <Car className="w-4 h-4" />
                          Selecionar veículo
                        </button>
                      )}
                    </div>
                  ) : (
                    /* ── Modo combobox suspenso ── */
                    <div className="flex flex-col gap-2">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                        <input
                          type="text"
                          autoFocus
                          value={buscaVeiculo}
                          onChange={(e) => setBuscaVeiculo(e.target.value)}
                          placeholder="Buscar por placa, marca ou modelo..."
                          className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                        {/* Dropdown suspenso */}
                        <div className="absolute left-0 right-0 top-full mt-1 z-50 rounded-lg border border-border bg-white shadow-lg overflow-hidden">
                          <div className="max-h-56 overflow-y-auto">
                            {(() => {
                              const q = buscaVeiculo.toLowerCase();
                              const filtrados = frotasDisponiveis.filter((f) =>
                                !q ||
                                f.placa.toLowerCase().includes(q) ||
                                f.marca.toLowerCase().includes(q) ||
                                f.modelo.toLowerCase().includes(q) ||
                                (f.tipo ?? "").toLowerCase().includes(q) ||
                                (f.cor ?? "").toLowerCase().includes(q) ||
                                String(f.ano ?? "").includes(q) ||
                                (f.observacao ?? "").toLowerCase().includes(q)
                              );
                              if (filtrados.length === 0) return (
                                <p className="px-4 py-5 text-sm text-muted-foreground text-center">
                                  Nenhum veículo encontrado.
                                </p>
                              );
                              return filtrados.map((f) => {
                                const isPadrao = f.id === padrao;
                                return (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault(); // evita blur no input antes do click
                                      setForm({ ...form, frota_id: f.id });
                                      setMostrarListaVeiculos(false);
                                      setBuscaVeiculo("");
                                    }}
                                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50 transition-colors border-b border-border/50 last:border-0"
                                  >
                                    <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                                      <Car className="w-3.5 h-3.5 text-muted-foreground" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
                                        {f.placa}
                                        {isPadrao && (
                                          <span className="text-xs px-1.5 py-0.5 rounded-full bg-primary/15 text-primary font-normal">Padrão</span>
                                        )}
                                      </p>
                                      <p className="text-xs text-muted-foreground truncate">
                                        {f.marca} {f.modelo}{f.ano ? ` · ${f.ano}` : ""} · {f.quilometragem.toLocaleString("pt-BR")} km
                                      </p>
                                    </div>
                                  </button>
                                );
                              });
                            })()}
                          </div>
                        </div>
                      </div>

                      {veiculoPadrao && (
                        <button
                          type="button"
                          onClick={() => {
                            setForm({ ...form, frota_id: padrao! });
                            setMostrarListaVeiculos(false);
                            setBuscaVeiculo("");
                          }}
                          className="text-xs text-primary hover:underline self-start"
                        >
                          Voltar ao veículo padrão ({veiculoPadrao.placa})
                        </button>
                      )}
                    </div>
                  )}

                  {errors.frota_id && <span className="text-xs text-destructive">{errors.frota_id}</span>}
                </div>
              );
            })()}

            {/* KM Inicial */}
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">KM Inicial <span className="text-destructive">*</span></label>
              <input
                type="number"
                value={form.km_inicial}
                onChange={(e) => setForm({ ...form, km_inicial: e.target.value })}
                placeholder="Ex: 45230"
                min={0}
                step={0.1}
                className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {errors.km_inicial && <span className="text-xs text-destructive">{errors.km_inicial}</span>}
            </div>

            {/* Destino */}
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Destino</label>
              <input
                type="text"
                value={form.destino}
                onChange={(e) => setForm({ ...form, destino: e.target.value })}
                placeholder="Ex: Cliente ABC – São Paulo"
                className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            {/* Motivo */}
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Motivo</label>
              <input
                type="text"
                value={form.motivo}
                onChange={(e) => setForm({ ...form, motivo: e.target.value })}
                placeholder="Ex: Visita técnica, entrega, manutenção..."
                className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            {/* Observação */}
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Observação</label>
              <textarea
                value={form.observacao}
                onChange={(e) => setForm({ ...form, observacao: e.target.value })}
                placeholder="Informações adicionais..."
                rows={2}
                className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={closeModal} className="px-4 py-2 rounded-lg border border-input bg-background text-sm font-medium hover:bg-muted transition">
                Cancelar
              </button>
              <button
                type="submit"
                disabled={loading || frotasDisponiveis.length === 0}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition disabled:opacity-50"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {loading ? "Iniciando..." : "Iniciar Viagem"}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}

    {/* ── Modal Finalizar Viagem ── */}
    {modal === "finalizar" && targetRegistro && (() => {
      const frota = frotas.find((f) => f.id === targetRegistro.frota_id);
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-background rounded-2xl border border-border shadow-xl w-full max-w-md" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <Square className="w-5 h-5 text-warning" />
                <h2 className="font-bold text-foreground">Finalizar Viagem</h2>
              </div>
              <button onClick={closeModal} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Resumo da viagem */}
            <div className="mx-5 mt-4 p-3 rounded-lg bg-muted/50 border border-border text-xs flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Veículo</span>
                <span className="font-semibold">{frota?.placa} — {frota?.marca} {frota?.modelo}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">KM Inicial</span>
                <span className="font-semibold">{formatKm(targetRegistro.km_inicial)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Início</span>
                <span className="font-semibold">{new Date(targetRegistro.data_inicio).toLocaleString("pt-BR")}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Tempo decorrido</span>
                <ElapsedTimer start={targetRegistro.data_inicio} />
              </div>
            </div>

            {feedback && (
              <div className={`mx-5 mt-3 flex items-center gap-2 px-4 py-3 rounded-lg text-sm border ${
                feedback.type === "success"
                  ? "bg-success/10 border-success/20 text-success"
                  : "bg-destructive/10 border-destructive/20 text-destructive"
              }`}>
                {feedback.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                {feedback.msg}
              </div>
            )}

            <form onSubmit={handleFinalizar} className="p-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">KM Final <span className="text-destructive">*</span></label>
                <input
                  type="number"
                  value={fin.km_final}
                  onChange={(e) => setFin({ ...fin, km_final: e.target.value })}
                  placeholder="Ex: 45480"
                  min={targetRegistro.km_inicial}
                  step={0.1}
                  autoFocus
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                {errors.km_final && <span className="text-xs text-destructive">{errors.km_final}</span>}
                {fin.km_final && !errors.km_final && Number(fin.km_final) > targetRegistro.km_inicial && (
                  <span className="text-xs text-success font-medium">
                    Percorrido: {formatKm(Number(fin.km_final) - targetRegistro.km_inicial)}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">Observação final</label>
                <textarea
                  value={fin.observacao}
                  onChange={(e) => setFin({ ...fin, observacao: e.target.value })}
                  placeholder="Observações gerais sobre a viagem..."
                  rows={2}
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
              </div>

              {/* Ocorrência */}
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-foreground">Houve alguma ocorrência?</label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setFin({ ...fin, houve_ocorrencia: true })}
                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition ${fin.houve_ocorrencia ? "bg-destructive/10 border-destructive text-destructive" : "border-input bg-background text-muted-foreground hover:bg-muted"}`}
                  >
                    Sim
                  </button>
                  <button
                    type="button"
                    onClick={() => setFin({ ...fin, houve_ocorrencia: false, ocorrencia: "" })}
                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition ${!fin.houve_ocorrencia ? "bg-success/10 border-success text-success" : "border-input bg-background text-muted-foreground hover:bg-muted"}`}
                  >
                    Não
                  </button>
                </div>
                {fin.houve_ocorrencia && (
                  <textarea
                    value={fin.ocorrencia}
                    onChange={(e) => setFin({ ...fin, ocorrencia: e.target.value })}
                    placeholder="Descreva a ocorrência durante a viagem..."
                    rows={3}
                    className="px-3 py-2.5 rounded-lg border border-destructive/50 bg-background text-sm focus:outline-none focus:ring-2 focus:ring-destructive/30 resize-none"
                    autoFocus
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={closeModal} className="px-4 py-2 rounded-lg border border-input bg-background text-sm font-medium hover:bg-muted transition">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-warning text-white text-sm font-medium hover:bg-warning/90 transition disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                  {loading ? "Finalizando..." : "Finalizar Viagem"}
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    })()}

    {/* ── Modal Editar Apontamento (Gestor/Administrador) ── */}
    {modal === "editar" && targetRegistro && (() => {
      const frota = frotas.find((f) => f.id === targetRegistro.frota_id);
      const usuario = profiles.find((p) => p.id === targetRegistro.usuario_id);
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-background rounded-2xl border border-border shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <Pencil className="w-5 h-5 text-primary" />
                <h2 className="font-bold text-foreground">Editar Apontamento</h2>
              </div>
              <button onClick={closeModal} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Resumo somente leitura */}
            <div className="mx-5 mt-4 p-3 rounded-lg bg-muted/50 border border-border text-xs flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Veículo</span>
                <span className="font-semibold">{frota?.placa} — {frota?.marca} {frota?.modelo}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Funcionário</span>
                <span className="font-semibold">{usuario?.nome ?? "—"}</span>
              </div>

            </div>

            {feedback && (
              <div className={`mx-5 mt-3 flex items-center gap-2 px-4 py-3 rounded-lg text-sm border ${
                feedback.type === "success"
                  ? "bg-success/10 border-success/20 text-success"
                  : "bg-destructive/10 border-destructive/20 text-destructive"
              }`}>
                {feedback.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                {feedback.msg}
              </div>
            )}

            <form onSubmit={handleEditar} className="p-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-data_inicio" className="text-sm font-medium text-foreground">Início <span className="text-destructive">*</span></label>
                <input id="edit-data_inicio" type="datetime-local" step="1" required value={edit.data_inicio} onChange={(e) => setEdit({ ...edit, data_inicio: e.target.value })} className="w-full min-w-0 px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                {errors.data_inicio && <span className="text-xs text-destructive">{errors.data_inicio}</span>}
              </div>
              {targetRegistro.status === "finalizado" && (<div className="flex flex-col gap-1.5">
                <label htmlFor="edit-data_fim" className="text-sm font-medium text-foreground">Fim <span className="text-destructive">*</span></label>
                <input id="edit-data_fim" type="datetime-local" step="1" required value={edit.data_fim} onChange={(e) => setEdit({ ...edit, data_fim: e.target.value })} className="w-full min-w-0 px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                {errors.data_fim && <span className="text-xs text-destructive">{errors.data_fim}</span>}
              </div>)}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-frota" className="text-sm font-medium text-foreground">
                  Veículo <span className="text-destructive">*</span>
                </label>
                <select
                  id="edit-frota"
                  value={edit.frota_id}
                  onChange={(e) => setEdit({ ...edit, frota_id: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">Selecione o veículo</option>
                  {frotas
                    .filter((f) => f.ativo || f.id === targetRegistro.frota_id)
                    .sort((a, b) => a.placa.localeCompare(b.placa))
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.placa} — {f.marca} {f.modelo}
                      </option>
                    ))}
                </select>
                {errors.frota_id && <span className="text-xs text-destructive">{errors.frota_id}</span>}
                {edit.frota_id && edit.frota_id !== targetRegistro.frota_id && !errors.frota_id && (
                  <span className="text-xs text-warning">
                    O apontamento será movido de {frota?.placa} para{" "}
                    {frotas.find((f) => f.id === edit.frota_id)?.placa}. A quilometragem dos dois veículos será recalculada.
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">KM Inicial <span className="text-destructive">*</span></label>
                  <input
                    type="number"
                    value={edit.km_inicial}
                    onChange={(e) => setEdit({ ...edit, km_inicial: e.target.value })}
                    step={0.1}
                    autoFocus
                    className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {errors.km_inicial && <span className="text-xs text-destructive">{errors.km_inicial}</span>}
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">
                    KM Final {targetRegistro.status === "finalizado" && <span className="text-destructive">*</span>}
                  </label>
                  <input
                    type="number"
                    value={edit.km_final}
                    onChange={(e) => setEdit({ ...edit, km_final: e.target.value })}
                    placeholder={targetRegistro.status === "aberto" ? "Em andamento" : undefined}
                    step={0.1}
                    className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {errors.km_final && <span className="text-xs text-destructive">{errors.km_final}</span>}
                </div>
              </div>
              {edit.km_final && !errors.km_final && Number(edit.km_final) >= Number(edit.km_inicial || 0) && (
                <span className="text-xs text-success font-medium -mt-2">
                  Percorrido: {formatKm(Number(edit.km_final) - Number(edit.km_inicial))}
                </span>
              )}

              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">Destino</label>
                <input
                  type="text"
                  value={edit.destino}
                  onChange={(e) => setEdit({ ...edit, destino: e.target.value })}
                  placeholder="Ex: Cliente XPTO"
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">Motivo</label>
                <input
                  type="text"
                  value={edit.motivo}
                  onChange={(e) => setEdit({ ...edit, motivo: e.target.value })}
                  placeholder="Ex: Visita técnica"
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">Observação</label>
                <textarea
                  value={edit.observacao}
                  onChange={(e) => setEdit({ ...edit, observacao: e.target.value })}
                  rows={2}
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">Ocorrência</label>
                <textarea
                  value={edit.ocorrencia}
                  onChange={(e) => setEdit({ ...edit, ocorrencia: e.target.value })}
                  rows={2}
                  className="px-3 py-2.5 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={closeModal} className="px-4 py-2 rounded-lg border border-input bg-background text-sm font-medium hover:bg-muted transition">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary/90 transition disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Pencil className="w-4 h-4" />}
                  {loading ? "Salvando..." : "Salvar Ajuste"}
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    })()}

    {/* ── Modal Excluir ── */}
    {modal === "delete" && targetRegistro && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
        <div className="bg-background rounded-2xl border border-border shadow-xl w-full max-w-sm p-6 flex flex-col gap-4" onMouseDown={(e) => e.stopPropagation()}>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5 text-destructive" />
            </div>
            <div>
              <h3 className="font-semibold text-foreground">Excluir registro?</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Esta ação não pode ser desfeita. O registro de KM será removido permanentemente.
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={closeModal} className="px-4 py-2 rounded-lg border border-input bg-background text-sm font-medium hover:bg-muted transition">
              Cancelar
            </button>
            <button
              onClick={handleDelete}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-destructive text-white text-sm font-medium hover:bg-destructive/90 transition disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              Excluir
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

import { createHash } from "node:crypto";
import { validarApontamentoIntervalo } from "@/lib/apontamento-intervalo";
import { calcularLacunasKm } from "@/lib/frota-alertas";
import type { ControleKm } from "@/lib/supabase/hooks";
import { readAllPages } from "@/lib/supabase/paginate";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  "https://cmndhqfifljthmqiqemt.supabase.co";
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// GET - busca todos os registros de controle_km usando service key (ignora RLS)
export async function GET() {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { data: profile } = await session.from("profiles").select("perfil,ativo").eq("id", user.id).single();
  if (!profile?.ativo || !['gestor', 'administrador', 'financeiro'].includes(profile.perfil)) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  if (!supabaseServiceKey) {
    return NextResponse.json(
      { error: "Configuração do servidor incompleta" },
      { status: 500 }
    );
  }

  const admin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const data = await readAllPages((from, to) => admin.from("controle_km").select("*")
      .order("data_inicio", { ascending: false }).order("id").range(from, to));
    return NextResponse.json({ data });
  } catch {
    return NextResponse.json({ error: "Não foi possível carregar o histórico completo de quilômetros." }, { status: 500 });
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = ReturnType<typeof createClient<any>>;

// Recalcula a quilometragem (hodômetro) do veículo a partir do maior KM
// registrado nos apontamentos de controle_km e nos abastecimentos (despesas).
// Usado após um ajuste de apontamento para corrigir valores gravados por
// lançamentos no veículo errado ou com KM digitado incorretamente.
// Se o veículo não tiver nenhum registro, mantém a quilometragem atual.
async function recalcularKmFrota(admin: AdminClient, frotaId: string) {
  const [{ data: kms }, { data: abastecimentos }] = await Promise.all([
    admin.from("controle_km").select("km_inicial, km_final").eq("frota_id", frotaId),
    admin.from("despesas").select("km_atual").eq("frota_id", frotaId).not("km_atual", "is", null),
  ]);

  let maior = 0;
  for (const r of (kms ?? []) as { km_inicial: number | null; km_final: number | null }[]) {
    maior = Math.max(maior, Number(r.km_inicial ?? 0), Number(r.km_final ?? 0));
  }
  for (const d of (abastecimentos ?? []) as { km_atual: number | null }[]) {
    maior = Math.max(maior, Number(d.km_atual ?? 0));
  }
  if (maior <= 0) return;

  const agora = new Date().toISOString();
  await admin
    .from("frotas")
    .update({ quilometragem: maior, km_atualizado_em: agora, updated_at: agora } as never)
    .eq("id", frotaId);
}

// PATCH - ajusta um apontamento existente usando service key (ignora RLS).
// Usado pela tela de Controle de KM para corrigir registros já lançados
// (veículo, km_inicial, km_final, destino, motivo, observação, ocorrência).
// Quando o veículo ou o KM mudam, recalcula a quilometragem dos veículos
// envolvidos (o anterior e o novo).
export async function PATCH(request: Request) {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { data: profile } = await session.from("profiles").select("perfil,ativo").eq("id", user.id).single();
  if (!profile?.ativo || !["gestor", "administrador"].includes(profile.perfil)) {
    return NextResponse.json({ error: "Sem permissão para ajustar apontamentos" }, { status: 403 });
  }
  if (!supabaseServiceKey) {
    return NextResponse.json(
      { error: "Configuração do servidor incompleta" },
      { status: 500 }
    );
  }

  const body = await request.json();
  const { id, frota_id, km_inicial, km_final, destino, motivo, observacao, ocorrencia } = body;

  if (!id) {
    return NextResponse.json({ error: "id é obrigatório" }, { status: 400 });
  }
  if (km_inicial == null || typeof km_inicial !== "number" || km_inicial < 0) {
    return NextResponse.json({ error: "km_inicial inválido" }, { status: 400 });
  }
  if (km_final != null && (typeof km_final !== "number" || km_final < km_inicial)) {
    return NextResponse.json(
      { error: "km_final deve ser maior ou igual ao km_inicial" },
      { status: 400 }
    );
  }

  const admin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Recalcula a distância a partir dos valores ajustados.
  const km_percorrido = km_final != null ? Math.max(0, km_final - km_inicial) : null;

  const { data: atual, error: atualError } = await admin
    .from("controle_km")
    .select("frota_id, status, km_inicial, km_final, data_inicio, data_fim")
    .eq("id", id)
    .single();

  if (atualError || !atual) {
    return NextResponse.json({ error: "Apontamento não encontrado" }, { status: 404 });
  }

  const dataInicio = body.data_inicio === undefined ? atual.data_inicio : body.data_inicio;
  const dataFim = body.data_fim === undefined ? atual.data_fim : body.data_fim;
  const inicioMs = typeof dataInicio === "string" ? Date.parse(dataInicio) : NaN;
  const fimMs = typeof dataFim === "string" ? Date.parse(dataFim) : NaN;
  if (!Number.isFinite(inicioMs) || (atual.status === "finalizado" && !Number.isFinite(fimMs)) ||
      (atual.status === "aberto" && dataFim != null) ||
      (dataFim != null && (!Number.isFinite(fimMs) || fimMs < inicioMs))) {
    return NextResponse.json({ error: "Informe datas válidas; o fim deve ser igual ou posterior ao início." }, { status: 400 });
  }
  const duracaoMinutos = dataFim != null ? Math.round((fimMs - inicioMs) / 60000) : null;

  const frotaAnterior = atual.frota_id as string;
  const frotaNova = (typeof frota_id === "string" && frota_id) ? frota_id : frotaAnterior;
  const trocouVeiculo = frotaNova !== frotaAnterior;

  if (trocouVeiculo) {
    const { data: veiculo } = await admin.from("frotas").select("id").eq("id", frotaNova).maybeSingle();
    if (!veiculo) {
      return NextResponse.json({ error: "Veículo selecionado não encontrado" }, { status: 400 });
    }
    if (atual.status === "aberto") {
      const { data: outraAberta } = await admin
        .from("controle_km")
        .select("id")
        .eq("frota_id", frotaNova)
        .eq("status", "aberto")
        .neq("id", id)
        .limit(1);
      if (outraAberta && outraAberta.length > 0) {
        return NextResponse.json(
          { error: "O veículo selecionado já possui uma viagem em aberto" },
          { status: 400 }
        );
      }
    }
  }

  const { data, error } = await admin
    .from("controle_km")
    .update({
      frota_id: frotaNova,
      data_inicio: dataInicio,
      data_fim: dataFim,
      duracao_minutos: duracaoMinutos,
      km_inicial,
      km_final: km_final ?? null,
      km_percorrido,
      destino: destino?.trim() || null,
      motivo: motivo?.trim() || null,
      observacao: observacao?.trim() || null,
      ocorrencia: ocorrencia?.trim() || null,
    })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const kmAlterado =
    Number(atual.km_inicial) !== Number(km_inicial) ||
    (atual.km_final ?? null) !== (km_final ?? null);

  if (trocouVeiculo || kmAlterado) {
    const afetados = trocouVeiculo ? [frotaAnterior, frotaNova] : [frotaNova];
    await Promise.all(afetados.map((f) => recalcularKmFrota(admin, f)));
  }

  return NextResponse.json({ data });
}

// Cadastro retroativo: não usa iniciarKm, que encerraria viagens ainda abertas.
export async function POST(request: Request) {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { data: profile } = await session.from("profiles").select("perfil,ativo").eq("id", user.id).single();
  if (!profile?.ativo || !["gestor", "administrador"].includes(profile.perfil)) {
    return NextResponse.json({ error: "Somente Gestor e Administrador podem adicionar apontamentos no intervalo." }, { status: 403 });
  }
  if (!supabaseServiceKey) return NextResponse.json({ error: "Configuração do servidor incompleta" }, { status: 500 });
  let payload: ReturnType<typeof validarApontamentoIntervalo>;
  try {
    payload = validarApontamentoIntervalo(await request.json());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Dados inválidos" }, { status: 400 });
  }
  const admin = createClient(supabaseUrl, supabaseServiceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const { data: funcionario, error: erroFuncionario } = await admin.from("profiles").select("id").eq("id", payload.usuario_id).maybeSingle();
    if (erroFuncionario) throw erroFuncionario;
    if (!funcionario) return NextResponse.json({ error: "Funcionário não encontrado." }, { status: 400 });
    const registros = await readAllPages((from, to) => admin.from("controle_km").select("*")
      .eq("frota_id", payload.frota_id).order("id").range(from, to));
    const lacuna = calcularLacunasKm(registros as ControleKm[]).find(l => l.kmInicio === payload.km_inicial && l.kmFim === payload.km_final);
    if (!lacuna) {
      return NextResponse.json({ error: "O intervalo já está coberto ou foi alterado. Atualize o histórico e selecione a lacuna novamente." }, { status: 409 });
    }
    // Uma mesma lacuna tem sempre o mesmo ID, evitando cadastro duplicado em cliques simultâneos.
    const hash = createHash("sha256").update(JSON.stringify([payload.frota_id, payload.km_inicial, payload.km_final])).digest("hex");
    const id = hash.slice(0, 8) + "-" + hash.slice(8, 12) + "-5" + hash.slice(13, 16) + "-8" + hash.slice(17, 20) + "-" + hash.slice(20, 32);
    const { data, error } = await admin.from("controle_km").insert({ id, ...payload }).select().single();
    if (error?.code === "23505") return NextResponse.json({ error: "Este intervalo já foi cadastrado. Atualize o histórico." }, { status: 409 });
    if (error) throw error;
    const { error: auditError } = await admin.from("auditoria").insert({
      user_id: user.id, acao: "CREATE", entidade: "controle_km", entidade_id: id,
      detalhes: JSON.stringify({ origem: "intervalo_nao_coberto", ...payload }),
    });
    if (auditError) console.error("[controle-km] Falha ao registrar auditoria do apontamento", id);
    return NextResponse.json({ data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Não foi possível salvar o apontamento. Tente novamente." }, { status: 500 });
  }
}

// Guarda o registro completo na auditoria antes da remoção definitiva.
export async function DELETE(request: Request) {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { data: profile } = await session.from("profiles").select("perfil,ativo").eq("id", user.id).single();
  if (!profile?.ativo || !["gestor", "administrador"].includes(profile.perfil)) {
    return NextResponse.json({ error: "Sem permissão para remover apontamentos" }, { status: 403 });
  }
  if (!supabaseServiceKey) return NextResponse.json({ error: "Configuração do servidor incompleta" }, { status: 500 });
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Dados inválidos" }, { status: 400 }); }
  if (typeof body?.id !== "string" || !body.id.trim()) return NextResponse.json({ error: "Informe o apontamento" }, { status: 400 });
  const admin = createClient(supabaseUrl, supabaseServiceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: original, error: readError } = await admin.from("controle_km").select("*").eq("id", body.id).maybeSingle();
  if (readError) return NextResponse.json({ error: "Não foi possível consultar o apontamento" }, { status: 500 });
  if (!original) return NextResponse.json({ error: "Apontamento não encontrado. Atualize o histórico." }, { status: 404 });
  if (body.updated_at && body.updated_at !== original.updated_at) {
    return NextResponse.json({ error: "Este apontamento foi alterado. Atualize o histórico antes de remover." }, { status: 409 });
  }
  const detalhes = { origem: "remocao_apontamento", original };
  const { data: audit, error: auditError } = await admin.from("auditoria").insert({
    user_id: user.id, acao: "DELETE", entidade: "controle_km", entidade_id: original.id,
    detalhes: JSON.stringify({ ...detalhes, fase: "PREPARADO" }),
  }).select("id").single();
  if (auditError || !audit) return NextResponse.json({ error: "Não foi possível registrar a auditoria. O apontamento não foi removido." }, { status: 500 });
  const { data: removed, error: deleteError } = await admin.from("controle_km").delete()
    .eq("id", original.id).eq("updated_at", original.updated_at).select("id");
  const concluido = !deleteError && removed?.length === 1;
  const { error: logError } = await admin.from("auditoria").update({
    detalhes: JSON.stringify({ ...detalhes, fase: concluido ? "CONCLUIDO" : "NAO_REMOVIDO" }),
  }).eq("id", audit.id);
  if (logError) console.error("[controle-km] Falha ao atualizar auditoria de exclusão", audit.id);
  if (!concluido) return NextResponse.json({ error: deleteError ? "Não foi possível remover o apontamento." : "O apontamento foi alterado por outra operação. Atualize o histórico." }, { status: deleteError ? 500 : 409 });
  await recalcularKmFrota(admin, original.frota_id);
  return NextResponse.json({ success: true });
}

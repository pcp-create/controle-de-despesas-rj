import type { ControleKm, Frota } from "@/lib/supabase/hooks";

export function calcularLacunasKm(apontamentos: ControleKm[]) {
  const finalizadosPorKm = apontamentos
    .filter((a) => a.status === "finalizado" && a.km_final != null)
    .sort((a, b) => a.km_inicial - b.km_inicial);

  const lacunas: { anteriorId: string; proximoId: string; kmInicio: number; kmFim: number; lacunaKm: number }[] = [];

  for (let i = 0; i < finalizadosPorKm.length - 1; i++) {
    const anterior = finalizadosPorKm[i];
    const proximo = finalizadosPorKm[i + 1];
    const kmFinalAnterior = anterior.km_final as number;
    const kmInicialProximo = proximo.km_inicial;

    if (kmInicialProximo <= kmFinalAnterior) continue; // sem lacuna ou sobreposição

    const lacunaKm = kmInicialProximo - kmFinalAnterior;
    if (lacunaKm <= 0) continue;

    lacunas.push({ anteriorId: anterior.id, proximoId: proximo.id, kmInicio: kmFinalAnterior, kmFim: kmInicialProximo, lacunaKm });
  }

  return lacunas;
}

export function ocorrenciasFrota(frota: Pick<Frota, 'id' | 'alerta_ativo' | 'gera_alerta'>, apontamentos: ControleKm[]): number {
  if (frota.gera_alerta === false) return 0;
  return calcularLacunasKm(apontamentos.filter(a => a.frota_id === frota.id)).length + (frota.alerta_ativo ? 1 : 0);
}

// Sobreposição temporal é informativa; problemas de KM permanecem inconsistências.
export function analisarApontamentos(apontamentos: ControleKm[]) {
  const mapa = new Map<string, string[]>();
  const informativos = new Map<string, string[]>();

  const cronologico = [...apontamentos].sort(
    (a, b) => new Date(a.data_inicio).getTime() - new Date(b.data_inicio).getTime(),
  );

  const addProblema = (id: string, msg: string) => {
    const atual = mapa.get(id) ?? [];
    atual.push(msg);
    mapa.set(id, atual);
  };

  const addInformativo = (id: string, msg: string) => {
    informativos.set(id, [...(informativos.get(id) ?? []), msg]);
  };

  for (let i = 0; i < cronologico.length; i++) {
    const atual = cronologico[i];

    // KM final menor que KM inicial dentro do próprio registro
    if (atual.km_final != null && atual.km_final < atual.km_inicial) {
      addProblema(
        atual.id,
        `KM final (${atual.km_final.toLocaleString("pt-BR")}) é menor que o KM inicial (${atual.km_inicial.toLocaleString("pt-BR")})`,
      );
    }

    // Apontamento em andamento há mais de 2 dias
    if (atual.status !== "finalizado") {
      const horas = (Date.now() - new Date(atual.data_inicio).getTime()) / 36e5;
      if (horas > 48) {
        addProblema(atual.id, "Apontamento em andamento há mais de 2 dias");
      }
    }

    if (i === 0) continue;
    const anterior = cronologico[i - 1];

    // Sobreposição de período: início do atual antes do fim do anterior
    if (anterior.data_fim) {
      const inicioAtual = new Date(atual.data_inicio).getTime();
      const fimAnterior = new Date(anterior.data_fim).getTime();
      if (inicioAtual < fimAnterior) {
        const dataAnteriorFmt = new Date(anterior.data_fim).toLocaleDateString("pt-BR");
        addInformativo(atual.id, `Sobrepõe período com apontamento de ${dataAnteriorFmt}`);
        addInformativo(anterior.id, `Sobrepõe período com apontamento de ${new Date(atual.data_inicio).toLocaleDateString("pt-BR")}`);
      }
    }

    // Quebra de sequência de KM: KM inicial do atual é menor que o KM final do anterior
    if (anterior.km_final != null && atual.km_inicial < anterior.km_final) {
      addProblema(
        atual.id,
        `KM inicial (${atual.km_inicial.toLocaleString("pt-BR")}) é menor que o KM final do apontamento anterior (${anterior.km_final.toLocaleString("pt-BR")})`,
      );
    }
  }

  return { inconsistencias: mapa, informativos };
}

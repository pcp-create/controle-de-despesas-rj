import type { ControleKm, Frota } from "@/lib/supabase/hooks";

// A lista e os limites das lacunas seguem o odômetro; datas servem apenas ao filtro.
export function ordenarApontamentosPorKm(apontamentos: ControleKm[]) {
  return [...apontamentos].sort((a, b) =>
    a.km_inicial - b.km_inicial ||
    (a.km_final ?? a.km_inicial) - (b.km_final ?? b.km_inicial) ||
    a.id.localeCompare(b.id),
  );
}

export function calcularLacunasKm(apontamentos: ControleKm[]) {
  const finalizadosPorKm = ordenarApontamentosPorKm(apontamentos.filter(
    (a) => a.status === "finalizado" && a.km_final != null && a.km_final >= a.km_inicial,
  ));
  const lacunas: { anteriorId: string; proximoId: string; kmInicio: number; kmFim: number; lacunaKm: number }[] = [];
  let limite = finalizadosPorKm[0];
  if (!limite) return lacunas;

  // Mantém o maior KM coberto, inclusive quando há intervalos contidos em outros.
  for (const proximo of finalizadosPorKm.slice(1)) {
    const kmFim = limite.km_final as number;
    if (proximo.km_inicial > kmFim) {
      lacunas.push({
        anteriorId: limite.id, proximoId: proximo.id,
        kmInicio: kmFim, kmFim: proximo.km_inicial, lacunaKm: proximo.km_inicial - kmFim,
      });
    }
    if ((proximo.km_final as number) > kmFim) limite = proximo;
  }
  return lacunas;
}

export function resumirCoberturaKm(apontamentos: ControleKm[]) {
  const validos = ordenarApontamentosPorKm(apontamentos.filter(
    (a) => a.status === "finalizado" && a.km_final != null && a.km_final >= a.km_inicial,
  ));
  const menorKmInicial = validos[0]?.km_inicial ?? null;
  const maiorKmFinal = validos.length ? Math.max(...validos.map(a => a.km_final as number)) : null;
  const intervaloCoberto = menorKmInicial != null && maiorKmFinal != null ? maiorKmFinal - menorKmInicial : null;
  const kmNaoCoberto = calcularLacunasKm(validos).reduce((soma, l) => soma + l.lacunaKm, 0);
  const kmTotalPercorrido = validos.reduce((soma, a) => soma + (a.km_final as number) - a.km_inicial, 0);
  return {
    menorKmInicial, maiorKmFinal, intervaloCoberto, kmTotalPercorrido,
    // A soma dos percursos pode repetir trechos; cobertura é a união dos intervalos.
    diferenca: intervaloCoberto == null ? null : (kmNaoCoberto === 0 ? 0 : -kmNaoCoberto),
  };
}

export function contarPendenciasFrota(frota: Pick<Frota, 'id' | 'alerta_ativo' | 'gera_alerta'>, apontamentos: ControleKm[]) {
  if (frota.gera_alerta === false) return { divergencias: 0, lacunas: 0 };
  const registros = apontamentos.filter(a => a.frota_id === frota.id);
  return {
    divergencias: analisarApontamentos(registros).inconsistencias.size + (frota.alerta_ativo ? 1 : 0),
    lacunas: calcularLacunasKm(registros).length,
  };
}

export function ocorrenciasFrota(frota: Pick<Frota, 'id' | 'alerta_ativo' | 'gera_alerta'>, apontamentos: ControleKm[]): number {
  const pendencias = contarPendenciasFrota(frota, apontamentos);
  return pendencias.divergencias + pendencias.lacunas;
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

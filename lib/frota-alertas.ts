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

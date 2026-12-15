/** Valida o cadastro retroativo de um trecho selecionado no histórico. */
export function validarApontamentoIntervalo(body: unknown) {
  if (!body || typeof body !== "object") throw new Error("Dados do apontamento inválidos.");
  const b = body as Record<string, unknown>;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof b.frota_id !== "string" || !uuid.test(b.frota_id) || typeof b.usuario_id !== "string" || !uuid.test(b.usuario_id)) {
    throw new Error("Selecione o veículo e o funcionário.");
  }
  if (typeof b.km_inicial !== "number" || !Number.isFinite(b.km_inicial) || b.km_inicial < 0 ||
      typeof b.km_final !== "number" || !Number.isFinite(b.km_final) || b.km_final <= b.km_inicial) {
    throw new Error("O intervalo de KM deve ser válido e maior que zero.");
  }
  if (typeof b.data_inicio !== "string" || typeof b.data_fim !== "string") throw new Error("Informe início e fim do apontamento.");
  const inicio = new Date(b.data_inicio);
  const fim = new Date(b.data_fim);
  if (!Number.isFinite(inicio.getTime()) || !Number.isFinite(fim.getTime()) || fim < inicio) {
    throw new Error("As datas devem ser válidas e o fim deve ser igual ou posterior ao início.");
  }
  if (typeof b.destino !== "string" || !b.destino.trim() || b.destino.length > 500 ||
      typeof b.motivo !== "string" || !b.motivo.trim() || b.motivo.length > 500 ||
      (b.observacao != null && (typeof b.observacao !== "string" || b.observacao.length > 2000))) {
    throw new Error("Informe destino e motivo válidos (até 500 caracteres); observação até 2000 caracteres.");
  }
  return {
    frota_id: b.frota_id, usuario_id: b.usuario_id,
    km_inicial: b.km_inicial, km_final: b.km_final,
    km_percorrido: b.km_final - b.km_inicial,
    data_inicio: inicio.toISOString(), data_fim: fim.toISOString(),
    duracao_minutos: Math.round((fim.getTime() - inicio.getTime()) / 60000),
    destino: b.destino.trim(), motivo: b.motivo.trim(), observacao: (b.observacao as string | undefined)?.trim() || null,
    status: "finalizado" as const,
  };
}

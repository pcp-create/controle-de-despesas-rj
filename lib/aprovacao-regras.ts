export function motivoBloqueioAprovacao(
  aprovador: { id: string; perfil: string; ativo?: boolean } | null | undefined,
  criadorId: string,
  perfilCriador?: string,
): string | null {
  if (!aprovador || aprovador.ativo === false || !['gestor', 'administrador', 'financeiro'].includes(aprovador.perfil)) return 'Usuário sem permissão para aprovar despesas.';
  if (aprovador.id === criadorId) return 'O criador não pode aprovar a própria despesa.';
  if (!perfilCriador) return 'Não foi possível verificar o perfil do criador.';
  if (perfilCriador === 'gestor' && !['gestor', 'administrador'].includes(aprovador.perfil)) return 'Despesas de gestores devem ser aprovadas por outro gestor ou administrador.';
  return null;
}

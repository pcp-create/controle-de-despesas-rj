BEGIN;
ALTER TABLE public.despesas
  ADD COLUMN IF NOT EXISTS valor_aprovado_empresa numeric(15,2),
  ADD COLUMN IF NOT EXISTS valor_desconto_funcionario numeric(15,2),
  ADD COLUMN IF NOT EXISTS competencia_desconto date;

-- Os valores financeiros de uma decisão parcial só podem ser gravados pela função abaixo.
CREATE OR REPLACE FUNCTION public.proteger_aprovacao_parcial()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.valor_aprovado_empresa IS NOT NULL THEN
      RAISE EXCEPTION 'Uma despesa aprovada parcialmente não pode ser excluída';
    END IF;
    RETURN OLD;
  END IF;
  IF current_user IN ('authenticated', 'anon') AND (
    (TG_OP = 'INSERT' AND (NEW.valor_aprovado_empresa IS NOT NULL OR NEW.valor_desconto_funcionario IS NOT NULL OR NEW.competencia_desconto IS NOT NULL)) OR
    (TG_OP = 'UPDATE' AND (NEW.valor_aprovado_empresa IS DISTINCT FROM OLD.valor_aprovado_empresa OR NEW.valor_desconto_funcionario IS DISTINCT FROM OLD.valor_desconto_funcionario OR NEW.competencia_desconto IS DISTINCT FROM OLD.competencia_desconto))
  ) THEN RAISE EXCEPTION 'Use a aprovação parcial para registrar estes valores'; END IF;
  IF TG_OP = 'UPDATE' AND OLD.valor_aprovado_empresa IS NOT NULL AND (
    NEW.valor IS DISTINCT FROM OLD.valor OR NEW.tecnico_id IS DISTINCT FROM OLD.tecnico_id OR
    NEW.grupo_parcela_id IS DISTINCT FROM OLD.grupo_parcela_id OR NEW.status_aprovacao IS DISTINCT FROM OLD.status_aprovacao OR
    NEW.gestor_aprovador_id IS DISTINCT FROM OLD.gestor_aprovador_id OR NEW.data_aprovacao IS DISTINCT FROM OLD.data_aprovacao
  ) THEN RAISE EXCEPTION 'A despesa aprovada parcialmente não pode ser alterada'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS proteger_aprovacao_parcial ON public.despesas;
CREATE TRIGGER proteger_aprovacao_parcial BEFORE INSERT OR UPDATE OR DELETE ON public.despesas
FOR EACH ROW EXECUTE FUNCTION public.proteger_aprovacao_parcial();

CREATE OR REPLACE FUNCTION public.aprovar_despesa_parcial(p_despesa_id uuid, p_valor_empresa numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ator uuid := auth.uid(); perfil text; perfil_criador text;
  principal public.despesas%ROWTYPE; parcela public.despesas%ROWTYPE;
  total numeric; acumulado numeric := 0; anterior numeric := 0; aprovado numeric;
  quantidade integer; competencia date := date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT p.perfil INTO perfil FROM public.profiles p WHERE p.id = ator AND p.ativo;
  IF perfil IS NULL OR perfil NOT IN ('gestor','administrador','financeiro') THEN RAISE EXCEPTION 'Usuário sem permissão para aprovar despesas'; END IF;
  SELECT * INTO principal FROM public.despesas WHERE id = p_despesa_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Despesa não encontrada'; END IF;
  -- Bloqueia todas as parcelas na mesma ordem para que a decisão seja atômica.
  PERFORM id FROM public.despesas WHERE id = principal.id OR (principal.grupo_parcela_id IS NOT NULL AND grupo_parcela_id = principal.grupo_parcela_id) ORDER BY id FOR UPDATE;
  SELECT * INTO principal FROM public.despesas WHERE id = p_despesa_id;
  SELECT p.perfil INTO perfil_criador FROM public.profiles p WHERE p.id = principal.tecnico_id;
  IF ator = principal.tecnico_id THEN RAISE EXCEPTION 'O criador não pode aprovar a própria despesa'; END IF;
  IF perfil_criador IS NULL OR (perfil_criador = 'gestor' AND perfil <> 'gestor') THEN RAISE EXCEPTION 'Sem permissão para aprovar esta despesa'; END IF;
  SELECT count(*), sum(valor) INTO quantidade, total FROM public.despesas
    WHERE id = principal.id OR (principal.grupo_parcela_id IS NOT NULL AND grupo_parcela_id = principal.grupo_parcela_id);
  IF (principal.parcelado AND principal.numero_parcelas > 1 AND (principal.grupo_parcela_id IS NULL OR quantidade <> principal.numero_parcelas)) OR total IS NULL OR total <= 0 THEN RAISE EXCEPTION 'Grupo de parcelas incompleto ou valor inválido'; END IF;
  IF p_valor_empresa IS NULL OR p_valor_empresa <= 0 OR p_valor_empresa >= total OR p_valor_empresa <> round(p_valor_empresa, 2) THEN RAISE EXCEPTION 'Informe um valor positivo menor que o total da despesa'; END IF;
  IF EXISTS (SELECT 1 FROM public.despesas d WHERE (d.id = principal.id OR (principal.grupo_parcela_id IS NOT NULL AND d.grupo_parcela_id = principal.grupo_parcela_id)) AND (d.tecnico_id <> principal.tecnico_id OR d.status_aprovacao <> 'AguardandoGestor' OR d.status_erp <> 'EnviadoAguardandoGestor' OR d.data_envio IS NULL OR d.valor <= 0 OR d.valor_aprovado_empresa IS NOT NULL)) THEN RAISE EXCEPTION 'A despesa foi alterada ou não está aguardando aprovação'; END IF;
  FOR parcela IN SELECT * FROM public.despesas d WHERE d.id = principal.id OR (principal.grupo_parcela_id IS NOT NULL AND d.grupo_parcela_id = principal.grupo_parcela_id) ORDER BY d.parcela_atual, d.id LOOP
    acumulado := acumulado + parcela.valor;
    aprovado := round(p_valor_empresa * acumulado / total, 2) - anterior;
    anterior := anterior + aprovado;
    UPDATE public.despesas SET valor_aprovado_empresa = aprovado, valor_desconto_funcionario = parcela.valor - aprovado,
      competencia_desconto = competencia, status_aprovacao = 'AprovadoGestor', status_erp = 'AprovadoGestorERPAtualizado',
      gestor_aprovador_id = ator, data_aprovacao = now(), updated_at = now() WHERE id = parcela.id;
  END LOOP;
  INSERT INTO public.auditoria (user_id, acao, entidade, entidade_id, detalhes)
  VALUES (ator, 'APPROVE', 'despesa', principal.id::text, jsonb_build_object('tipo','aprovacao_parcial','total',total,'valor_empresa',p_valor_empresa,'desconto_funcionario',total-p_valor_empresa,'competencia',competencia,'grupo_parcela_id',principal.grupo_parcela_id)::text);
END;
$$;
REVOKE ALL ON FUNCTION public.aprovar_despesa_parcial(uuid,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aprovar_despesa_parcial(uuid,numeric) TO authenticated;
COMMIT;

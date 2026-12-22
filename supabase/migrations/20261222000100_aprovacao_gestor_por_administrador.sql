-- Administradores também podem aprovar despesas de gestores; a autoaprovação continua proibida.
BEGIN;
CREATE OR REPLACE FUNCTION public.validar_aprovacao_despesa()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ator uuid := auth.uid();
  perfil_ator text;
  perfil_criador text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id THEN
    RAISE EXCEPTION 'Não é permitido trocar o criador da despesa';
  END IF;
  -- Toda criação e todo envio de rascunho aguardam uma decisão humana posterior.
  IF TG_OP = 'INSERT' OR (OLD.status_erp = 'Rascunho' AND NEW.status_erp <> 'Rascunho') THEN
    NEW.status_aprovacao := 'AguardandoGestor';
    NEW.gestor_aprovador_id := NULL;
    NEW.data_aprovacao := NULL;
    IF NEW.status_erp <> 'Rascunho' THEN NEW.status_erp := 'EnviadoAguardandoGestor'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status_aprovacao = 'AprovadoGestor' AND (
    OLD.status_aprovacao IS DISTINCT FROM NEW.status_aprovacao OR
    OLD.gestor_aprovador_id IS DISTINCT FROM NEW.gestor_aprovador_id OR
    OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id
  ) THEN
    SELECT perfil INTO perfil_ator FROM public.profiles WHERE id = ator AND ativo;
    SELECT perfil INTO perfil_criador FROM public.profiles WHERE id = NEW.tecnico_id;
    IF ator IS NULL OR perfil_ator IS NULL OR perfil_ator NOT IN ('gestor','administrador','financeiro') THEN
      RAISE EXCEPTION 'Usuário sem permissão para aprovar despesas';
    END IF;
    IF ator = NEW.tecnico_id THEN RAISE EXCEPTION 'O criador não pode aprovar a própria despesa'; END IF;
    IF perfil_criador = 'gestor' AND perfil_ator NOT IN ('gestor', 'administrador') THEN
      RAISE EXCEPTION 'Despesas de gestores devem ser aprovadas por outro gestor ou administrador';
    END IF;
    IF OLD.status_erp = 'Rascunho' OR NEW.data_envio IS NULL THEN
      RAISE EXCEPTION 'Envie a despesa para aprovação primeiro';
    END IF;
    NEW.gestor_aprovador_id := ator;
    NEW.data_aprovacao := now();
  END IF;
  RETURN NEW;
END;
$$;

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
  IF perfil_criador IS NULL OR (perfil_criador = 'gestor' AND perfil NOT IN ('gestor', 'administrador')) THEN RAISE EXCEPTION 'Sem permissão para aprovar esta despesa'; END IF;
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

COMMIT;

-- Permite desconto de até 100% sem alterar o valor original da despesa ou sua integração com o ERP.
BEGIN;
ALTER TABLE public.despesas
  ADD COLUMN IF NOT EXISTS comentario_desconto text,
  ADD COLUMN IF NOT EXISTS observacao_aprovacao text;

-- Comentários do desconto são gravados somente pela função transacional.
-- Observações de aprovação só podem acompanhar uma decisão ou ser limpas no reenvio.
CREATE OR REPLACE FUNCTION public.proteger_textos_decisao_despesa()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF length(coalesce(NEW.comentario_desconto, '')) > 2000 OR length(coalesce(NEW.observacao_aprovacao, '')) > 2000 THEN
    RAISE EXCEPTION 'O comentário e a observação devem ter no máximo 2000 caracteres';
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' AND (NEW.comentario_desconto IS NOT NULL OR NEW.observacao_aprovacao IS NOT NULL) THEN
      RAISE EXCEPTION 'Textos de decisão só podem ser incluídos ao aprovar a despesa';
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.comentario_desconto IS DISTINCT FROM OLD.comentario_desconto THEN
        RAISE EXCEPTION 'O comentário do desconto só pode ser gravado ao registrar o desconto';
      END IF;
      IF NEW.observacao_aprovacao IS DISTINCT FROM OLD.observacao_aprovacao AND NOT (
        (OLD.status_aprovacao = 'AguardandoGestor' AND NEW.status_aprovacao = 'AprovadoGestor') OR
        (OLD.status_aprovacao = 'Reprovado' AND NEW.status_aprovacao = 'AguardandoGestor' AND NEW.observacao_aprovacao IS NULL)
      ) THEN RAISE EXCEPTION 'A observação só pode ser gravada ao aprovar a despesa'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS proteger_textos_decisao_despesa ON public.despesas;
CREATE TRIGGER proteger_textos_decisao_despesa BEFORE INSERT OR UPDATE ON public.despesas
FOR EACH ROW EXECUTE FUNCTION public.proteger_textos_decisao_despesa();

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
  IF p_valor_empresa IS NULL OR p_valor_empresa < 0 OR p_valor_empresa >= total OR p_valor_empresa <> round(p_valor_empresa, 2) THEN RAISE EXCEPTION 'Informe um valor igual ou maior que zero e menor que o total da despesa'; END IF;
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

-- Recebe o desconto pretendido e calcula o pagamento da empresa com os valores atuais, sob bloqueio.
CREATE OR REPLACE FUNCTION public.descontar_funcionario_despesa(p_despesa_id uuid, p_valor_desconto numeric, p_comentario text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  principal public.despesas%ROWTYPE;
  total numeric;
  ator uuid := auth.uid();
  perfil text;
  perfil_criador text;
  grupo_original uuid;
BEGIN
  SELECT p.perfil INTO perfil FROM public.profiles p WHERE p.id = ator AND p.ativo;
  IF perfil IS NULL OR perfil NOT IN ('gestor','administrador','financeiro') THEN RAISE EXCEPTION 'Usuário sem permissão para aprovar despesas'; END IF;
  SELECT * INTO principal FROM public.despesas WHERE id = p_despesa_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Despesa não encontrada'; END IF;
  IF ator = principal.tecnico_id THEN RAISE EXCEPTION 'O criador não pode aprovar a própria despesa'; END IF;
  SELECT p.perfil INTO perfil_criador FROM public.profiles p WHERE p.id = principal.tecnico_id;
  IF perfil_criador IS NULL OR (perfil_criador = 'gestor' AND perfil NOT IN ('gestor','administrador')) THEN RAISE EXCEPTION 'Sem permissão para aprovar esta despesa'; END IF;
  grupo_original := principal.grupo_parcela_id;
  PERFORM id FROM public.despesas WHERE id = principal.id OR
    (principal.grupo_parcela_id IS NOT NULL AND grupo_parcela_id = principal.grupo_parcela_id) ORDER BY id FOR UPDATE;
  SELECT * INTO principal FROM public.despesas WHERE id = p_despesa_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Despesa não encontrada'; END IF;
  IF principal.grupo_parcela_id IS DISTINCT FROM grupo_original THEN RAISE EXCEPTION 'O grupo de parcelas foi alterado. Atualize a página.'; END IF;
  IF length(trim(coalesce(p_comentario, ''))) > 2000 THEN RAISE EXCEPTION 'O comentário deve ter no máximo 2000 caracteres'; END IF;
  SELECT sum(valor) INTO total FROM public.despesas WHERE id = principal.id OR
    (principal.grupo_parcela_id IS NOT NULL AND grupo_parcela_id = principal.grupo_parcela_id);
  IF total IS NULL OR total <= 0 OR p_valor_desconto IS NULL OR p_valor_desconto <= 0 OR
    p_valor_desconto > total OR p_valor_desconto <> round(p_valor_desconto, 2) THEN
    RAISE EXCEPTION 'Informe um desconto maior que zero e no máximo igual ao total da despesa';
  END IF;
  PERFORM public.aprovar_despesa_parcial(p_despesa_id, total - p_valor_desconto);
  UPDATE public.despesas SET comentario_desconto = nullif(trim(p_comentario), '')
    WHERE id = principal.id OR (principal.grupo_parcela_id IS NOT NULL AND grupo_parcela_id = principal.grupo_parcela_id);
  IF nullif(trim(p_comentario), '') IS NOT NULL THEN
    INSERT INTO public.auditoria (user_id, acao, entidade, entidade_id, detalhes)
    VALUES (ator, 'UPDATE', 'despesa', principal.id::text,
      jsonb_build_object('tipo', 'comentario_desconto', 'comentario', trim(p_comentario))::text);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.descontar_funcionario_despesa(uuid,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descontar_funcionario_despesa(uuid,numeric,text) TO authenticated;
COMMIT;

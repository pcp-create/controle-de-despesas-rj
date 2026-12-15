BEGIN;
ALTER TABLE public.frotas ADD COLUMN IF NOT EXISTS gera_alerta boolean NOT NULL DEFAULT true;
-- Preserva os registros de histórico; a preferência controla a ativação.
CREATE OR REPLACE FUNCTION public.respeitar_preferencia_alerta_frota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'frotas' THEN
    IF NOT NEW.gera_alerta THEN NEW.alerta_ativo := false; END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.frotas WHERE id = NEW.frota_id AND NOT gera_alerta) THEN NEW.ativo := false; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.respeitar_preferencia_alerta_frota() FROM PUBLIC;
CREATE OR REPLACE TRIGGER respeitar_preferencia_alerta_frota BEFORE INSERT OR UPDATE ON public.frotas
FOR EACH ROW EXECUTE FUNCTION public.respeitar_preferencia_alerta_frota();
CREATE OR REPLACE TRIGGER respeitar_preferencia_alerta_frota BEFORE INSERT OR UPDATE ON public.alertas_consumo
FOR EACH ROW EXECUTE FUNCTION public.respeitar_preferencia_alerta_frota();
COMMIT;

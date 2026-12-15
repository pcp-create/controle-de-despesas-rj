// Valores de datetime-local representam o horário local do usuário.
export function paraDataHoraLocal(valor: string | null): string {
  if (!valor) return "";
  const data = new Date(valor);
  const local = new Date(data.getTime() - data.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 19);
}

export function dataHoraEditada(valor: string, original: string | null): string | null {
  if (!valor) return null;
  return valor === paraDataHoraLocal(original) ? original : new Date(valor).toISOString();
}

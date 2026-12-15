const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const XLSX = require('xlsx');
function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, require: name => dependencies[name] || require(name) });
  return exports;
}
const alerts = load('lib/frota-alertas.ts');
const exporter = load('lib/exportar-apontamentos.ts', { '@/lib/frota-alertas': alerts });
const record = (id, start, end, ini, fim) => ({
  id, frota_id: 'fleet', usuario_id: 'user', km_inicial: start, km_final: end,
  data_inicio: ini, data_fim: fim, status: end == null ? 'aberto' : 'finalizado',
  destino: '=HYPERLINK("example.com")', motivo: 'Visita', observacao: '', ocorrencia: null,
});
const rows = [
  record('next', 116482, 116599, '2026-12-08T10:38:11Z', '2026-12-09T10:21:03Z'),
  record('previous', 116280, 116470, '2026-12-07T08:14:42Z', '2026-12-07T22:38:33Z'),
];
function workbook(apontamentos = rows, gera_alerta = true) {
  return exporter.criarRelatorioApontamentos({
    frota: { id: 'fleet', placa: 'RLH6B40', modelo: 'Saveiro', gera_alerta }, apontamentos,
    funcionarios: [{ id: 'user', nome: 'Cleiton' }], periodo: { ini: '2026-12-01', fim: '2026-12-15' }, ordem: 'km',
  });
}
test('xlsx roundtrip preserves ordered records, gap dates, totals and numeric KMs', () => {
  const wb = XLSX.read(XLSX.write(workbook(), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['Resumo', 'Histórico', 'Lacunas']);
  const history = XLSX.utils.sheet_to_json(wb.Sheets['Histórico']);
  assert.deepEqual(history.map(row => row.Tipo), ['Apontamento', 'Lacuna', 'Apontamento']);
  assert.equal(history[0].Funcionário, 'Cleiton');
  const [gap] = XLSX.utils.sheet_to_json(wb.Sheets.Lacunas);
  assert.equal(gap['KM inicial'], 116470);
  assert.equal(gap['KM final'], 116482);
  assert.equal(gap['Distância (km)'], 12);
  assert.equal(gap['Início (Brasília)'], '07/12/2026, 19:38');
  assert.equal(gap['Fim (Brasília)'], '08/12/2026, 07:38');
  const summary = new Map(XLSX.utils.sheet_to_json(wb.Sheets.Resumo, { header: 1 }));
  assert.equal(summary.get('KM não cobertos'), 12);
  assert.equal(summary.get('Período'), '01/12/2026 a 15/12/2026');
  assert.equal(wb.Sheets['Histórico'].K2.t, 's');
  assert.equal(wb.Sheets['Histórico'].K2.f, undefined);
});
test('open trips retain blank end/distance and empty gap sheets keep headers', () => {
  const wb = workbook([record('open', 116599, null, '2026-12-09T11:00:00Z', null)]);
  const [row] = XLSX.utils.sheet_to_json(wb.Sheets['Histórico']);
  assert.equal(row.Status, 'Em andamento');
  assert.equal(row['Distância (km)'], null);
  assert.equal(row['Fim (Brasília)'], '');
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets.Lacunas).length, 0);
  assert.equal(wb.Sheets.Lacunas.A1.v, 'Tipo');
});
test('export respects disabled alerts and does not classify time information as divergence', () => {
  const wb = workbook(rows, false);
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets.Lacunas).length, 0);
  const [row] = XLSX.utils.sheet_to_json(wb.Sheets['Histórico']);
  assert.equal(row.Divergências, '');
});

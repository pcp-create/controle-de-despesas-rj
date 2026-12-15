const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync('app/api/controle-km-admin/route.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function setup({ logged = true, role = 'gestor', status = 'finalizado', targetOpen = false } = {}) {
  const rows = [
    { id: 'entry', frota_id: 'old', status, km_inicial: 10, km_final: status === 'aberto' ? null : 20 },
    { id: 'other', frota_id: 'old', status: 'finalizado', km_inicial: 50, km_final: 70 },
    { id: 'target', frota_id: 'new', status: targetOpen ? 'aberto' : 'finalizado', km_inicial: 900, km_final: targetOpen ? null : 1000 },
  ];
  const writes = [];
  const session = { auth: { getUser: async () => ({ data: { user: logged ? { id: 'actor' } : null } }) }, from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { ativo: true, perfil: role } }) }) }) }) };
  const admin = { from(table) {
    const filters = []; let update;
    const matching = () => rows.filter(row => filters.every(([key, value]) => row[key] === value));
    const execute = () => {
      if (update) {
        writes.push({ table, updates: update, filters: [...filters] });
        if (table === 'controle_km') { const row = matching()[0]; Object.assign(row, update); return { data: row, error: null }; }
        return { data: null, error: null };
      }
      return { data: table === 'controle_km' ? matching() : [], error: null };
    };
    const query = {
      select() { return query; }, eq(key, value) { filters.push([key, value]); return query; },
      not() { return query; }, neq() { return query; }, limit() { return Promise.resolve(execute()); },
      update(value) { update = value; return query; },
      single() { return Promise.resolve(update ? execute() : { data: matching()[0], error: null }); },
      maybeSingle() { return Promise.resolve({ data: { id: 'new' }, error: null }); },
      then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
    };
    return query;
  } };
  const exports = {};
  vm.runInNewContext(code, { exports, process: { env: { SUPABASE_SERVICE_ROLE_KEY: 'test-key', NEXT_PUBLIC_SUPABASE_URL: 'https://test.invalid' } }, require(name) {
    if (name === '@/lib/supabase/server') return { createClient: async () => session };
    if (name === '@supabase/supabase-js') return { createClient: () => admin };
    if (name === 'next/server') return { NextResponse: { json: (body, { status = 200 } = {}) => ({ body, status }) } };
    if (name === 'node:crypto') return require(name);
    return {};
  } });
  return { writes, rows, patch: () => exports.PATCH({ json: async () => ({ id: 'entry', frota_id: 'new', km_inicial: 10, km_final: status === 'aberto' ? null : 20 }) }) };
}
test('vehicle transfer updates the record and recalculates both odometers from their remaining history', async () => {
  const s = setup(); const result = await s.patch();
  assert.equal(result.status, 200);
  assert.equal(s.rows[0].frota_id, 'new');
  assert.equal(s.rows[0].km_percorrido, 10);
  const fleets = s.writes.filter(w => w.table === 'frotas');
  assert.equal(fleets.length, 2);
  assert.equal(fleets.find(w => w.filters[0][1] === 'old').updates.quilometragem, 70);
  assert.equal(fleets.find(w => w.filters[0][1] === 'new').updates.quilometragem, 1000);
});
test('open trip cannot be transferred to a vehicle with an open trip', async () => {
  const s = setup({ status: 'aberto', targetOpen: true });
  assert.equal((await s.patch()).status, 400);
  assert.equal(s.writes.length, 0);
});
test('editing requires an authenticated manager or administrator', async () => {
  for (const options of [{ logged: false }, { role: 'funcionario' }, { role: 'financeiro' }]) {
    const s = setup(options); assert.equal((await s.patch()).status, options.logged === false ? 401 : 403); assert.equal(s.writes.length, 0);
  }
});

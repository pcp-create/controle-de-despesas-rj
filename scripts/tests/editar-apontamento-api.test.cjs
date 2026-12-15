const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync('app/api/controle-km-admin/route.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function setup({ logged = true, role = 'gestor', status = 'finalizado', targetOpen = false, auditFail = false, conflict = false } = {}) {
  const rows = [
    { id: 'entry', updated_at: '2026-09-01T00:00:00Z', frota_id: 'old', status, km_inicial: 10, km_final: status === 'aberto' ? null : 20 },
    { id: 'other', frota_id: 'old', status: 'finalizado', km_inicial: 50, km_final: 70 },
    { id: 'target', frota_id: 'new', status: targetOpen ? 'aberto' : 'finalizado', km_inicial: 900, km_final: targetOpen ? null : 1000 },
  ];
  const writes = [];
  const session = { auth: { getUser: async () => ({ data: { user: logged ? { id: 'actor' } : null } }) }, from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { ativo: true, perfil: role } }) }) }) }) };
  const admin = { from(table) {
    const filters = []; let update, inserted, deleting = false;
    const matching = () => rows.filter(row => filters.every(([key, value]) => row[key] === value));
    const execute = () => {
      if (inserted) {
        if (auditFail) return { data: null, error: { message: 'Falha na auditoria' } };
        writes.push({ table, inserted });
        return { data: { id: 'audit' }, error: null };
      }
      if (deleting) {
        const found = conflict ? [] : matching();
        for (const row of found) rows.splice(rows.indexOf(row), 1);
        writes.push({ table, deleted: found });
        return { data: found, error: null };
      }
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
      insert(value) { inserted = value; return query; },
      delete() { deleting = true; return query; },
      single() { return Promise.resolve(update || inserted ? execute() : { data: matching()[0], error: null }); },
      maybeSingle() { return Promise.resolve({ data: table === 'controle_km' ? matching()[0] ?? null : { id: 'new' }, error: null }); },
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
  return { writes, rows, remove: (updatedAt) => exports.DELETE({ json: async () => ({ id: 'entry', updated_at: updatedAt }) }), patch: () => exports.PATCH({ json: async () => ({ id: 'entry', frota_id: 'new', km_inicial: 10, km_final: status === 'aberto' ? null : 20 }) }) };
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

test('deletion preserves a complete audit before removing the row and recalculates the fleet', async () => {
  const s = setup(); const original = { ...s.rows[0] };
  const response = await s.remove(original.updated_at);
  assert.equal(response.status, 200);
  assert.equal(s.rows.some(r => r.id === 'entry'), false);
  assert.equal(s.writes[0].table, 'auditoria');
  assert.equal(s.writes[0].inserted.user_id, 'actor');
  assert.deepEqual(JSON.parse(s.writes[0].inserted.detalhes).original, original);
  assert.equal(s.writes[1].deleted.length, 1);
  assert.equal(JSON.parse(s.writes.find(w => w.table === 'auditoria' && w.updates).updates.detalhes).fase, 'CONCLUIDO');
  assert.equal(s.writes.find(w => w.table === 'frotas').updates.quilometragem, 70);
});
test('deletion rejects unauthorized users and never removes a row without an audit', async () => {
  for (const options of [{ logged: false }, { role: 'financeiro' }, { role: 'funcionario' }, { auditFail: true }]) {
    const s = setup(options); const response = await s.remove();
    assert.equal(response.status, options.logged === false ? 401 : options.auditFail ? 500 : 403);
    assert.equal(s.rows.length, 3);
    assert.equal(s.writes.filter(w => w.deleted).length, 0);
  }
});
test('deletion detects stale confirmation and a concurrent update during removal', async () => {
  const stale = setup(); assert.equal((await stale.remove('old-version')).status, 409);
  assert.equal(stale.writes.length, 0); assert.equal(stale.rows.length, 3);
  const concurrent = setup({ conflict: true }); assert.equal((await concurrent.remove()).status, 409);
  assert.equal(concurrent.rows.length, 3);
  assert.equal(JSON.parse(concurrent.writes.find(w => w.table === 'auditoria' && w.updates).updates.detalhes).fase, 'NAO_REMOVIDO');
});

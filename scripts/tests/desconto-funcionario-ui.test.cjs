const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync('components/aprovacao/AprovacaoPageSupabase.tsx', 'utf8');
const code = source.slice(source.indexOf('  const handleDescontarFuncionario ='), source.indexOf('  if (isLoading)'));
function setup(valorDesconto, comentarioDesconto = '') {
  const result = { calls: [], feedback: null };
  const ctx = {
    salvandoParcial: false, valorDesconto, comentarioDesconto,
    currentUser: { id: 'admin' }, profiles: [{id:'owner',perfil:'funcionario'}],
    motivoBloqueioAprovacao: () => null,
    createClient: () => ({rpc: async (name, payload) => { result.calls.push({name,payload}); return {error:null}; }}),
    setFeedback: value => { result.feedback = value; }, setSalvandoParcial: () => {}, setParcialChave: () => {}, setValorDesconto: () => {}, setComentarioDesconto: () => {}, mutate: async () => {},
  };
  const exports = {};
  const text = `export function setup(ctx:any) { const {${Object.keys(ctx).join(',')}} = ctx; ${code} return handleDescontarFuncionario; }`;
  vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
  return {result, run:exports.setup(ctx)};
}
const group = {valorTotal:28.99, despesaPrincipal:{id:'d',tecnico_id:'owner'}};
test('envia o desconto integral e o comentário, preservando os centavos', async () => {
  const s = setup('28.99','  Despesa particular  '); await s.run(group);
  assert.equal(s.result.calls[0].name,'descontar_funcionario_despesa');
  assert.equal(s.result.calls[0].payload.p_valor_desconto,28.99);
  assert.equal(s.result.calls[0].payload.p_comentario,'Despesa particular');
});
test('recusa valores vazios, zero e acima do total', async () => {
  for (const valor of ['', '0.00', '29.00']) {
    const s = setup(valor); await s.run(group);
    assert.equal(s.result.calls.length,0); assert.equal(s.result.feedback.type,'error');
  }
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const mod={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/aprovacao-regras.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:mod});
test('no role can self-approve; manager expenses allow another manager or administrator',()=>{
 for(const perfil of ['gestor','administrador','financeiro'])assert.match(mod.motivoBloqueioAprovacao({id:'a',perfil},'a',perfil),/própria/);
 assert.equal(mod.motivoBloqueioAprovacao({id:'b',perfil:'gestor'},'a','gestor'),null);
 assert.equal(mod.motivoBloqueioAprovacao({id:'b',perfil:'administrador'},'a','gestor'),null);
 assert.match(mod.motivoBloqueioAprovacao({id:'b',perfil:'financeiro'},'a','gestor'),/outro gestor ou administrador/);
 assert.equal(mod.motivoBloqueioAprovacao({id:'b',perfil:'financeiro'},'a','tecnico'),null);
 assert.ok(mod.motivoBloqueioAprovacao({id:'b',perfil:'gestor',ativo:false},'a','tecnico'));
});
test('all web submissions await approval, for any value, clearing previous approval',async()=>{
 const source=fs.readFileSync('lib/supabase/hooks.ts','utf8');
 const code=source.slice(source.indexOf('  const enviarDespesa ='),source.indexOf('  const aprovarDespesa ='));
 for(const limite of [null,0,100,100000]){
 let saved;const db={from:()=>({select:()=>({eq:()=>({single:async()=>({data:{id:'d',valor:10,tipo_despesa:{limite_maximo:limite}}})})}),update:data=>{saved=data;return {eq:async()=>({error:null})};}})};
 const exports={};vm.runInNewContext(ts.transpileModule(code+'\nexports.run=enviarDespesa;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{exports,getSupabase:()=>db,mutate:()=>{}});
 assert.equal((await exports.run('d')).ok,true);assert.equal(saved.status_aprovacao,'AguardandoGestor');assert.equal(saved.gestor_aprovador_id,null);assert.equal(saved.data_aprovacao,null);
 }
});

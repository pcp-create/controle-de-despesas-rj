const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
function load(file,requireMock=()=>{}) {const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:requireMock,process:{env:{SUPABASE_SERVICE_ROLE_KEY:'test-key',NEXT_PUBLIC_SUPABASE_URL:'https://test.invalid'}},console});return exports;}
const validation=load('lib/apontamento-intervalo.ts'),alerts=load('lib/frota-alertas.ts');
const payload={frota_id:'11111111-1111-4111-8111-111111111111',usuario_id:'22222222-2222-4222-8222-222222222222',km_inicial:120,km_final:130,data_inicio:'2026-09-17T10:00:00Z',data_fim:'2026-09-17T10:30:00Z',destino:'Cliente',motivo:'Visita'};
function setup({role='gestor',logged=true,covered=false,duplicate=false}={}){
 const writes=[];const session={auth:{getUser:async()=>({data:{user:logged?{id:'actor'}:null}})},from:()=>({select:()=>({eq:()=>({single:async()=>({data:{ativo:true,perfil:role}})})})})};
 const admin = {
   from(table) {
     return {
       select() {
         return { eq() { return {
           maybeSingle: async () => ({ data: { id: payload.usuario_id } }),
           order() { return { range() {} }; },
         }; } };
       },
       insert(data) {
         writes.push({ table, data });
         if (table === 'auditoria') return Promise.resolve({ error: null });
         return { select: () => ({ single: async () => duplicate
           ? { error: { code: '23505' } } : { data, error: null } }) };
       },
     };
   },
 };
 const rows=[{id:'a',status:'finalizado',km_inicial:100,km_final:covered?140:120},{id:'b',status:'finalizado',km_inicial:130,km_final:140}];
 const route=load('app/api/controle-km-admin/route.ts',name=>{
  if(name==='node:crypto')return require(name);
  if(name==='@/lib/apontamento-intervalo')return validation;
  if(name==='@/lib/frota-alertas')return alerts;
  if(name==='@/lib/supabase/paginate')return {readAllPages:async()=>rows};
  if(name==='@/lib/supabase/server')return {createClient:async()=>session};
  if(name==='@supabase/supabase-js')return {createClient:()=>admin};
  if(name==='next/server')return {NextResponse:{json:(body,{status=200}={})=>({body,status})}};
  throw Error(name);
 });return {post:()=>route.POST({json:async()=>payload}),writes};
}
test('API rejects unauthenticated and unauthorized users before writing',async()=>{
 for(const options of [{logged:false},{role:'tecnico'},{role:'financeiro'}]){const s=setup(options);const r=await s.post();assert.equal(r.status,options.logged===false?401:403);assert.equal(s.writes.length,0);}
});
test('API creates finalized gap and audits creator without changing open trips or vehicle',async()=>{
 const s=setup();const r=await s.post();assert.equal(r.status,201);assert.equal(s.writes.length,2);assert.equal(s.writes[0].table,'controle_km');assert.equal(s.writes[0].data.status,'finalizado');assert.equal(s.writes[0].data.km_percorrido,10);assert.equal(s.writes[1].table,'auditoria');assert.equal(s.writes[1].data.user_id,'actor');
});
test('API rejects an interval already covered and simultaneous duplicate creation',async()=>{
 const s=setup({covered:true});assert.equal((await s.post()).status,409);assert.equal(s.writes.length,0);
 const duplicate=setup({duplicate:true});assert.equal((await duplicate.post()).status,409);assert.equal(duplicate.writes.length,1);
});

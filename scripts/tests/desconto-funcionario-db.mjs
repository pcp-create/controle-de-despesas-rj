import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '../../apps/mobile/node_modules/@electric-sql/pglite/dist/index.js');
const db = new PGlite();
await db.exec(`create role authenticated; create role anon; create schema auth;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table profiles(id uuid primary key, perfil text, ativo boolean);
create table despesas(id uuid primary key, tecnico_id uuid, grupo_parcela_id uuid, parcelado boolean, numero_parcelas integer, parcela_atual integer, valor numeric, status_aprovacao text, status_erp text, data_envio timestamptz, gestor_aprovador_id uuid, data_aprovacao timestamptz, updated_at timestamptz);
create table auditoria(user_id uuid, acao text, entidade text, entidade_id text, detalhes text);
insert into profiles values ('00000000-0000-0000-0000-000000000001','gestor',true), ('00000000-0000-0000-0000-000000000002','funcionario',true);
insert into despesas values
('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',null,false,1,1,28.99,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',true,2,1,10.01,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001',true,2,2,10.00,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001',null,false,1,1,10,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',true,2,1,13.33,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',true,2,2,13.34,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now()),
('10000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000002',null,false,1,1,50,'AguardandoGestor','EnviadoAguardandoGestor',now(),null,null,now());`);
await db.exec(readFileSync('supabase/migrations/20261214000100_aprovacao_obrigatoria.sql','utf8').split('create or replace function public.mobile_apply_operation')[0] + 'COMMIT;');
for (const migration of ['20261218000100_aprovacao_parcial.sql','20261222000100_aprovacao_gestor_por_administrador.sql','20261230000100_desconto_total_funcionario.sql']) await db.exec(readFileSync(`supabase/migrations/${migration}`,'utf8'));
const setUser = n => db.exec(`set "test.uid"='00000000-0000-0000-0000-${String(n).padStart(12,'0')}'`);
const descontar = (id, valor, comentario = 'null') => db.exec(`select public.descontar_funcionario_despesa('10000000-0000-0000-0000-${String(id).padStart(12,'0')}',${valor},${comentario})`);
await db.exec('grant usage on schema public, auth to authenticated; grant select on profiles to authenticated; grant select,update on despesas to authenticated; set role authenticated');
await setUser(2); await assert.rejects(descontar(1,10), /sem permissão/i);
await setUser(1); await assert.rejects(descontar(4,10), /própria despesa/);
for (const valor of [0, -1, 29, 0.001, 'null']) await assert.rejects(descontar(1,valor), /desconto/);
await descontar(1,28.99, "'  Despesa particular  '");
let r=(await db.query(`select valor,valor_aprovado_empresa,valor_desconto_funcionario,competencia_desconto,status_aprovacao,comentario_desconto from despesas where id='10000000-0000-0000-0000-000000000001'`)).rows[0];
assert.equal(r.comentario_desconto,'Despesa particular'); assert.equal(Number(r.valor),28.99); assert.equal(Number(r.valor_aprovado_empresa),0); assert.equal(Number(r.valor_desconto_funcionario),28.99); assert.ok(r.competencia_desconto); assert.equal(r.status_aprovacao,'AprovadoGestor');
await assert.rejects(descontar(1,28.99), /alterada/);
await descontar(2,5.17, "'Refeição fora da política'");
r=(await db.query(`select sum(valor) total,sum(valor_aprovado_empresa) empresa,sum(valor_desconto_funcionario) desconto,count(distinct competencia_desconto)::int competencias,count(distinct comentario_desconto)::int comentarios from despesas where grupo_parcela_id='20000000-0000-0000-0000-000000000001'`)).rows[0];
assert.equal(Number(r.total),20.01); assert.equal(Number(r.empresa),14.84); assert.equal(Number(r.desconto),5.17); assert.equal(r.competencias,1); assert.equal(r.comentarios,1);
await descontar(5,26.67);
r=(await db.query(`select sum(valor_aprovado_empresa) empresa,sum(valor_desconto_funcionario) desconto from despesas where grupo_parcela_id='20000000-0000-0000-0000-000000000002'`)).rows[0];
assert.equal(Number(r.empresa),0); assert.equal(Number(r.desconto),26.67);
await db.exec(`update despesas set status_aprovacao='AprovadoGestor', status_erp='AprovadoGestorERPAtualizado', observacao_aprovacao='Aprovado pela política' where id='10000000-0000-0000-0000-000000000007'`);
assert.equal((await db.query(`select observacao_aprovacao from despesas where id='10000000-0000-0000-0000-000000000007'`)).rows[0].observacao_aprovacao,'Aprovado pela política');
await setUser(2);
await assert.rejects(db.exec(`update despesas set observacao_aprovacao='alterado' where id='10000000-0000-0000-0000-000000000007'`), /só pode ser gravada/);
await assert.rejects(db.exec(`update despesas set comentario_desconto='alteração' where id='10000000-0000-0000-0000-000000000001'`), /só pode ser gravado/);
await db.exec('reset role');
assert.equal((await db.query('select count(*)::int n from auditoria')).rows[0].n,5);
await db.close();console.log('Desconto integral e parcial, parcelas, limites, permissões e auditoria: OK');

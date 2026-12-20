const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8');
const context=vm.createContext({});
vm.runInContext(app.slice(app.indexOf('function canonicalPlanningClassName'),app.indexOf('function planningMonday')),context);
const run=expression=>vm.runInContext(expression,context);
test('le niveau déjà inclus dans BEP2 ne crée pas une autre classe',()=>{
  assert.equal(run("canonicalPlanningClassName('BEP2 MECANIQUE AUTO NIVEAU: 2é ANNEE')"),'BEP2 MECANIQUE AUTO');
  assert.equal(run("planningClassKey('BEP 2 mécanique auto — Niveau : 2ème année')"),'BEP2 MECANIQUE AUTO');
});
test('les niveaux et filières réellement différents restent distincts',()=>{
  assert.notEqual(run("planningClassKey('BEP1 MECANIQUE AUTO')"),run("planningClassKey('BEP2 MECANIQUE AUTO')"));
  assert.equal(run("canonicalPlanningClassName('BEP2 MECANIQUE AUTO NIVEAU: 1ère ANNEE')"),'BEP2 MECANIQUE AUTO NIVEAU: 1ère ANNEE');
  assert.notEqual(run("planningClassKey('BEP2 MECANIQUE AUTO')"),run("planningClassKey('BEP2 ELECTRICITE')"));
});
test('le répertoire affiche une seule entrée équivalente',()=>{
  assert.equal(run("uniquePlanningClasses([{id:1,name:'BEP2 MECANIQUE AUTO',active:true},{id:2,name:'BEP2 MECANIQUE AUTO NIVEAU: 2é ANNEE',active:true}]).length"),1);
});

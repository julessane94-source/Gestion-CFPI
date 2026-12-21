const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const review = fs.readFileSync('planning-review.js','utf8');
const context = vm.createContext({
 remoteMode:true,
 normalizeTime:v=>String(v||'').slice(0,5),
 planningTeacherKey:v=>String(v||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().trim(),
 planningConflictValueKey:v=>String(v||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
 roomKey:v=>String(v||'').toLowerCase().trim(),
 compatiblePlanningTeachers:()=>true,
 toMin:v=>{const [h,m]=String(v).split(':').map(Number);return h*60+m;},
 planningIsMutualizedClassPair:()=>false
});
vm.runInContext(review.slice(review.indexOf('function planningConflictValueKey'),review.indexOf('const originalVisiblePlanningCourses')),context);
const run=expr=>vm.runInContext(expr,context);
test('même formateur et même module au même créneau : doublon masqué',()=>{
 assert.equal(run("planningVisibleUniqueCourses([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',type:'Cours'},{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',type:'Cours',filiere:'2e classe'}]).length"),1);
});
test('deux cours différents dans la même salle : chevauchement signalé',()=>{
 assert.equal(run("rawPlanningConflicts([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A1'},{course_date:'2099-01-01',debut:'09:00',fin:'11:00',formateur:'Baba',cours:'Français',salle:'A1'}]).length"),1);
});
test('même module et formateur au même créneau : aucun chevauchement',()=>{
 assert.equal(run("rawPlanningConflicts([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A1'},{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A1'}]).length"),0);
});
test('cours mutualisé entre classes et salles différentes : aucun conflit',()=>{
 assert.equal(run("rawPlanningConflicts([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A1',filiere:'1re classe'},{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A2',filiere:'2e classe'}]).length"),0);
});
test('cours mutualisé malgré une variation de civilité du formateur',()=>{
 assert.equal(run("rawPlanningConflicts([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Mme DIAGNE',cours:'Climatisation',type:'Cours',salle:'Atelier froid',filiere:'CAP3'},{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'M DIAGNE',cours:'Climatisation',type:'TP',salle:'Atelier froid',filiere:'MOJO'}]).length"),0);
});
test('même formateur sur deux modules différents : chevauchement',()=>{
 assert.equal(run("rawPlanningConflicts([{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Mathématiques',salle:'A1'},{course_date:'2099-01-01',debut:'08:00',fin:'10:00',formateur:'Awa',cours:'Français',salle:'A2'}]).length"),1);
});

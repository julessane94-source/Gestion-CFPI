const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8');
const review=fs.readFileSync('planning-review.js','utf8');
const context=vm.createContext({});
vm.runInContext(
  "const weekdays=['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'];"+
  "const key=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');"+
  "const remoteMode=true;let selectedDate=new Date(2026,11,21);"+
  app.slice(app.indexOf('function planningMonday'),app.indexOf('function keepFirstPlanningTeacher'))+
  review.slice(review.indexOf('const planningMonths='),review.indexOf('async function planningFileWeek')),
  context
);
const run=expression=>vm.runInContext(expression,context);
test('les plages françaises retrouvent leur semaine',()=>{
  assert.equal(run("planningWeekFromText('AUTO DU 21 AU 23 DECEMBRE 2026')"),'2026-12-21');
  assert.equal(run("planningWeekFromText('SEMAINE DU 07 AU 12 DÉCEMBRE 2026')"),'2026-12-07');
});
test('les dates sont attribuées au bon jour, y compris au changement d’année',()=>{
  assert.equal(run("planningDateForDay(planningMonday('2026-12-30'),'Jeudi')"),'2026-12-31');
  assert.equal(run("planningDateForDay(planningMonday('2026-12-30'),'Vendredi')"),'2027-01-01');
});
test('une semaine ambiguë n’est pas choisie automatiquement',()=>{
  assert.equal(run("planningWeekFromText('du 28 décembre 2026 au 04 janvier 2027')"),null);
  assert.equal(run("planningWeekFromText('du 28 décembre au 04 janvier 2027')"),null);
});
test('les autres semaines et les cours sans date ne sont pas exportés',()=>{
  assert.equal(run("planningCoursesForWeek([{course_date:'2026-12-22'},{course_date:'2026-12-15'},{}], '2026-12-21').length"),1);
});

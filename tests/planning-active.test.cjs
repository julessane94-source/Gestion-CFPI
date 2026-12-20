const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync('app.js', 'utf8');
const review = fs.readFileSync('planning-review.js', 'utf8');
const context = vm.createContext({
  weekdays: ['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'],
  remoteMode: true,
  key: d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),
  dayName: d => ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'][d.getDay()]
});
vm.runInContext(
  app.slice(app.indexOf('function coursesOnPlanningDate'), app.indexOf('function canonicalPlanningClassName')) +
  app.slice(app.indexOf('function planningMonday'), app.indexOf('function keepFirstPlanningTeacher')) +
  review.slice(review.indexOf('function planningIsCurrentOrFutureCourse'), review.indexOf('function planningIsMutualizedClassPair')),
  context
);
const run = expression => vm.runInContext(expression, context);

test('les cours archivés ne sont pas affichés dans la semaine active', () => {
  assert.equal(run("planningCoursesForWeek([{course_date:'2026-12-21',active:false},{course_date:'2026-12-22',active:true},{course_date:'2026-12-14',active:true}], '2026-12-21').length"), 1);
});

test('les cours archivés ne sont pas affichés à leur date', () => {
  assert.equal(run("coursesOnPlanningDate([{course_date:'2026-12-21',jour:'Lundi',active:false},{course_date:'2026-12-21',jour:'Lundi',active:true}], new Date(2026,11,21)).length"), 1);
});

test('un cours archivé ne peut pas créer un chevauchement actif', () => {
  assert.equal(run("planningIsCurrentOrFutureCourse({course_date:'2026-12-21',active:false})"), false);
  assert.equal(run("planningIsCurrentOrFutureCourse({course_date:'2026-12-21',active:true})"), true);
});

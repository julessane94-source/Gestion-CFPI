const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8');
const context=vm.createContext({});
vm.runInContext(app.slice(app.indexOf('let coursePresenceStatuses='),app.indexOf('function canonicalPlanningClassName')),context);
const run=expression=>vm.runInContext(expression,context);

test('une absence libère uniquement la séance et la date concernées',()=>{
  run("coursePresenceStatuses.set(coursePresenceKey(1,'2026-12-21'),'absent')");
  assert.equal(run("courseRoomReleased({id:1,course_date:'2026-12-21'})"),true);
  assert.equal(run("courseRoomReleased({id:1,course_date:'2026-12-22'})"),false);
  assert.equal(run("courseRoomReleased({id:2,course_date:'2026-12-21'})"),false);
  assert.equal(run("courseRoomReleased({id:1})"),false);
});

test('une présence corrigée remet la salle en occupation',()=>{
  run("coursePresenceStatuses.set(coursePresenceKey(1,'2026-12-21'),'absent')");
  run("coursePresenceStatuses.delete(coursePresenceKey(1,'2026-12-21'))");
  assert.equal(run("courseRoomReleased({id:1,course_date:'2026-12-21'})"),false);
});

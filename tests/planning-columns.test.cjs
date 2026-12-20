const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8');
const context=vm.createContext({});
vm.runInContext(
  "const toMin=s=>{const [h,m]=s.split(':').map(Number);return h*60+m};"+
  app.slice(app.indexOf('function planningTimeRanges'),app.indexOf('async function ocrImageRows')),
  context
);
const run=expression=>vm.runInContext(expression,context);
test('les sous-créneaux du CFPI sont regroupés sur les quatre plages demandées',()=>{
  const result=run("planningNormalizeHeaderSlots(["+
    "{start:'08:00',end:'09:00'},{start:'09:00',end:'10:00'},"+
    "{start:'10:30',end:'11:00'},{start:'11:00',end:'12:00'},"+
    "{start:'12:00',end:'13:00'},{start:'13:00',end:'14:30'},"+
    "{start:'14:15',end:'15:00'},{start:'15:00',end:'16:00'}"+
  "]).map(s=>s.start+'/'+s.end)");
  assert.equal(JSON.stringify(result),JSON.stringify([
    '08:00/10:00','08:00/10:00','10:30/12:30','10:30/12:30',
    '12:30/14:30','12:30/14:30','14:30/16:30','14:30/16:30'
  ]));
});
test('les répétitions sont réunies et les cours différents conservés',()=>{
  const result=run("planningNormalizeImportedSlots(["+
    "{jour:'Lundi',filiere:'CAP 2',cours:'Maths',debut:'08:00',fin:'09:00'},"+
    "{jour:'Lundi',filiere:'CAP 2',cours:'Maths',debut:'09:00',fin:'10:00'},"+
    "{jour:'Lundi',filiere:'CAP 2',cours:'Français',debut:'09:00',fin:'10:00'}"+
  "])");
  assert.equal(result.length,2);
  assert.equal(result[0].debut,'08:00');
  assert.equal(result[0].fin,'10:00');
  assert.equal(result[1].cours,'Français');
});
test('un horaire isolé différent du modèle reste inchangé',()=>{
  assert.equal(run("planningNormalizeImportedSlots([{debut:'09:00',fin:'10:00'}])[0].debut"),'09:00');
});
test('10h–12h est toujours importé à 10h30–12h30',()=>{
  assert.equal(run("JSON.stringify(planningNormalizeHeaderSlots([{start:'10:00',end:'12:00'}])[0])"),'{"start":"10:30","end":"12:30"}');
  assert.equal(run("JSON.stringify(planningNormalizeImportedSlots([{debut:'10:00',fin:'12:00',cours:'Maths'}])[0])"),'{"debut":"10:30","fin":"12:30","cours":"Maths"}');
  assert.equal(run("planningNormalizeImportedSlots([{debut:'10:30',fin:'12:30'}])[0].debut"),'10:30');
});
test('les horaires du document ELEC restent lisibles après midi',()=>{
  assert.equal(run("planningTimeRanges('15h16h')[0].end"),'16:00');
  assert.equal(run("planningTimeRanges('14h15mn-15h')[0].start"),'14:15');
  assert.equal(run("JSON.stringify(planningCourseSlotGroups([{start:'12:00',end:'13:00'},{start:'13:00',end:'14:00'}]))"),'[{"start":"12:00","end":"14:00"}]');
  assert.equal(run("JSON.stringify(planningCourseSlotGroups([{start:'12:00',end:'13:00'},{start:'13:00',end:'14:00'},{start:'14:15',end:'15:00'},{start:'15:00',end:'16:00'}]))"),'[{"start":"12:00","end":"16:00"}]');
});
test('une séparation verticale fusionnée ne décale pas les cours Word',()=>{
  const result=run("(()=>{"+
    "const c=(name,colSpan=1,rowSpan=1)=>({name,colSpan,rowSpan});"+
    "return planningHtmlTableGrid(["+
      "{cells:[c('Jour'),c('Matin'),c('Pause',1,3),c('Midi'),c('Après-midi')]},"+
      "{cells:[c('Lundi'),c('Cours A'),c('Cours B'),c('Cours C')]},"+
      "{cells:[c('Mardi'),c('Cours D'),c('Cours E'),c('Cours F')]}"+
    "]).map(row=>row.map(e=>[e.cell.name,e.from,e.to]));})()");
  assert.equal(JSON.stringify(result[2]),JSON.stringify([
    ['Mardi',0,1],['Cours D',1,2],['Pause',2,3],['Cours E',3,4],['Cours F',4,5]
  ]));
});
test('les colonnes après une séparation sont lues même si leur en-tête est sur deux lignes',()=>{
  const result=run("(()=>{"+
    "const word=(x,y,text)=>({x,y,w:24,h:10,text});"+
    "return planningImageColumns("+
      "[{x:170,start:'08:00',end:'10:00'},{x:320,start:'10:30',end:'12:30'}],"+
      "[0,100,250,400,430,580,730,880],"+
      "[word(130,62,'08h-10h'),word(280,62,'10h30-12h30'),"+
       "word(470,53,'12h30'),word(470,65,'-14h30'),word(610,62,'14h30-16h00'),"+
       "word(770,125,'Cours sans heure lisible')],"+
      "100,240,40,900).map(p=>[p.start,p.end,!!p.unresolved]);})()");
  assert.equal(JSON.stringify(result),JSON.stringify([
    ['08:00','10:00',false],['10:30','12:30',false],['12:30','14:30',false],
    ['14:30','16:00',false],['','',true]
  ]));
});

// Afficher et corriger chaque ligne reconnue avant l’enregistrement.
let planningImportSources=[];
let planningImportDuplicateCount=0;
let planningImportFailures=new Map();
const planningSourceWeeks=new Map();
const planningAmbiguousSources=new Set();
const planningMonths=['janvier','fevrier','mars','avril','mai','juin','juillet','aout','septembre','octobre','novembre','decembre'];
function planningDateCandidates(value){
  const text=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const dates=[];
  const add=(year,month,day)=>{
    const d=new Date(year,month-1,day,12);
    if(year>=2000&&year<=2100&&d.getFullYear()===year&&d.getMonth()===month-1&&d.getDate()===day)dates.push(key(d));
  };
  const month=planningMonths.join('|');
  const ranges=new RegExp('\\b(?:semaine\\s+)?du\\s+(\\d{1,2})(?:\\s+('+month+'))?\\s+au\\s+(\\d{1,2})\\s+('+month+')\\s+(20\\d{2})\\b','g');
  for(const m of text.matchAll(ranges)){
    const endMonth=planningMonths.indexOf(m[4])+1, startMonth=m[2]?planningMonths.indexOf(m[2])+1:endMonth;
    const year=Number(m[5]);
    add(startMonth>endMonth?year-1:year,startMonth,Number(m[1]));add(year,endMonth,Number(m[3]));
  }
  if(dates.length)return [...new Set(dates)];
  for(const m of text.matchAll(/\b(20\d{2})[-/](\d{2})[-/](\d{2})\b/g))add(+m[1],+m[2],+m[3]);
  for(const m of text.matchAll(/\b(\d{1,2})[/. -](\d{1,2})[/. -](20\d{2})\b/g))add(+m[3],+m[2],+m[1]);
  const named=new RegExp('\\b(\\d{1,2})\\s+('+month+')\\s+(20\\d{2})\\b','g');
  for(const m of text.matchAll(named))add(+m[3],planningMonths.indexOf(m[2])+1,+m[1]);
  return [...new Set(dates)];
}
function planningWeekFromText(value){
  const weeks=[...new Set(planningDateCandidates(value).map(planningMonday))];
  return weeks.length===1?weeks[0]:null;
}
async function planningFileWeek(file,rows){
  let content=rows.find(row=>row._planningDateText)?._planningDateText||'';
  const ext=file.name.split('.').pop().toLowerCase();
  try{
    if(ext==='docx'&&window.mammoth)content=(await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value;
    else if(ext==='pdf'&&window.pdfjsLib){
      const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
      const pages=[];
      for(let i=1;i<=pdf.numPages;i++)pages.push((await (await pdf.getPage(i)).getTextContent()).items.map(x=>x.str).join(' '));
      content=pages.join('\n');
    }else if(/^(xlsx|xls|ods)$/.test(ext)&&window.XLSX){
      const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
      content=book.SheetNames.map(name=>XLSX.utils.sheet_to_csv(book.Sheets[name])).join('\n');
    }else if(/^(csv|tsv|txt|html|htm)$/.test(ext))content=await file.text();
  }catch(e){console.warn('Dates du fichier non reconnues',e)}
  const fromName=planningWeekFromText(file.name),fromContent=planningWeekFromText(content);
  const contentWeeks=[...new Set(planningDateCandidates(content).map(planningMonday))];
  if(contentWeeks.length>1||fromName&&fromContent&&fromName!==fromContent){
    planningAmbiguousSources.add(file.name);return null;
  }
  return fromContent||fromName;
}
function planningHasContent(value){
  return /[\p{L}\p{N}]/u.test(String(value||'').replace(/[\u200b-\u200d\ufeff]/g,''));
}
function planningCellText(node){
  if(!node)return '';
  if(node.nodeType===3)return node.textContent||'';
  if(node.nodeName==='BR')return '\n';
  const text=[...node.childNodes].map(planningCellText).join('');
  if(!planningHasContent(text)&&/^(P|DIV|LI|TR|TD|TH)$/.test(node.nodeName))return '';
  return /^(P|DIV|LI|TR|TD|TH)$/.test(node.nodeName)?text+'\n':text;
}
function planningTeacherKey(value){
  const name=splitPlanningTeacherField(value).formateur;
  return String(name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLocaleLowerCase('fr').replace(/^(?:madame|monsieur|mme|mlle|melle|mr|m)(?:\.\s*|\s+)/,'')
    .replace(/[.\s]+/g,' ').trim();
}
function planningTeacherTitle(value){
  const name=splitPlanningTeacherField(value).formateur;
  if(/^(?:madame|mme|melle|mlle)(?:\.|\s)/i.test(name))return 'female';
  if(/^(?:monsieur|mr|m)(?:\.|\s)/i.test(name))return 'male';
  return '';
}
function compatiblePlanningTeachers(a,b){
  const first=planningTeacherTitle(a),second=planningTeacherTitle(b);
  return !first||!second||first===second;
}
function splitPlanningTeacherField(value){
  const text=normalizePlanningCellText(value).trim();
  const room=text.match(/\bSALLE\s*(?:MI|\d+|[A-Z](?![\p{L}\d]))\s*$/iu);
  const first=(room?text.slice(0,room.index):text)
    .split(/\s*[/|,;&+]\s*|\s+\b(?:et|ou)\b\s+/iu)[0].replace(/[\s/|,;:]+$/g,'').trim();
  return {
    formateur:/^(?:KAMA|NDIAYE)$/iu.test(first)?'M '+first.toLocaleUpperCase('fr'):first,
    salle:room?.[0].replace(/SALLE\s*/i,'SALLE ').trim()||''
  };
}
function isPlanningSubjectLabel(value){
  const text=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  return /^(?:tp|td|cm|eps)(?:\b|[.:])/i.test(text)||/^(?:m[.\s]+)?m?etres?\b/i.test(text);
}
function cleanPlanningCourseFields(course){
  const split=splitPlanningTeacherField(course.formateur);
  const missingRoom=!course.salle||/^à préciser$/i.test(String(course.salle).trim());
  const subjectLabel=isPlanningSubjectLabel(split.formateur)||/^(?:à préciser|non renseigné|inconnu|[-—])$/i.test(split.formateur);
  return {...course,filiere:canonicalPlanningClassName(course.filiere),formateur:subjectLabel?'':split.formateur,salle:missingRoom&&split.salle?split.salle:course.salle};
}
function planningNameDistance(a,b){
  let previous=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const current=[i];
    for(let j=1;j<=b.length;j++)current[j]=Math.min(current[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
    previous=current;
  }
  return previous[b.length];
}
function closePlanningTeacher(name,directory){
  const key=planningTeacherKey(name),words=key.split(' ');
  if(!key||words.some(word=>word.length<4))return null;
  const candidates=[];
  for(const teacher of directory){
    if(!teacher.active||!compatiblePlanningTeachers(name,teacher.full_name))continue;
    const full=planningTeacherKey(teacher.full_name).split(' ');
    const target=words.length===1?[full.at(-1)]:full;
    if(target.length!==words.length)continue;
    const distance=words.reduce((sum,word,i)=>sum+planningNameDistance(word,target[i]||''),0);
    const limit=key.length>=7&&words.length>1?2:1;
    if(distance>0&&distance<=limit)candidates.push({teacher,distance});
  }
  if(!candidates.length)return null;
  const best=Math.min(...candidates.map(item=>item.distance));
  const winners=candidates.filter(item=>item.distance===best).map(item=>item.teacher);
  const identities=new Set(winners.map(teacher=>planningTeacherKey(teacher.full_name)));
  return identities.size===1?preferredPlanningTeacher(winners):null;
}
function matchingPlanningTeacher(name,directory){
  const key=planningTeacherKey(name);
  if(!key||key==='a preciser'||isPlanningSubjectLabel(name))return null;
  const matches=directory.filter(teacher=>teacher.active&&planningTeacherKey(teacher.full_name)===key&&compatiblePlanningTeachers(name,teacher.full_name));
  return matches.length?preferredPlanningTeacher(matches):closePlanningTeacher(name,directory);
}
function preferredPlanningTeacher(matches){
  if(matches.length<2)return matches[0]||null;
  const linked=matches.filter(teacher=>teacher.user_id);
  if(linked.length>1)return null;
  if(linked.length===1)return linked[0];
  return [...matches].sort((a,b)=>String(a.id||a.full_name).localeCompare(String(b.id||b.full_name),'fr'))[0];
}
function planningCourseDisplay(course,directory){
  const cleaned=cleanPlanningCourseFields(course);
  if(!cleaned.formateur)return {...cleaned,salle:roomName(cleaned.salle)};
  const teacher=directory.find(item=>item.id===course.teacher_id)||matchingPlanningTeacher(cleaned.formateur,directory);
  return {...cleaned,salle:roomName(cleaned.salle),formateur:teacher?splitPlanningTeacherField(teacher.full_name).formateur:cleaned.formateur};
}
function applyEpsPlanningDetails(course){
  const subject=String(course.cours||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  if(!/^(?:m[o0]?\d{1,3}\s*[:—–-]?\s*)?eps\b/i.test(subject))return course;
  return {...course,salle:'Terrain',formateur:'M BASS',type:'Pratique'};
}
function suggestedPlanningTeacher(name){
  const key=planningTeacherKey(name);
  if(!key||key.includes(' ')||!/^\s*(?:madame|monsieur|mme|mlle|melle|mr|m)\.?\s+/i.test(name))return null;
  const matches=teachers.filter(teacher=>teacher.active&&planningTeacherKey(teacher.full_name).split(' ').at(-1)===key);
  return matches.length===1?matches[0]:null;
}
function resolvePlanningTeacherNames(items,directory){
  const newNames=new Map(),batchFullNames=new Map();
  for(const item of items){
    const name=cleanPlanningCourseFields(item).formateur,key=planningTeacherKey(name);
    if(key.includes(' '))batchFullNames.set(key,name);
  }
  return items.map(item=>{
    const cleaned=cleanPlanningCourseFields(item),name=cleaned.formateur,key=planningTeacherKey(name);
    if(!key||key==='a preciser')return cleaned;
    const exact=directory.filter(teacher=>planningTeacherKey(teacher.full_name)===key&&compatiblePlanningTeachers(name,teacher.full_name));
    const active=exact.filter(teacher=>teacher.active);
    const preferred=preferredPlanningTeacher(active);
    if(active.length&&!preferred)return cleaned;
    if(preferred)return {...cleaned,formateur:splitPlanningTeacherField(preferred.full_name).formateur};
    if(exact.length)return cleaned;
    const close=closePlanningTeacher(name,directory);
    if(close)return {...cleaned,formateur:splitPlanningTeacherField(close.full_name).formateur};
    const shortName=!key.includes(' ')&&/^\s*(?:madame|monsieur|mme|mlle|melle|mr|m)(?:\.\s*|\s+)/i.test(name);
    if(shortName){
      const candidates=new Map();
      for(const teacher of directory.filter(teacher=>teacher.active&&compatiblePlanningTeachers(name,teacher.full_name))){
        const fullKey=planningTeacherKey(teacher.full_name);
        if(fullKey.includes(' ')&&fullKey.split(' ').at(-1)===key)candidates.set(fullKey,teacher.full_name);
      }
      for(const [fullKey,fullName] of batchFullNames){
        if(fullKey.split(' ').at(-1)===key&&!candidates.has(fullKey))candidates.set(fullKey,fullName);
      }
      if(candidates.size>1)return cleaned;
      if(candidates.size===1)return {...cleaned,formateur:[...candidates.values()][0]};
    }
    const sameName=[...newNames.values()].filter(candidate=>planningTeacherKey(candidate)===key&&compatiblePlanningTeachers(name,candidate));
    if(sameName.length>1)return cleaned;
    if(sameName.length===1)return {...cleaned,formateur:sameName[0]};
    newNames.set(key+'|'+planningTeacherTitle(name),name);
    return cleaned;
  });
}
function shouldRegisterPlanningTeacher(name,directory){
  const key=planningTeacherKey(name);
  if(!key||key==='a preciser'||isPlanningSubjectLabel(name))return false;
  if(directory.some(teacher=>planningTeacherKey(teacher.full_name)===key&&compatiblePlanningTeachers(name,teacher.full_name)))return false;
  if(!key.includes(' ')&&planningTeacherTitle(name)&&directory.some(teacher=>
    compatiblePlanningTeachers(name,teacher.full_name)&&planningTeacherKey(teacher.full_name).split(' ').at(-1)===key))return false;
  return true;
}

// Ignorer les cellules vides et les pauses du planning.
parseWeeklyMatrix=rows=>{
  const headerIndex=rows.findIndex(row=>/horaire|heure|créneau|creneau/i.test(String(row[0]||''))&&row.filter(value=>canonicalDay(String(value))).length>=2);
  if(headerIndex<0)return [];
  const header=rows[headerIndex].map(value=>canonicalDay(String(value||''))),out=[];
  for(const row of rows.slice(headerIndex+1)){
    const time=planningTimeRanges(row[0])[0];
    if(!time)continue;
    for(let i=1;i<row.length;i++){
      const jour=header[i],raw=String(row[i]||'').trim();
      if(!jour||!planningHasContent(raw)||/^(?:pause|libre|repos)$/i.test(raw))continue;
      const text=normalizePlanningCellText(raw.replace(/\r?\n+/g,' / '));
      const room=text.match(/\b(?:salle\s*(?:mi|\d+|[a-z](?![\p{L}\d]))|atelier\s+[\p{L}\d-]+|labo(?:ratoire)?\s+[\p{L}\d-]+|centres?\s+ress?ources?)/iu);
      const teacherCandidate=text.match(/\b(?:madame|monsieur|mme|mlle|melle|mr|m)(?:\.\s*|\s+)[\p{L}][\p{L}'’.-]*(?:\s+(?!(?:salle|atelier|labo|centre|tp|td|cm|eps)\b)[\p{L}][\p{L}'’.-]*){0,2}/iu);
      const teacher=teacherCandidate&&!isPlanningSubjectLabel(teacherCandidate[0])?teacherCandidate:null;
      let cours=text;
      if(room)cours=cours.replace(room[0],' ');
      if(teacher)cours=cours.replace(teacher[0],' ');
      cours=cours.replace(/[|/:;,.·•]+/g,' ').replace(/\s+/g,' ').trim();
      if(/^P\.?\s*C\.?$/i.test(cours))cours='PHYSIQUE CHIMIE';
      out.push({jour,debut:time.start,fin:time.end,cours:cours||raw,
        formateur:teacher?.[0].trim()||'',salle:room?.[0].trim()||'À préciser',
        filiere:'',type:/labo|atelier/i.test(room?.[0]||'')?'Pratique':'Cours'});
    }
  }
  return out;
};

function parsePlanningGridCell(value){
  let text=normalizePlanningCellText(String(value||'').replace(/\r?\n+/g,' / '));
  if(!planningHasContent(text)||/^(?:pause|libre|repos|r[eé]cr[eé]ation)$/i.test(text))return null;
  const room=text.match(/\b(?:salle\s*(?:mi|\d+|[a-z](?![\p{L}\d]))|atelier\s+[\p{L}\d-]+|labo(?:ratoire)?\s+[\p{L}\d-]+|centres?\s+ress?ources?)/iu);
  const candidate=text.match(/\b(?:madame|monsieur|mme|mlle|melle|mr|m)(?:\.\s*|\s+)[\p{L}][\p{L}'’.-]*(?:\s+(?!(?:salle|atelier|labo|centre|tp|td|cm|eps)\b)[\p{L}][\p{L}'’.-]*){0,2}/iu);
  const teacher=candidate&&!isPlanningSubjectLabel(candidate[0])?candidate:null;
  if(room)text=text.replace(room[0],' ');
  if(teacher)text=text.replace(teacher[0],' ');
  text=text.replace(/[|/:;,.·•]+/g,' ').replace(/\s+/g,' ').trim();
  if(/^p\.?\s*c\.?$/i.test(text))text='PHYSIQUE CHIMIE';
  return {cours:text||String(value).trim(),formateur:teacher?.[0].trim()||'',salle:room?.[0].trim()||'À préciser'};
}
function parseDayRowsMatrix(rows,merges=[],className=''){
  const headerIndex=rows.findIndex(row=>row.filter(value=>planningTimeRanges(value).length).length>=2);
  if(headerIndex<0)return [];
  const times=[];
  rows[headerIndex].forEach((value,col)=>{
    const range=planningTimeRanges(value)[0];if(!range)return;
    const merged=merges.find(m=>m.s.r===headerIndex&&m.s.c===col);
    times.push({from:col,to:merged?merged.e.c+1:col+1,start:range.start,end:range.end});
  });
  const teachingTimes=planningNormalizeHeaderSlots(times);
  const out=[];
  for(let r=headerIndex+1;r<rows.length;r++){
    const row=rows[r],day=canonicalDay(String(row[0]||''));if(!day)continue;
    for(let col=1;col<row.length;col++){
      const parsed=parsePlanningGridCell(row[col]);if(!parsed)continue;
      const merged=merges.find(m=>m.s.r===r&&m.s.c===col),end=merged?merged.e.c+1:col+1;
      for(const slot of planningCourseSlotGroups(planningCoveredSlots(teachingTimes,col,end))){
        out.push({...parsed,jour:day,debut:slot.start,fin:slot.end,filiere:className,
          type:/atelier|labo/i.test(parsed.salle)?'Pratique':'Cours'});
      }
    }
  }
  return out;
}
const originalNormalizePlanningRows=normalizeRows;
normalizeRows=rows=>{
  const dayRows=parseDayRowsMatrix(rows);
  if(dayRows.length)return dayRows;
  const norm=value=>String(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  const headerIndex=rows.findIndex(row=>row.some(value=>/^(?:date|date du cours|date de cours|course date)$/.test(norm(value))));
  if(headerIndex>=0){
    const header=rows[headerIndex],column=header.findIndex(value=>/^(?:date|date du cours|date de cours|course date)$/.test(norm(value)));
    const out=[];
    for(const row of rows.slice(headerIndex+1)){
      const value=row[column];let date=null;
      if(!row.some(cell=>String(cell??'').trim()))continue;
      if(value instanceof Date&&!Number.isNaN(value.getTime()))date=key(value);
      else if(typeof value==='number'&&window.XLSX){
        const d=XLSX.SSF.parse_date_code(value);
        if(d)date=planningDateCandidates(d.y+'-'+String(d.m).padStart(2,'0')+'-'+String(d.d).padStart(2,'0'))[0];
      }else date=planningDateCandidates(value)[0]||null;
      if(!date)throw Error('Une ligne du tableau contient une date illisible ou absente. Corrigez-la avant l’import.');
      const copy=[...row];copy[column]=weekdays[(new Date(date+'T12:00:00').getDay()+6)%7];
      for(const course of originalNormalizePlanningRows([header,copy])){
        course.jour=weekdays[(new Date(date+'T12:00:00').getDay()+6)%7];
        out.push({...course,_sourceCourseDate:date});
      }
    }
    if(out.length)return out;
  }
  return originalNormalizePlanningRows(rows);
};
const originalReadPlanningFile=readFileOne;
readFileOne=async file=>{
  if(!/\.(?:xlsx|xls|ods)$/i.test(file.name)||!window.XLSX)return originalReadPlanningFile(file);
  const book=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true}),out=[];
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name];if(!sheet['!ref'])continue;
    const origin=XLSX.utils.decode_range(sheet['!ref']).s;
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
    const merges=(sheet['!merges']||[]).map(m=>({
      s:{r:m.s.r-origin.r,c:m.s.c-origin.c},e:{r:m.e.r-origin.r,c:m.e.c-origin.c}
    }));
    const label=/^(?:sheet|feuil(?:le)?|tableau)\s*\d*$/i.test(name)?'':name;
    const parsed=parseDayRowsMatrix(rows,merges,label);
    out.push(...(parsed.length?parsed:normalizeRows(rows)));
  }
  return out.map(course=>({...course,upload_file_name:file.name}));
};
readFile=async files=>{
  const selected=Array.from(files||[]);
  if(!selected.length)return;
  planningImportSources=selected.map(file=>file.name);
  planningImportDuplicateCount=0;
  planningImportFailures=new Map();
  planningSourceWeeks.clear();
  planningAmbiguousSources.clear();
  pending=[];
  for(const file of selected){
    try{
      const rows=planningNormalizeImportedSlots(await readFileOne(file));
      planningSourceWeeks.set(file.name,await planningFileWeek(file,rows));
      pending.push(...rows.map(cleanPlanningCourseFields).map(applyEpsPlanningDetails));
    }catch(error){planningImportFailures.set(file.name,error.message||'Lecture impossible')}
  }
  renderPreview(pending);
};
const renderBasicPreview=renderPreview;
renderPreview=list=>{
  for(const course of list){
    const start=normalizeTime(course.debut),end=normalizeTime(course.fin);
    if(start==='10:00'&&end==='12:00'){course.debut='10:30';course.fin='12:30';}
    else if(start==='14:30'&&end==='16:00'){course.debut='14:30';course.fin='16:30';}
    course.course_date=planningDateForDay(course._sourceCourseDate?planningMonday(course._sourceCourseDate):planningSourceWeeks.get(course.upload_file_name||''),course.jour);
    delete course._planningDateText;
  }
  renderBasicPreview(list);
  const result=$('#importResult');
  if(!result)return;
  if(planningImportDuplicateCount){
    result.insertAdjacentHTML('afterbegin','<div class="modal-note"><strong>'+planningImportDuplicateCount+' doublon(s) exact(s) dans les fichiers sélectionnés ont été ignorés.</strong> Une seule occurrence de chaque cours est conservée dans l’aperçu.</div>');
  }
  if(!list.length&&!planningImportFailures.size){
    result.innerHTML='<p class="modal-sub">Aucun cours reconnu. Les cases vides et les pauses sont ignorées.</p>';
    $('#confirmImport').disabled=true;
    return;
  }
  result.querySelector('.table-scroll')?.remove();
  const sources=[...new Set([...planningImportSources,...list.map(c=>c.upload_file_name||'')])];
  if(!sources.length)sources.push('');
  const fields=['jour','debut','fin','cours','filiere','salle','formateur'];
  const labels=['Jour','Début','Fin','Cours','Classe','Salle','Formateur'];
  const editor=document.createElement('div');
  const unusual=list.filter(c=>{
    const start=normalizeTime(c.debut),end=normalizeTime(c.fin);
    return !start||!end||![120,240].includes(planningTeachingMinutes(start,end));
  }).length;
  const classSlots=new Map();
  for(const course of list){
    if(!course.filiere?.trim())continue;
    const slot=JSON.stringify([course.upload_file_name,course.course_date,course.jour,course.filiere.trim().toLowerCase(),course.debut,course.fin]);
    if(!classSlots.has(slot))classSlots.set(slot,[]);
    classSlots.get(slot).push(course);
  }
  const differing=[...classSlots.values()].filter(rows=>new Set(rows.map(c=>String(c.cours).trim().toLowerCase())).size>1);
  editor.innerHTML='<p class="modal-sub">Les sous-créneaux CFPI sont regroupés en 08h–10h, 10h30–12h30, 12h30–14h30 et 14h30–16h30. Les cases vides sont ignorées. Vérifiez les cours avant l’enregistrement.</p>'+
    (differing.length?'<div class="error-list"><strong>Plusieurs intitulés dans une même classe et plage</strong><br>'+
      differing.slice(0,6).map(rows=>escapeHtml(rows[0].jour+' · '+rows[0].filiere+' · '+rows[0].debut+'–'+rows[0].fin+' : '+rows.map(c=>c.cours).join(' / '))).join('<br>')+
      '<br>Vérifiez ces lignes dans le tableau. Tous les intitulés sont conservés.</div>':'')+
    (unusual?'<div class="error-list">'+unusual+' cours ont une durée différente de 2h ou 4h. Vérifiez leurs heures dans le tableau.</div>':'')+
    '<div class="modal-note"><strong>Cours reconnus par créneau</strong><br>'+
    [['08:00','10:00'],['10:30','12:30'],['12:30','14:30'],['14:30','16:30']].map(([start,end])=>
      start+'–'+end+' · '+list.filter(c=>c.debut===start&&c.fin===end).length
    ).join('<br>')+'<br>Enseignements de 4h · '+list.filter(c=>{
      const start=normalizeTime(c.debut),end=normalizeTime(c.fin);
      return start&&end&&planningTeachingMinutes(start,end)===240;
    }).length+'<br>Les autres horaires restent visibles dans le tableau ci-dessous.</div>'+
    sources.map((source,sourceIndex)=>{
      const rows=list.map((course,index)=>({course,index})).filter(({course})=>(course.upload_file_name||'')===source);
      if(!rows.length)return '<section style="margin:12px 0"><strong>'+escapeHtml(source||'Planning')+' · Aucun cours reconnu</strong></section>';
      const missingColumns=new Map();
      for(const {course,index} of rows){
        if(course._planningUnresolvedColumn&&(!course.debut||!course.fin)&&!missingColumns.has(course._planningUnresolvedColumn))
          missingColumns.set(course._planningUnresolvedColumn,index);
      }
      return '<section style="margin:12px 0"><strong>'+escapeHtml(source||'Planning')+' · '+rows.length+' cours</strong>'+
        (rows.every(({course})=>course._sourceCourseDate)?'<p>Dates conservées depuis les lignes du fichier.</p>':
        '<p><label>Semaine du planning <input type="date" data-source-week="'+sourceIndex+'" value="'+escapeHtml(planningSourceWeeks.get(source)||'')+'" required></label> '+(planningAmbiguousSources.has(source)?'Plusieurs semaines ou dates contradictoires ont été détectées. Séparez les semaines dans des fichiers distincts si nécessaire.':planningSourceWeeks.get(source)?'':'Date non reconnue. Choisissez une date de la semaine du fichier.')+'</p>')+
        [...missingColumns.values()].map((index,i)=>'<div class="modal-note">Colonne de cours '+(i+1)+' à droite d’un en-tête horaire illisible. Indiquez ses heures pour tous les cours de cette colonne. '+
          '<label>Début <input type="time" data-column-start="'+index+'"></label> <label>Fin <input type="time" data-column-end="'+index+'"></label> '+
          '<button class="button button-light" data-fill-column="'+index+'">Appliquer aux cours</button><span data-column-error="'+index+'"></span></div>').join('')+
        '<div class="table-scroll"><table class="preview-table"><thead><tr>'+labels.map(label=>'<th>'+label+'</th>').join('')+'<th></th></tr></thead><tbody>'+
        rows.map(({course,index})=>'<tr>'+fields.map(field=>{
          const value=escapeHtml(course[field]||'');
          const control=field==='jour'?'<select data-row="'+index+'" data-field="jour">'+weekdays.map(day=>'<option '+(day===course.jour?'selected':'')+'>'+day+'</option>').join('')+'</select>':
            field==='formateur'&&!String(course.formateur||'').trim()?'<input aria-label="Formateur (facultatif)" data-row="'+index+'" data-field="formateur" type="text" value="" placeholder="À affecter plus tard">':
            '<input aria-label="'+field+'" data-row="'+index+'" data-field="'+field+'" type="'+(['debut','fin'].includes(field)?'time':'text')+'" value="'+value+'">';
          const suggestion=field==='formateur'?suggestedPlanningTeacher(course.formateur):null;
          return '<td>'+control+(suggestion?'<button class="button button-light" data-associate="'+index+'">Associer à '+escapeHtml(suggestion.full_name)+'</button>':'')+(field==='jour'&&course.course_date?'<small>'+escapeHtml(course.course_date)+'</small>':'')+'</td>';
        }).join('')+'<td><button class="button button-light" data-remove-row="'+index+'">Retirer</button></td></tr>').join('')+
        '</tbody></table></div></section>';
    }).join('');
  result.append(editor);
  editor.querySelectorAll('[data-source-week]').forEach(input=>input.onchange=()=>{
    planningSourceWeeks.set(sources[Number(input.dataset.sourceWeek)],input.value?planningMonday(input.value):null);
    renderPreview(list);
  });
  editor.querySelectorAll('[data-fill-column]').forEach(button=>button.onclick=()=>{
    const index=Number(button.dataset.fillColumn),row=list[index];
    const start=editor.querySelector('[data-column-start="'+index+'"]').value;
    const end=editor.querySelector('[data-column-end="'+index+'"]').value;
    if(!start||!end||toMin(end)<=toMin(start)){
      editor.querySelector('[data-column-error="'+index+'"]').textContent=' Vérifiez le début et la fin.';
      return;
    }
    for(const course of list)if(course.upload_file_name===row.upload_file_name&&course._planningUnresolvedColumn===row._planningUnresolvedColumn){
      course.debut=start;course.fin=end;
    }
    renderPreview(list);
  });
  const missingTeachers=list.filter(course=>!String(course.formateur||'').trim()).length;
  if(missingTeachers){
    const warning=document.createElement('div');
    warning.className='error-list';
    warning.innerHTML='<strong>Formateur à affecter ultérieurement</strong><br>'+missingTeachers+' cours n’ont pas encore de formateur. Ces cours seront importés normalement et signalés dans le tableau de bord du Chef des travaux pour affectation.';
    result.prepend(warning);
  }
  if(planningImportFailures.size){
    const warnings=document.createElement('div');
    warnings.className='error-list';
    warnings.innerHTML='<strong>Fichiers à vérifier</strong>'+[...planningImportFailures].map(([name,message],i)=>
      '<p>'+escapeHtml(name)+' · '+escapeHtml(message)+' <button class="button button-light" data-ignore-file="'+i+'">Exclure ce fichier</button></p>').join('');
    result.prepend(warnings);
    const failedNames=[...planningImportFailures.keys()];
    warnings.querySelectorAll('[data-ignore-file]').forEach(button=>button.onclick=()=>{
      const name=failedNames[Number(button.dataset.ignoreFile)];
      if(!window.confirm('Exclure « '+name+' » de cet import ?'))return;
      planningImportFailures.delete(name);
      planningImportSources=planningImportSources.filter(source=>source!==name);
      renderPreview(list);
    });
    $('#confirmImport').disabled=true;
  }
  editor.querySelectorAll('[data-field]').forEach(input=>input.onchange=()=>{
    list[Number(input.dataset.row)][input.dataset.field]=input.value.trim();
    renderPreview(list);
  });
  editor.querySelectorAll('[data-remove-row]').forEach(button=>button.onclick=()=>{
    list.splice(Number(button.dataset.removeRow),1);renderPreview(list);
  });
  editor.querySelectorAll('[data-associate]').forEach(button=>button.onclick=()=>{
    const row=list[Number(button.dataset.associate)],teacher=suggestedPlanningTeacher(row.formateur);
    if(teacher){row.formateur=teacher.full_name;renderPreview(list)}
  });
  $('#confirmImport').disabled=list.some(course=>!course.course_date)||planningImportFailures.size>0;
};

// La grille suit les heures de début et de fin du planning importé.
const renderHourlyGrid=gridRender;
gridRender=()=>{
  renderHourlyGrid();
  const grid=$('#scheduleGrid');
  if(!grid||$('#title')?.textContent.trim().startsWith('Salles'))return;
  const day=dayName(selectedDate),chosenClass=$('#classFilter')?.value,query=searchQuery.trim().toLocaleLowerCase('fr');
  const visible=coursesVisibleForCurrentUser();
  const dayCourses=visible.filter(c=>c.jour===day&&(!chosenClass||chosenClass==='all'||c.filiere===chosenClass));
  const valid=dayCourses.filter(c=>/^\d{2}:\d{2}$/.test(c.debut)&&/^\d{2}:\d{2}$/.test(c.fin)&&toMin(c.fin)>toMin(c.debut));
  // Créneaux du planning CFPI. La pause de 10h à 10h30 reste hors filtre.
  const slots=[
    {start:'08:00',end:'10:00'},
    {start:'10:30',end:'12:30'},
    {start:'12:30',end:'14:30'},
    {start:'14:30',end:'16:30'}
  ];
  const hourSelect=$('#hourFilter'),previous=hourSelect.value;
  hourSelect.innerHTML='<option value="all">Toutes</option>'+slots.map(slot=>'<option value="'+slot.start+'">'+slot.start+'–'+slot.end+'</option>').join('');
  hourSelect.value=slots.some(slot=>slot.start===previous)?previous:'all';
  const shownSlots=hourSelect.value==='all'?slots:slots.filter(slot=>slot.start===hourSelect.value);
  const mode=$('#viewMode').value,status=$('#statusFilter').value;
  const entities=mode==='rooms'?rooms.map(r=>({name:r.name,sub:r.type,field:'salle'})):
    teachers.filter(t=>t.active&&(currentProfile?.role!=='formateur'||t.id===currentProfile.teacher_id||
      (!currentProfile.teacher_id&&t.full_name===currentProfile.full_name)))
      .map(t=>({name:t.full_name,sub:'Formateur',field:'formateur'}));
  const cells=entity=>shownSlots.map(slot=>valid.filter(c=>c[entity.field]===entity.name&&
    toMin(c.debut)<toMin(slot.end)&&toMin(c.fin)>toMin(slot.start)));
  const rows=entities.filter(e=>e.name.toLocaleLowerCase('fr').includes(query)).map(e=>({entity:e,cells:cells(e)}))
    .filter(row=>status==='all'||row.cells.some(items=>status==='occupied'?items.length:!items.length));
  const heading='<thead><tr><th>'+(mode==='rooms'?'SALLE':'FORMATEUR')+'</th>'+
    shownSlots.map(slot=>'<th>'+slot.start+'–'+slot.end+'</th>').join('')+'</tr></thead>';
  const body=rows.map(row=>'<tr><td><span class="room-name">'+escapeHtml(row.entity.name)+'</span><span class="room-type">'+escapeHtml(row.entity.sub)+'</span></td>'+
    row.cells.map(items=>{
      const shown=status==='all'||(status==='occupied'?items.length:!items.length);
      if(!shown)return '<td><div class="slot filtered-out">—</div></td>';
      if(!items.length)return '<td><div class="slot free"><div class="slot-name">Libre</div><div class="slot-meta">Disponible</div></div></td>';
      return '<td>'+items.map(c=>'<div class="slot occupied"><div class="slot-name">'+escapeHtml(c.cours)+'</div><div class="slot-meta">'+
        [c.filiere||'Classe à préciser',c.formateur,c.salle,c.debut+'–'+c.fin].filter(Boolean).map(escapeHtml).join(' · ')+'</div></div>').join('')+'</td>';
    }).join('')+'</tr>').join('');
  grid.innerHTML='<table class="schedule-grid">'+heading+'<tbody>'+(body||'<tr><td class="empty-state" colspan="'+(shownSlots.length+1)+'">Aucun résultat pour ces filtres.</td></tr>')+'</tbody></table>';
  $('#resultCount').textContent=rows.length+' '+(mode==='rooms'?'salle(s)':'formateur(s)')+' affiché(s) · '+dayCourses.length+' cours ce jour';
};

async function refreshConflictState(showDetails=false,conflictDay=dayName(selectedDate)){
  const buttons=[...document.querySelectorAll('[data-refresh-conflicts]')];
  buttons.forEach(button=>{button.disabled=true;button.textContent='Actualisation…'});
  try{
    if(window.refreshPlanningForConflicts)await window.refreshPlanningForConflicts();
    render();
    if(showDetails)showConflicts(conflictDay);
    toast('État des chevauchements actualisé');
  }catch(error){
    toast('Actualisation impossible · '+(error.message||'Réessayez.'));
  }finally{
    buttons.forEach(button=>{button.disabled=false;button.textContent='↻ Actualiser'});
  }
}
function planningConflictValueKey(value){
  return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr')
    .replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/g,' ').trim();
}
function planningExactCourseKey(course){
  const date=course.course_date||(!remoteMode?'local:'+canonicalDay(String(course.jour||'')):null);
  if(!date)return null;
  return JSON.stringify([date,normalizeTime(course.debut),normalizeTime(course.fin),roomKey(course.salle),
    planningTeacherTitle(course.formateur),planningTeacherKey(course.formateur),planningConflictValueKey(course.cours),
    planningClassKey(course.filiere),planningConflictValueKey(course.type||'Cours')]);
}
function planningSameExactCourse(a,b){
  const first=planningExactCourseKey(a);
  return Boolean(first&&first===planningExactCourseKey(b));
}
function planningDuplicateGroups(list){
  const groups=new Map();
  for(const course of list.filter(item=>item.active!==false)){
    const signature=planningSharedCourseKey(course);
    if(!signature)continue;
    if(!groups.has(signature))groups.set(signature,[]);
    groups.get(signature).push(course);
  }
  return [...groups.values()].filter(group=>group.length>1);
}
function planningDeduplicateCourses(list,existing=[]){
  const seen=new Set(existing.filter(course=>course.active!==false).map(planningExactCourseKey).filter(Boolean)),items=[];
  let skipped=0;
  for(const course of list){
    const signature=planningExactCourseKey(course);
    if(signature&&seen.has(signature)){skipped++;continue;}
    if(signature)seen.add(signature);
    items.push(course);
  }
  return {items,skipped};
}
function planningSharedCourseKey(course){
  const date=course.course_date||(!remoteMode?'local:'+canonicalDay(String(course.jour||'')):null);
  const start=normalizeTime(course.debut),end=normalizeTime(course.fin);
  const teacher=planningTeacherKey(course.formateur),module=planningConflictValueKey(course.cours);
  if(!date||!start||!end||!teacher||!module)return null;
  return JSON.stringify([date,start,end,teacher,module,planningConflictValueKey(course.type||'Cours')]);
}
function planningIsExactDuplicatePair(pair){
  const first=planningSharedCourseKey(pair.a);
  return Boolean(first&&first===planningSharedCourseKey(pair.b));
}
function planningVisibleUniqueCourses(list){
  const seen=new Set(),result=[];
  for(const course of list){
    if(course.active===false)continue;
    const key=planningSharedCourseKey(course);
    if(key&&seen.has(key))continue;
    if(key)seen.add(key);
    result.push(course);
  }
  return result;
}
function planningIsCurrentOrFutureCourse(course){
  if(course.active===false)return false;
  const date=String(course.course_date||'').slice(0,10);
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date))return true;
  const now=new Date();
  const today=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
  return date>=today;
}
function planningIsMutualizedClassPair(a,b,sameTeacher){
  if(!sameTeacher)return false;
  const startA=normalizeTime(a.debut),endA=normalizeTime(a.fin);
  const startB=normalizeTime(b.debut),endB=normalizeTime(b.fin);
  if(!startA||!endA||startA!==startB||endA!==endB)return false;
  if(planningConflictValueKey(a.cours)!==planningConflictValueKey(b.cours))return false;
  const classA=planningConflictValueKey(a.filiere),classB=planningConflictValueKey(b.filiere);
  if(!classA||!classB||classA===classB)return false;
  // Même formateur, même module, mêmes horaires et classes différentes :
  // il s'agit d'un cours mutualisé, même si les salles diffèrent.
  return true;
}
const rawPlanningConflicts=list=>{
  const found=[];
  const eligible=list.filter(planningIsCurrentOrFutureCourse);
  for(let i=0;i<eligible.length;i++)for(let j=i+1;j<eligible.length;j++){
    const a=eligible[i],b=eligible[j];
    const dateA=a.course_date||(!remoteMode?'local:'+canonicalDay(String(a.jour||'')):null);
    const dateB=b.course_date||(!remoteMode?'local:'+canonicalDay(String(b.jour||'')):null);
    if(!dateA||dateA!==dateB)continue;
    if(planningIsExactDuplicatePair({a,b}))continue;
    const startA=normalizeTime(a.debut),endA=normalizeTime(a.fin),startB=normalizeTime(b.debut),endB=normalizeTime(b.fin);
    if(!startA||!endA||!startB||!endB||toMin(startA)>=toMin(endB)||toMin(startB)>=toMin(endA))continue;
    const unknown=value=>!value||planningConflictValueKey(value)==='a preciser';
    const sameRoom=roomKey(a.salle)===roomKey(b.salle)&&!unknown(a.salle);
    const teacherA=planningTeacherKey(a.formateur),teacherB=planningTeacherKey(b.formateur);
    const sameTeacher=Boolean(teacherA&&teacherA===teacherB&&!unknown(a.formateur)&&!unknown(b.formateur));
    const classA=planningConflictValueKey(a.filiere),classB=planningConflictValueKey(b.filiere);
    const sameClass=Boolean(classA&&classA===classB&&!unknown(a.filiere)&&!unknown(b.filiere));
    // Même formateur + même module + mêmes horaires dans plusieurs classes :
    // un cours mutualisé, pas un conflit, quelle que soit la salle.
    if(planningIsExactDuplicatePair({a,b})||planningIsMutualizedClassPair(a,b,sameTeacher))continue;
    // Une salle, un formateur ou une classe ne peuvent pas être mobilisés simultanément.
    if(sameRoom||sameTeacher||sameClass)found.push({a,b,sameRoom,sameTeacher,sameClass});
  }
  return found;
};
const originalVisiblePlanningCourses=coursesVisibleForCurrentUser;
coursesVisibleForCurrentUser=()=>planningVisibleUniqueCourses(planningCoursesForWeek(originalVisiblePlanningCourses(),selectedDate).filter(planningIsCurrentOrFutureCourse));
// Aucun cours n'est exclu selon son intitulé : tous les conflits réels restent visibles.
function excludedPlanningConflict(){return false}
function conflictReviewPair(pair){
  // Une décision concerne une seule paire de cours, jamais une catégorie entière.
  const token=course=>course.id!=null
    ?'id:'+String(course.id)
    :JSON.stringify([
      course.course_date||course._sourceCourseDate||'',
      course.upload_id||course.upload_file_name||'',
      course.jour,course.debut,course.fin,course.cours,course.filiere,
      course.type,course.salle,course.formateur
    ]);
  const ordered=[pair.a,pair.b].sort((a,b)=>token(a).localeCompare(token(b),'fr'));
  const tokens=ordered.map(token);
  return {owner:ordered[0],other:ordered[1],key:JSON.stringify(tokens)};
}
const localConflictReviewKey='cfpi-conflict-reviews-v1';
function localConflictReviews(){
  try{return JSON.parse(localStorage.getItem(localConflictReviewKey)||'{}')}catch{return {}}
}
function conflictReviewStatus(pair){
  const {owner,other,key}=conflictReviewPair(pair);
  if(owner.id!=null&&other.id!=null){const value=owner.conflict_reviews?.[String(other.id)]||'pending';return typeof value==='object'?(value.status||'pending'):value;}
  return localConflictReviews()[key]||'pending';
}
function conflictMoveCandidates(course,list=courses){
 const duration=toMin(course.fin)-toMin(course.debut);if(!Number.isFinite(duration)||duration<=0)return [];
 const eps=/\beps\b/i.test(String(course.cours||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')),roomNames=eps?['Terrain']:[...new Set((rooms||[]).map(r=>r.name).filter(n=>roomKey(n)!=='terrain'))],origin=String(course.course_date||'').slice(0,10),teacher=planningTeacherKey(course.formateur),classKey=planningConflictValueKey(course.filiere),out=[];
 if(!origin)return [];
 const dateAt=offset=>{const d=new Date(origin+'T12:00:00');d.setDate(d.getDate()+offset);return d;};
 const dateKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const dayLabel=d=>new Intl.DateTimeFormat('fr-FR',{weekday:'long'}).format(d);
 for(let offset=0;offset<=21;offset++){
  const dateObj=dateAt(offset),weekday=dateObj.getDay(),date=dateKey(dateObj);
  if(weekday===0)continue;
  const latestEnd=(weekday===5||weekday===6)?12*60+30:18*60;
  for(const room of roomNames)for(let start=8*60;start+duration<=latestEnd;start+=30){
   const end=start+duration,begin=String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0'),finish=String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0');
   if(date===origin&&begin===normalizeTime(course.debut)&&finish===normalizeTime(course.fin)&&roomKey(room)===roomKey(course.salle))continue;
   const blocked=list.some(other=>{
    if(String(other.id)===String(course.id)||other.active===false||String(other.course_date||'').slice(0,10)!==date)return false;
    const os=toMin(other.debut),oe=toMin(other.fin);if(!(start<oe&&os<end))return false;
    const sameTeacher=teacher&&teacher===planningTeacherKey(other.formateur),sameClass=classKey&&classKey===planningConflictValueKey(other.filiere),sameRoom=roomKey(other.salle)===roomKey(room);
    const shared= sameTeacher&&planningConflictValueKey(course.cours)===planningConflictValueKey(other.cours)&&normalizeTime(course.debut)===normalizeTime(other.debut)&&normalizeTime(course.fin)===normalizeTime(other.fin);
    return sameRoom||sameTeacher&&!shared||sameClass;
   });
   if(!blocked)out.push({salle:room,debut:begin,fin:finish,course_date:date,jour:dayLabel(dateObj)});
   if(out.length>=8)return out;
  }
 }
 return out;
}
function samePlanningOccurrence(pair){
  const a=pair.a.course_date||null,b=pair.b.course_date||null;
  return a===b;
}
conflicts=(list=courses)=>rawPlanningConflicts(list===courses?planningCoursesForWeek(list):list)
  .filter(pair=>samePlanningOccurrence(pair)&&!planningIsExactDuplicatePair(pair)&&!excludedPlanningConflict(pair)&&conflictReviewStatus(pair)==='pending');
async function setConflictReview(pair,decision){
  const {owner,other,key}=conflictReviewPair(pair);
  if(window.savePlanningConflictDecision){
    if(owner.id==null||other.id==null)throw Error('Enregistrez d’abord les deux cours.');
    await window.savePlanningConflictDecision(owner.id,other.id,decision);
  }else{
    const saved=localConflictReviews();
    if(decision==='pending')delete saved[key];else saved[key]=decision;
    localStorage.setItem(localConflictReviewKey,JSON.stringify(saved));
  }
}
showConflicts=(requestedDay)=>{
  const day=weekdays.includes(requestedDay)||requestedDay==='all'?requestedDay:dayName(selectedDate);
  const weekCourses=planningCoursesForWeek(courses).filter(planningIsCurrentOrFutureCourse);
  const undatedCount=remoteMode?courses.filter(course=>!course.course_date).length:0;
  const weekPairs=rawPlanningConflicts(weekCourses).filter(pair=>samePlanningOccurrence(pair)&&!planningIsExactDuplicatePair(pair)&&!excludedPlanningConflict(pair));
  const pairs=weekPairs.filter(pair=>day==='all'||pair.a.jour===day);
  const active=pairs.filter(pair=>conflictReviewStatus(pair)==='pending');
  const reviewed=pairs.filter(pair=>conflictReviewStatus(pair)!=='pending');
  const all=[...active,...reviewed];
  const canReview=!currentProfile||currentProfile.role==='chef_travaux';
  const row=(pair,index)=>{
    const state=conflictReviewStatus(pair);
    const reasons=[pair.sameRoom?'Salle : '+pair.a.salle:'',pair.sameTeacher?'Formateur : '+pair.a.formateur:'',pair.sameClass?'Classe : '+pair.a.filiere:''].filter(Boolean);
    const suggestions=canReview?conflictMoveCandidates(pair.a):[];
    return '<div class="error-list" style="margin:9px 0"><strong>'+escapeHtml(pair.a.jour||'Jour à confirmer')+' · '+escapeHtml(pair.a.course_date||'Date non renseignée')+' · '+
      escapeHtml(pair.a.debut>pair.b.debut?pair.a.debut:pair.b.debut)+'–'+escapeHtml(pair.a.fin<pair.b.fin?pair.a.fin:pair.b.fin)+'</strong><br>'+
      escapeHtml(pair.a.cours)+' ('+escapeHtml(pair.a.filiere||'—')+') / '+escapeHtml(pair.b.cours)+' ('+escapeHtml(pair.b.filiere||'—')+')<br>'+
      reasons.map(escapeHtml).join(' · ')+(canReview?'<br><label>Décision <select data-conflict-decision="'+index+'">'+
      [['pending','À régler'],['ignored','Ignoré'],['normal','Normal']].map(([value,label])=>'<option value="'+value+'" '+(value===state?'selected':'')+'>'+label+'</option>').join('')+
      '</select></label>':'')+(canReview?'<br><strong>Propositions de déplacement</strong>'+(suggestions.length?suggestions.map((slot,n)=>'<div class="modal-note"><strong>'+escapeHtml(slot.jour)+' '+escapeHtml(slot.course_date)+'</strong><br>'+escapeHtml(slot.salle)+' · '+slot.debut+'–'+slot.fin+' <button class="button button-light" data-accept-move="'+index+'" data-slot="'+n+'">Accepter</button></div>').join(''):'<p class="modal-sub">Aucun créneau compatible trouvé.</p>'):'')+'</div>';
  };
  openModal('<div class="modal-head"><div><h3>Chevauchements par jour</h3><p class="modal-sub">'+active.length+
     ' chevauchement(s) à régler. Les cours de dates différentes ne sont jamais comparés.</p></div><button class="close-modal" id="closeModal">×</button></div>'+
     '<div class="modal-note"><strong>Contrôle des données</strong><br>'+undatedCount+' ancien(s) cours sans date sont exclus des chevauchements. Les doublons mutualisés sont regroupés dans le planning.</div>'+    '<label class="filter-wrap">Jour <select id="conflictDayFilter">'+
    [...weekdays,'all'].map(value=>{
      const count=weekPairs.filter(pair=>(value==='all'||pair.a.jour===value)&&conflictReviewStatus(pair)==='pending').length;
      return '<option value="'+value+'" '+(day===value?'selected':'')+'>'+(value==='all'?'Tous les jours':value)+' · '+count+'</option>';
    }).join('')+'</select></label>'+
    (active.length?active.map(row).join(''):'<div class="modal-note">Aucun chevauchement à régler.</div>')+
    (reviewed.length?'<details><summary>Décisions enregistrées · '+reviewed.length+'</summary>'+reviewed.map((pair,i)=>row(pair,active.length+i)).join('')+'</details>':'')+
    '<div class="modal-actions"><button class="button button-light" data-refresh-conflicts>↻ Actualiser</button><button class="button button-light" id="closeConflicts">Fermer</button></div>');
  $('#closeConflicts').onclick=closeModal;
  $('#closeModal').onclick=closeModal;
  $('#conflictDayFilter').onchange=e=>showConflicts(e.target.value);
  $('#modal [data-refresh-conflicts]').onclick=()=>refreshConflictState(true,day);
  document.querySelectorAll('[data-accept-move]').forEach(button=>button.onclick=async()=>{const pair=all[Number(button.dataset.acceptMove)],slot=conflictMoveCandidates(pair.a)[Number(button.dataset.slot)];button.disabled=true;try{if(!window.applyPlanningConflictMove)throw Error('Déplacement indisponible.');await window.applyPlanningConflictMove(pair.a.id,slot,pair.b.id);await refreshConflictState(true,day);}catch(error){button.disabled=false;toast('Déplacement non appliqué · '+(error.message||'Réessayez.'));}});
  document.querySelectorAll('[data-refuse-move]').forEach(button=>button.onclick=async()=>{const pair=all[Number(button.dataset.refuseMove)];button.disabled=true;try{await setConflictReview(pair,'ignored');render();showConflicts(day);}catch(error){button.disabled=false;toast('Refus non enregistré · '+(error.message||'Réessayez.'));}});
  document.querySelectorAll('[data-conflict-decision]').forEach(select=>select.onchange=async()=>{
    select.disabled=true;
    try{
      await setConflictReview(all[Number(select.dataset.conflictDecision)],select.value);
      render();showConflicts(day);
    }catch(error){
      select.value=conflictReviewStatus(all[Number(select.dataset.conflictDecision)]);
      select.disabled=false;toast('Décision non enregistrée · '+(error.message||'Réessayez.'));
    }
  });
};
const conflictDetailsButton=$('#seeConflicts');
if(conflictDetailsButton){
  conflictDetailsButton.type='button';
  conflictDetailsButton.onclick=(event)=>{event.preventDefault();try{showConflicts();}catch(error){console.error('Ouverture des points de vigilance impossible',error);toast('Impossible d’afficher les points de vigilance · '+(error.message||'Erreur inattendue.'));}};
  conflictDetailsButton.insertAdjacentHTML('afterend','<button class="text-link" type="button" data-refresh-conflicts>↻ Actualiser</button>');
  conflictDetailsButton.nextElementSibling.onclick=()=>refreshConflictState();
}

function showTeacherHours(){
  const display=(day='all')=>{
    const groups=new Map();
    for(const course of coursesVisibleForCurrentUser()){
      if(!course.formateur||day!=='all'&&course.jour!==day)continue;
      const start=toMin(course.debut),end=toMin(course.fin);
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;
      const key=course.teacher_id||planningTeacherKey(course.formateur);
      if(!groups.has(key))groups.set(key,{name:course.formateur,days:new Map()});
      const days=groups.get(key).days;
      if(!days.has(course.jour))days.set(course.jour,[]);
      days.get(course.jour).push(...planningTeachingIntervals(course.debut,course.fin));
    }
    const minutes=intervals=>{
      let total=0,lastStart=null,lastEnd=null;
      for(const [start,end] of intervals.sort((a,b)=>a[0]-b[0])){
        if(lastEnd===null||start>lastEnd){
          if(lastEnd!==null)total+=lastEnd-lastStart;
          lastStart=start;lastEnd=end;
        }else lastEnd=Math.max(lastEnd,end);
      }
      return total+(lastEnd===null?0:lastEnd-lastStart);
    };
    const within=(intervals,from,to)=>minutes(intervals.map(([a,b])=>[Math.max(a,from),Math.min(b,to)]).filter(([a,b])=>b>a));
    const format=n=>Math.floor(n/60)+' h '+String(n%60).padStart(2,'0');
    const entries=[...groups.values()].map(group=>({
      name:group.name,
      days:weekdays.map(jour=>{
        const intervals=group.days.get(jour)||[];
        return {total:minutes([...intervals]),morning:within(intervals,480,870),evening:within(intervals,870,990)};
      })
    })).map(entry=>({...entry,total:entry.days.reduce((sum,d)=>sum+d.total,0)}))
      .sort((a,b)=>a.name.localeCompare(b.name,'fr'));
    openModal('<div class="modal-head"><div><h3>Heures par formateur</h3><p class="modal-sub">Matin de 08h à 14h30, soir de 14h30 à 16h30. Les heures simultanées sont comptées une seule fois et la pause de 10h à 10h30 est exclue.</p></div><button class="close-modal" id="closeModal">×</button></div>'+
      '<label class="filter-wrap">Période <select id="teacherHoursDay"><option value="all">Semaine</option>'+
      weekdays.map(jour=>'<option '+(jour===day?'selected':'')+'>'+jour+'</option>').join('')+'</select></label>'+
      (entries.length?'<div class="table-scroll"><table class="preview-table"><thead><tr><th>Formateur</th>'+
      (day==='all'?weekdays.map(jour=>'<th>'+jour.slice(0,3)+'</th>').join(''):'<th>Matin</th><th>Soir</th>')+'<th>Total</th></tr></thead><tbody>'+
      entries.map(entry=>'<tr><td>'+escapeHtml(entry.name)+'</td>'+
        (day==='all'?entry.days.map(d=>'<td>'+(d.total?format(d.total)+'<br><small>Matin '+format(d.morning)+' · Soir '+format(d.evening)+'</small>':'—')+'</td>').join(''):
          '<td>'+format(entry.days[weekdays.indexOf(day)].morning)+'</td><td>'+format(entry.days[weekdays.indexOf(day)].evening)+'</td>')+
        '<td><strong>'+format(entry.total)+'</strong></td></tr>').join('')+'</tbody></table></div>':
      '<div class="modal-note">Aucun cours avec formateur pour cette période.</div>')+
      '<div class="modal-actions"><button class="button button-light" id="closeTeacherHours">Fermer</button></div>');
    $('#teacherHoursDay').onchange=e=>display(e.target.value);
    $('#closeTeacherHours').onclick=closeModal;
  };
  display();
}
function updateMissingTeacherDashboard(){
  const content=$('.content');
  if(!content)return;
  let notice=$('#missingTeacherDashboard');
  const isManager=currentProfile?.role==='chef_travaux';
  const missing=(Array.isArray(courses)?courses:[]).filter(course=>
    planningIsCurrentOrFutureCourse(course)&&!String(course.formateur||'').trim()
  );
  if(!isManager||!missing.length){
    notice?.remove();
    return;
  }
  if(!notice){
    notice=document.createElement('section');
    notice.id='missingTeacherDashboard';
    notice.className='modal-note';
    notice.style.cssText='margin:0 0 16px;padding:16px 18px;border-left:4px solid #f28c28;border-radius:12px;background:#fff7ed;color:#713f12';
    const stats=content.querySelector('.stats');
    if(stats)stats.insertAdjacentElement('afterend',notice);
    else content.prepend(notice);
  }
  notice.innerHTML='<strong>⚠ Formateurs à affecter · '+missing.length+' cours</strong><p style="margin:6px 0 0">Certains cours du planning actif n’ont pas encore de formateur. Ils restent importés et visibles. Le Chef des travaux doit compléter leur affectation.</p>'+
    '<button type="button" class="button button-light" id="reviewMissingTeachers" style="margin-top:10px">Voir les cours concernés</button>';
  $('#reviewMissingTeachers').onclick=()=>{
    const rows=missing.map(course=>'<tr><td>'+escapeHtml(course.course_date||course.jour)+'</td><td>'+escapeHtml(course.debut)+'–'+escapeHtml(course.fin)+'</td><td>'+escapeHtml(course.cours||'—')+'</td><td>'+escapeHtml(course.filiere||'—')+'</td><td>'+escapeHtml(course.salle||'À préciser')+'</td></tr>').join('');
    openModal('<div class="modal-head"><div><h3>Cours sans formateur</h3><p class="modal-sub">'+missing.length+' cours à compléter</p></div><button class="close-modal" id="closeModal">×</button></div><div class="table-scroll"><table class="preview-table"><thead><tr><th>Date / jour</th><th>Horaire</th><th>Cours</th><th>Classe</th><th>Salle</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="modal-actions"><button class="button button-light" id="closeMissingTeachers">Fermer</button></div>');
    $('#closeMissingTeachers').onclick=closeModal;
  };
}
const scheduleActions=$('.heading-actions');
if(scheduleActions){
  scheduleActions.insertAdjacentHTML('beforeend',
    '<button class="button button-primary" id="manageConflicts" type="button" aria-label="Ouvrir la gestion des conflits">⚑ Gérer les conflits <span id="manageConflictCount" class="conflict-action-count">—</span></button>'+
    '<button class="button button-light" id="teacherHours">Heures par formateur</button>');
  $('#manageConflicts').type='button';
  $('#manageConflicts').onclick=(event)=>{event.preventDefault();try{showConflicts();}catch(error){console.error('Ouverture de la gestion des conflits impossible',error);toast('Impossible d’ouvrir la gestion des conflits · '+(error.message||'Erreur inattendue.'));}};
  $('#teacherHours').onclick=showTeacherHours;
  const updateConflictAction=()=>{
    const count=typeof rawPlanningConflicts==='function'?rawPlanningConflicts().length:null;
    const badge=$('#manageConflictCount');
    if(badge)badge.textContent=count===null?'Voir':String(count);
    updateMissingTeacherDashboard();
  };
  updateConflictAction();
  const previousRenderForConflictButton=window.render;
  if(typeof previousRenderForConflictButton==='function'){
    window.render=function(...args){
      const result=previousRenderForConflictButton.apply(this,args);
      updateConflictAction();
      return result;
    };
  }
}

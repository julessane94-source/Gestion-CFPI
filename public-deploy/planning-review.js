// Afficher et corriger chaque ligne reconnue avant l’enregistrement.
let planningImportSources=[];
let planningImportFailures=new Map();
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
  return {
    formateur:(room?text.slice(0,room.index):text).replace(/[\s/|,;:]+$/g,'').trim(),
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
  return {...course,formateur:subjectLabel?'':split.formateur,salle:missingRoom&&split.salle?split.salle:course.salle};
}
function matchingPlanningTeacher(name,directory){
  const key=planningTeacherKey(name);
  if(!key||key==='a preciser'||isPlanningSubjectLabel(name))return null;
  const matches=directory.filter(teacher=>teacher.active&&planningTeacherKey(teacher.full_name)===key&&compatiblePlanningTeachers(name,teacher.full_name));
  return preferredPlanningTeacher(matches);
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
    const time=String(row[0]||'').match(/(\d{1,2}\s*[h:]\s*\d{0,2})\s*[–—-]\s*(\d{1,2}\s*[h:]\s*\d{0,2})/i);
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
      out.push({jour,debut:normalizeTime(time[1]),fin:normalizeTime(time[2]),cours:cours||raw,
        formateur:teacher?.[0].trim()||'',salle:room?.[0].trim()||'À préciser',
        filiere:'',type:/labo|atelier/i.test(room?.[0]||'')?'Pratique':'Cours'});
    }
  }
  return out;
};
readFile=async files=>{
  const selected=Array.from(files||[]);
  if(!selected.length)return;
  planningImportSources=selected.map(file=>file.name);
  planningImportFailures=new Map();
  pending=[];
  for(const file of selected){
    try{
      const rows=await readFileOne(file);
      pending.push(...rows.map(cleanPlanningCourseFields).map(applyEpsPlanningDetails));
    }catch(error){planningImportFailures.set(file.name,error.message||'Lecture impossible')}
  }
  renderPreview(pending);
};
const renderBasicPreview=renderPreview;
renderPreview=list=>{
  renderBasicPreview(list);
  const result=$('#importResult');
  if(!result)return;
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
  editor.innerHTML='<p class="modal-sub">Les cases vides et les pauses sont ignorées. Vérifiez les cours reconnus avant d’enregistrer.</p>'+
    sources.map((source,sourceIndex)=>{
      const rows=list.map((course,index)=>({course,index})).filter(({course})=>(course.upload_file_name||'')===source);
      if(!rows.length)return '<section style="margin:12px 0"><strong>'+escapeHtml(source||'Planning')+' · Aucun cours reconnu</strong></section>';
      return '<section style="margin:12px 0"><strong>'+escapeHtml(source||'Planning')+' · '+rows.length+' cours</strong>'+
        '<div class="table-scroll"><table class="preview-table"><thead><tr>'+labels.map(label=>'<th>'+label+'</th>').join('')+'<th></th></tr></thead><tbody>'+
        rows.map(({course,index})=>'<tr>'+fields.map(field=>{
          const value=escapeHtml(course[field]||'');
          const control=field==='jour'?'<select data-row="'+index+'" data-field="jour">'+weekdays.map(day=>'<option '+(day===course.jour?'selected':'')+'>'+day+'</option>').join('')+'</select>':
            '<input aria-label="'+field+'" data-row="'+index+'" data-field="'+field+'" type="'+(['debut','fin'].includes(field)?'time':'text')+'" value="'+value+'">';
          const suggestion=field==='formateur'?suggestedPlanningTeacher(course.formateur):null;
          return '<td>'+control+(suggestion?'<button class="button button-light" data-associate="'+index+'">Associer à '+escapeHtml(suggestion.full_name)+'</button>':'')+'</td>';
        }).join('')+'<td><button class="button button-light" data-remove-row="'+index+'">Retirer</button></td></tr>').join('')+
        '</tbody></table></div></section>';
    }).join('');
  result.append(editor);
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
};

// La grille horaire peut contenir plusieurs cours pendant la même heure.
const renderHourlyGrid=gridRender;
gridRender=()=>{
  renderHourlyGrid();
  const grid=$('#scheduleGrid');
  if(!grid||$('#title')?.textContent.trim().startsWith('Salles'))return;
  const day=dayName(selectedDate),chosenClass=$('#classFilter')?.value,query=searchQuery.trim().toLocaleLowerCase('fr');
  if($('#statusFilter')?.value==='free')return;
  const rows=coursesVisibleForCurrentUser().filter(c=>c.jour===day&&(!chosenClass||chosenClass==='all'||c.filiere===chosenClass)&&
    (!query||[c.salle,c.formateur].some(value=>String(value||'').toLocaleLowerCase('fr').includes(query))))
    .sort((a,b)=>a.debut.localeCompare(b.debut)||a.fin.localeCompare(b.fin));
  if(!rows.length)return;
  grid.insertAdjacentHTML('beforeend','<details open style="padding:16px"><summary><strong>Tous les cours du jour · '+rows.length+'</strong></summary>'+
    '<div class="table-scroll"><table class="preview-table"><thead><tr><th>Horaire</th><th>Cours</th><th>Classe</th><th>Formateur</th><th>Salle</th></tr></thead><tbody>'+
    rows.map(c=>'<tr>'+[c.debut+'–'+c.fin,c.cours,c.filiere||'—',c.formateur,c.salle].map(value=>'<td>'+escapeHtml(value)+'</td>').join('')+'</tr>').join('')+
    '</tbody></table></div></details>');
};

async function refreshConflictState(showDetails=false){
  const buttons=[...document.querySelectorAll('[data-refresh-conflicts]')];
  buttons.forEach(button=>{button.disabled=true;button.textContent='Actualisation…'});
  try{
    if(window.refreshPlanningForConflicts)await window.refreshPlanningForConflicts();
    render();
    if(showDetails)showConflicts();
    toast('État des chevauchements actualisé');
  }catch(error){
    toast('Actualisation impossible · '+(error.message||'Réessayez.'));
  }finally{
    buttons.forEach(button=>{button.disabled=false;button.textContent='↻ Actualiser'});
  }
}
const showConflictDetails=showConflicts;
showConflicts=()=>{
  showConflictDetails();
  const close=$('#closeConflicts');
  if(!close)return;
  close.insertAdjacentHTML('beforebegin','<button class="button button-light" data-refresh-conflicts>↻ Actualiser</button>');
  close.previousElementSibling.onclick=()=>refreshConflictState(true);
};
const conflictDetailsButton=$('#seeConflicts');
if(conflictDetailsButton){
  conflictDetailsButton.onclick=showConflicts;
  conflictDetailsButton.insertAdjacentHTML('afterend','<button class="text-link" data-refresh-conflicts>↻ Actualiser</button>');
  conflictDetailsButton.nextElementSibling.onclick=()=>refreshConflictState();
}

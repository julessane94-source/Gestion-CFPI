const DAY_MIN=480,DAY_MAX=1080,STORAGE_KEY='cfpi-planning-v1';
let coursePresenceStatuses=new Map();
function coursePresenceKey(id,date){return String(id)+'|'+String(date||'')}
function courseRoomReleased(course){
  return course.id!=null&&!!course.course_date&&coursePresenceStatuses.get(coursePresenceKey(course.id,course.course_date))==='absent';
}
function coursesOnPlanningDate(list,date){
  return list.filter(course=>course.active!==false&&(course.course_date?course.course_date===key(date):!remoteMode&&course.jour===dayName(date)));
}
function canonicalPlanningClassName(value){
  let name=String(value||'').replace(/\s+/g,' ').trim().replace(/\b(BEP|BT|CAP|BTS)\s+([1-9])\b/gi,'$1$2');
  const level=name.match(/\s*(?:[|,;–—-]\s*)?\bNIVEAU\s*[:–—-]?\s*(\d+)\s*(?:ième|ieme|ème|eme|er|re|é|e)?\s*(?:ANN[ÉE]ES?)?\s*$/iu);
  const code=name.match(/^(?:BEP|BT|CAP|BTS)([1-9])\b/i);
  if(level&&code&&Number(level[1])===Number(code[1]))name=name.slice(0,level.index).trim();
  return name;
}
function planningClassKey(value){
  return canonicalPlanningClassName(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLocaleUpperCase('fr').replace(/\s+/g,' ').trim();
}
function uniquePlanningClasses(list){
  const found=new Map();
  for(const item of list){
    const name=canonicalPlanningClassName(item.name),key=planningClassKey(name);
    if(!key)continue;
    const previous=found.get(key);
    if(!previous||item.active&&!previous.active)found.set(key,{...item,name});
  }
  return [...found.values()];
}
function planningMonday(date){
  const d=new Date(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)?date+'T12:00:00':date);d.setDate(d.getDate()-((d.getDay()+6)%7));return key(d);
}
function planningDateForDay(week,day){
  const index=weekdays.indexOf(day);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(week||'')||index<0)return null;
  const d=new Date(week+'T12:00:00');d.setDate(d.getDate()+index);return key(d);
}
function planningCoursesForWeek(list,date=selectedDate){
  const monday=planningMonday(date),end=planningDateForDay(monday,'Dimanche');
  return list.filter(c=>c.active!==false&&(c.course_date?c.course_date>=monday&&c.course_date<=end:!remoteMode));
}
function keepFirstPlanningTeacher(value){
  let text=String(value||'');
  const title=/\b(?:MADAME|MONSIEUR|MME|MELLE|MLLE|MR|M)\.?\s+(?=\p{L})/giu;
  const matches=[...text.matchAll(title)];
  for(let i=matches.length-1;i>=1;i--){
    const match=matches[i],before=text.slice(0,match.index),after=text.slice(match.index+match[0].length);
    const name=after.match(/^[\p{L}][\p{L}'’.-]*(?:[ \t]+(?!(?:SALLE|ATELIER|LABORATOIRE|LABO|CENTRE|CENTRES|TP|TD|CM|EPS)\b)[\p{L}][\p{L}'’.-]*)?/iu);
    if(!name)continue;
    text=before.replace(/(?:\s*[/,;|&+–—-]\s*|\s+\b(?:et|ou)\b\s*)$/iu,' ')+' '+after.slice(name[0].length);
  }
  return text.replace(/\s+/g,' ').trim();
}
function normalizePlanningCellText(value){
  let text=String(value||'')
    .replace(/\b(MADAME|MONSIEUR|MME|MLLE|MELLE|MR|M)\.(?=\p{L})/giu,'$1. ')
    .replace(/([\p{L}])(SALLE|SALE)(?=\s*(?:\d{1,3}\b|MI\b))/giu,'$1 $2')
    .replace(/\bSALE(?=\s*(?:\d{1,3}\b|MI\b))/giu,'SALLE ')
    .replace(/([\p{L}])(SALLE)(?=\s|$|MI\b|\d)/giu,'$1 $2')
    .replace(/\bSALLE(?=MI\b|\d)/giu,'SALLE ');
  const hasRoom=/\b(?:SALLE|ATELIER|LABORATOIRE|LABO|CENTRES?)\b/iu.test(text);
  const hasTeacher=/\b(?:MADAME|MONSIEUR|MME|MELLE|MLLE|MR|M)\.?\s+\p{L}/iu.test(text);
  if(!hasRoom&&hasTeacher)text=text.replace(/\b(?:MI|M1)\s*$/iu,'SALLE MI');
  text=text.replace(/\b(?:KAMA|NDIAYE)\b/giu,(match,offset,source)=>
    /\b(?:M|MR|MME|MADAME|MONSIEUR|MLLE|MELLE)\.?\s*$/iu.test(source.slice(0,offset))?match:'M '+match);
  return keepFirstPlanningTeacher(text);
}
function roomKey(value){return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/œ/g,'o').trim().replace(/\bress?ources?\b/g,'ressource').replace(/\bcent(?:re|res)\b/g,'centre').replace(/\bsalles\b/g,'salle').replace(/\bateliers\b/g,'atelier').replace(/\b(labos|laboratoires)\b/g,m=>m==='labos'?'labo':'laboratoire').replace(/[\s._-]+/g,' ').replace(/\b0+(\d+)\b/g,'$1').trim()}
function roomName(value, directory=rooms){const key=roomKey(value);if(!key)return String(value??'').trim()||'À préciser';const existing=directory.find(room=>roomKey(room.name)===key);if(existing)return existing.name;const cleaned=String(value).trim().replace(/[\s._-]+/g,' ').replace(/\bcentres\b/gi,'centre').replace(/\bress?ources?\b/gi,'ressource').replace(/\bsalles\b/gi,'salle').replace(/\bateliers\b/gi,'atelier').replace(/\b0+(\d+)\b/g,'$1');return cleaned.split(' ').map((word,i)=>i===0?word.charAt(0).toLocaleUpperCase('fr')+word.slice(1).toLocaleLowerCase('fr'):/^[A-Z\d]{1,3}$/.test(word)?word:word.toLocaleLowerCase('fr')).join(' ')}
function uniqueRooms(list){const seen=new Set();return list.filter(room=>{const key=roomKey(room.name);if(!key||seen.has(key))return false;seen.add(key);return true})}
const demo=[['Lundi','08:00','10:00','Salle 01','Introduction à la maintenance','Moussa Diop','Informatique','Cours'],['Lundi','10:00','12:00','Atelier pratique A','Électricité bâtiment','Fatou Ndiaye','Électricité','Pratique'],['Lundi','13:00','15:00','Salle 02','Gestion de projet','Ibrahima Fall','Management','Cours'],['Lundi','15:00','17:00','Atelier pratique B','Diagnostic moteur','Cheikh Ba','Mécanique','Pratique'],['Mardi','08:00','11:00','Atelier pratique A','Installation électrique','Fatou Ndiaye','Électricité','Pratique'],['Mardi','09:00','11:00','Salle 01','Réseaux informatiques','Moussa Diop','Informatique','Cours'],['Mardi','11:00','13:00','Salle 02','Comptabilité de base','Aminata Sy','Gestion','Cours'],['Mardi','14:00','16:00','Atelier pratique B','Mécanique générale','Cheikh Ba','Mécanique','Pratique'],['Mercredi','08:00','10:00','Salle 02','Gestion de projet','Ibrahima Fall','Management','Cours'],['Mercredi','10:00','12:00','Salle 01','Programmation web','Moussa Diop','Informatique','Cours'],['Mercredi','13:00','16:00','Atelier pratique A','Installation électrique','Fatou Ndiaye','Électricité','Pratique'],['Mercredi','14:00','16:00','Atelier pratique B','Diagnostic moteur','Cheikh Ba','Mécanique','Pratique'],['Jeudi','08:00','10:00','Salle 01','Réseaux informatiques','Moussa Diop','Informatique','Cours'],['Jeudi','10:00','12:00','Salle 02','Comptabilité de base','Aminata Sy','Gestion','Cours'],['Jeudi','13:00','16:00','Atelier pratique A','Tableaux électriques','Fatou Ndiaye','Électricité','Pratique'],['Vendredi','08:00','10:00','Salle 02','Gestion de projet','Ibrahima Fall','Management','Cours'],['Vendredi','10:00','12:00','Salle 01','Programmation web','Moussa Diop','Informatique','Cours'],['Vendredi','13:00','16:00','Atelier pratique B','Mécanique générale','Cheikh Ba','Mécanique','Pratique'],['Samedi','08:00','11:00','Atelier pratique A','Atelier de câblage','Fatou Ndiaye','Électricité','Pratique']].map(([jour,debut,fin,salle,cours,formateur,filiere,type])=>({jour,debut,fin,salle,cours,formateur,filiere,type}));
let rooms=[['Salle 01','Salle de cours','28 places'],['Salle 02','Salle de cours','24 places'],['Atelier pratique A','Atelier · Électricité','16 postes'],['Atelier pratique B','Atelier · Mécanique','14 postes']].map(([name,type,capacity])=>({name,type,capacity}));let teachers=[...new Set(demo.map(c=>c.formateur))].sort().map(name=>({id:null,full_name:name,active:true})),classes=[...new Set(demo.map(c=>c.filiere))].sort().map(name=>({name,active:true}));
const weekdays=['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'];const hours=['08:00','09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00'];const shortDays=['lun.','mar.','mer.','jeu.','ven.','sam.','dim.'];let courses,activeDate=new Date(),selectedDate=new Date(),searchQuery='',toastTimer;
try{courses=JSON.parse(localStorage.getItem(STORAGE_KEY))||demo}catch{courses=demo}
const $=s=>document.querySelector(s), $$=s=>document.querySelectorAll(s);const key=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;const eq=(a,b)=>key(a)===key(b);const fmtDate=d=>new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long'}).format(d);const fmtMonth=d=>new Intl.DateTimeFormat('fr-FR',{month:'long'}).format(d);const dayName=d=>weekdays[(d.getDay()+6)%7];const toMin=s=>{const [h,m]=s.split(':').map(Number);return h*60+m};const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const cloudConfig=window.CFPI_CONFIG||{},hasCloudConfig=Boolean(cloudConfig.supabaseUrl&&cloudConfig.supabasePublishableKey),remoteMode=hasCloudConfig||location.hostname==='admin.cfpisedhiou.sn',supabaseClient=hasCloudConfig&&window.supabase?window.supabase.createClient(cloudConfig.supabaseUrl,cloudConfig.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;let currentProfile=null,cloudLoading=false;const save=()=>{if(!remoteMode)localStorage.setItem(STORAGE_KEY,JSON.stringify(courses))};
function conflicts(list=courses){const found=new Set;for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const a=list[i],b=list[j];if(a===b||a.active===false||b.active===false||a.jour!==b.jour||toMin(a.debut)>=toMin(b.fin)||toMin(b.debut)>=toMin(a.fin))continue;const unknown=value=>!value||String(value).trim().toLocaleLowerCase('fr')==='à préciser',sameRoom=roomKey(a.salle)===roomKey(b.salle)&&!unknown(a.salle),sameTeacher=a.formateur===b.formateur&&!unknown(a.formateur);if(sameRoom||sameTeacher){const left=list.indexOf(a),right=list.indexOf(b),signature=`${Math.min(left,right)}|${Math.max(left,right)}`;if(!found.has(signature)){found.add(signature);found.add(JSON.stringify({a,b,sameRoom,sameTeacher}))}}}return [...found].filter(x=>x.startsWith('{')).map(x=>JSON.parse(x))}
function statRefresh(){const todays=planningCoursesForWeek(courses,activeDate).filter(c=>c.jour===dayName(activeDate));const clock=new Date(),now=clock.getHours()*60+clock.getMinutes();const current=coursesOnPlanningDate(courses,clock).filter(c=>!courseRoomReleased(c)&&toMin(c.debut)<=now&&toMin(c.fin)>now);const free=new Set(rooms.map(r=>r.name)).size-new Set(current.map(c=>roomKey(c.salle)).filter(Boolean)).size;$('#freeRooms').textContent=Math.max(0,free);$('#roomTotal').textContent=`${rooms.length} salles suivies`;
$('#courseCount').textContent=todays.length;$('#courseHours').textContent=todays.length?`· ${todays.reduce((s,c)=>s+planningTeachingMinutes(c.debut,c.fin),0)/60} h ${currentProfile?.role==='formateur'?'à votre planning':'de formation'}`:'';const teachers=[...new Set(todays.map(c=>c.formateur).filter(Boolean))];$('#teacherCount').textContent=teachers.length;$('#avatarStack').innerHTML=teachers.slice(0,4).map(n=>`<i title="${escapeHtml(n)}">${escapeHtml(n.split(' ').map(x=>x[0]).join('').slice(0,2))}</i>`).join('');const cc=conflicts(todays);$('#conflictCount').textContent=cc.length;$('#conflictCount').style.color=cc.length?'#c87860':'';$('#todayText').textContent=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short',year:'numeric'}).format(new Date())}
function weekRender(){const monday=new Date(activeDate);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));$('#dateLabel').textContent=`${fmtMonth(activeDate).slice(0,3)} ${activeDate.getFullYear()}`;$('#weekStrip').innerHTML=shortDays.map((s,i)=>{const d=new Date(monday);d.setDate(monday.getDate()+i);return`<button class="day-button ${eq(d,selectedDate)?'selected':''} ${eq(d,new Date())?'today':''}" data-date="${key(d)}"><span>${s}</span><strong>${d.getDate()}</strong></button>`}).join('');$$('.day-button').forEach(b=>b.onclick=()=>{const[y,m,d]=b.dataset.date.split('-').map(Number);selectedDate=new Date(y,m-1,d);activeDate=selectedDate;render()})}
function coursesVisibleForCurrentUser(){if(currentProfile?.role!=='formateur')return courses;const teacherName=String(currentProfile.full_name||'').trim().toLocaleLowerCase('fr');return courses.filter(course=>currentProfile.teacher_id?course.teacher_id===currentProfile.teacher_id||(!course.teacher_id&&String(course.formateur||'').trim().toLocaleLowerCase('fr')===teacherName):String(course.formateur||'').trim().toLocaleLowerCase('fr')===teacherName)}
// Repli autonome : app.js doit rester fonctionnel même si planning-review.js
// est absent, ancien ou servi depuis un cache différent.
function planningVisibleUniqueCourses(list){
  const seen=new Set(), result=[];
  for(const course of (Array.isArray(list)?list:[])){
    if(course?.active===false) continue;
    const norm=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
    const time=value=>String(value??'').trim().replace('.',':');
    const date=course.course_date||('local:'+norm(course.jour));
    const teacher=norm(course.formateur);
    const module=norm(course.cours);
    const start=time(course.debut), end=time(course.fin);
    const key=date&&teacher&&module&&start&&end
      ? JSON.stringify([date,start,end,teacher,module,norm(course.type||'Cours')])
      : null;
    if(key&&seen.has(key)) continue;
    if(key) seen.add(key);
    result.push(course);
  }
  return result;
}
function gridRender(){const visibleCourses=coursesVisibleForCurrentUser();if($('#classFilter')){const chosen=$('#classFilter').value;const names=[...new Set(currentProfile?.role==='formateur'?visibleCourses.map(c=>c.filiere):[...classes.map(x=>x.name),...visibleCourses.map(c=>c.filiere)])].filter(Boolean).sort((a,b)=>a.localeCompare(b,'fr'));$('#classFilter').innerHTML='<option value="all">Toutes mes classes</option>'+names.map(name=>`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');$('#classFilter').value=names.includes(chosen)?chosen:'all'}const mode=$('#viewMode').value,query=searchQuery.toLowerCase(),day=dayName(selectedDate),dayCourses=planningVisibleUniqueCourses(coursesOnPlanningDate(visibleCourses,selectedDate).filter(c=>($('#classFilter')?.value==='all'||!$('#classFilter')||c.filiere===$('#classFilter').value))),hourFilter=$('#hourFilter').value,status=$('#statusFilter').value,visibleHours=hourFilter==='all'?hours:[hourFilter];let entities;if(mode==='rooms'){entities=rooms.filter(r=>r.name.toLowerCase().includes(query)).map(r=>({name:r.name,sub:r.type,courses:dayCourses.filter(c=>roomKey(c.salle)===roomKey(r.name)&&!courseRoomReleased(c))}));if(['chef_travaux','direction'].includes(currentProfile?.role)&&'à préciser'.includes(query)&&dayCourses.some(c=>c.salle==='À préciser'))entities.push({name:'Salle à préciser',sub:'Affectation à compléter',courses:dayCourses.filter(c=>c.salle==='À préciser')})}else{const visibleTeachers=teachers.filter(t=>t.active&&(currentProfile?.role!=='formateur'||t.id===currentProfile.teacher_id||(!currentProfile.teacher_id&&t.full_name.trim().toLocaleLowerCase('fr')===currentProfile.full_name.trim().toLocaleLowerCase('fr'))));if(['chef_travaux','direction'].includes(currentProfile?.role)&&dayCourses.some(c=>c.formateur==='À préciser'))visibleTeachers.push({full_name:'À préciser',active:true,id:null});entities=visibleTeachers.map(t=>t.full_name).filter(n=>currentProfile?.role==='formateur'||n.toLowerCase().includes(query)).sort().map(n=>({name:n,sub:`${visibleCourses.filter(c=>c.formateur===n).length} cours au planning`,courses:dayCourses.filter(c=>c.formateur===n)}))}const matches=(entity,h)=>{const occupied=entity.courses.some(c=>toMin(c.debut)<=toMin(h)&&toMin(c.fin)>toMin(h));return status==='all'||(status==='occupied'?occupied:!occupied)};entities=entities.filter(e=>visibleHours.some(h=>matches(e,h)));const head=`<thead><tr><th>${mode==='rooms'?'SALLE':'FORMATEUR'}</th>${visibleHours.map(h=>`<th>${h}</th>`).join('')}</tr></thead>`;let rows=entities.map(e=>`<tr><td><span class="room-name">${escapeHtml(e.name)}</span><span class="room-type">${escapeHtml(e.sub)}</span></td>${visibleHours.map(h=>{const t=e.courses.find(c=>toMin(c.debut)<=toMin(h)&&toMin(c.fin)>toMin(h));const shown=status==='all'||(status==='occupied'?!!t:!t);return`<td>${!shown?'<div class="slot filtered-out">—</div>':t?`<div class="slot occupied"><div class="slot-name">${escapeHtml(t.cours)}</div><div class="slot-meta">${escapeHtml(t.filiere||'Classe à préciser')} · ${(t.formateur?'Formateur : '+escapeHtml(t.formateur)+' · ':'')+'Salle : '+escapeHtml(t.salle||'À préciser')} · ${t.debut}–${t.fin}${mode==='teachers'&&courseRoomReleased(t)?' · Absence signalée':''}</div></div>`:`<div class="slot free"><div class="slot-name">Libre</div><div class="slot-meta">${mode==='rooms'&&dayCourses.some(c=>roomKey(c.salle)===roomKey(e.name)&&courseRoomReleased(c)&&toMin(c.debut)<=toMin(h)&&toMin(c.fin)>toMin(h))?'Absence signalée':'Disponible'}</div></div>`}</td>`}).join('')}</tr>`).join('');if(!entities.length)rows=`<tr><td colspan="${visibleHours.length+1}" class="empty-state">Aucune salle ni aucun formateur ne correspond à ces filtres.</td></tr>`;$('#scheduleGrid').innerHTML=`<table class="schedule-grid">${head}<tbody>${rows}</tbody></table>`;$('#resultCount').textContent=`${entities.length} ${mode==='rooms'?'salle(s)':'formateur(s)'} affichée(s) · ${dayCourses.length} cours ce jour · ${visibleHours.length} heure(s)`}
function render(){activeDate=selectedDate;weekRender();if($('#dayFilter'))$('#dayFilter').value=dayName(selectedDate);gridRender();statRefresh();const dateLabel=$('#dateLabel'),headingToday=$('#headingToday');if(dateLabel)dateLabel.setAttribute('aria-label',fmtDate(selectedDate));if(headingToday)headingToday.textContent=`· ${fmtDate(selectedDate)}`}
function toast(s){const t=$('#toast');t.textContent=s;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),3000)}
function openModal(html){$('#modal').innerHTML=html;$('#modalBackdrop').classList.add('open');document.body.style.overflow='hidden';$('#modalBackdrop').onclick=e=>{if(e.target.id==='modalBackdrop')closeModal()};$('#closeModal')?.addEventListener('click',closeModal)}function closeModal(){$('#modalBackdrop').classList.remove('open');document.body.style.overflow=''}
function uploadModal(){openModal(`<div class="modal-head"><div><h3>Importer un planning</h3><p class="modal-sub">Ajoutez un planning PDF, Word, Excel, ODS, CSV, texte ou image. Nous analysons les salles, les formateurs et les conflits avant l’enregistrement.</p></div><button class="close-modal" id="closeModal">×</button></div><div class="dropzone" id="dropzone"><span>↥</span><strong>Déposez un ou plusieurs fichiers ici</strong><small>ou cliquez pour parcourir · Images (OCR), PDF, Word, Excel, ODS, CSV, TSV, HTML ou TXT</small></div><label class="import-mode"><span>Mettre à jour le planning</span><select id="importMode"><option value="replace">Nouveau planning : archiver les anciens cours</option><option value="append">Ajouter des cours au planning actif</option></select></label><div id="importResult"></div><div class="modal-note"><strong>Images de planning :</strong> les grilles hebdomadaires sont lues par jour et par créneau. La classe est reprise du champ Métier, Classe ou Filière. Vérifiez les cours reconnus dans l’aperçu avant l’enregistrement. Les lignes strictement identiques déjà présentes sont ignorées automatiquement. Formats reconnus : images JPG, PNG, WEBP ou BMP (reconnaissance OCR), PDF, DOCX, XLSX, XLS, ODS, CSV, TSV, TXT et HTML. Un fichier DOC ancien doit être converti en DOCX.<br><a href="modele-planning.csv" download style="color:#267c5b;font-weight:600">Télécharger le modèle de planning CSV →</a></div><div class="modal-actions"><button class="button button-light" id="cancelImport">Annuler</button><button class="button button-primary" id="confirmImport" disabled>Enregistrer le planning</button></div>`);$('#cancelImport').onclick=closeModal;$('#importMode').onchange=()=>{if(pending.length)renderPreview(pending)};$('#dropzone').onclick=()=>$('#fileInput').click();$('#dropzone').ondragover=e=>{e.preventDefault();e.currentTarget.style.borderColor='#26845f'};$('#dropzone').ondrop=e=>{e.preventDefault();readFile(e.dataTransfer.files)};$('#fileInput').onchange=e=>readFile(e.target.files)}
let pending=[];async function readFile(file){if(!file)return;$('#importResult').innerHTML=`<p class="modal-sub">Lecture de <strong>${escapeHtml(file.name)}</strong>…</p>`;try{const ext=file.name.split('.').pop().toLowerCase();let rows;if(ext==='csv')rows=parseCSV(await file.text());else if(ext==='xlsx'||ext==='xls'){if(!window.XLSX)throw Error('La bibliothèque Excel est indisponible. Vérifiez votre connexion.');const book=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:''}).filter(r=>r.some(x=>String(x).trim()))}else if(ext==='docx'){if(!window.mammoth)throw Error('La bibliothèque Word est indisponible. Vérifiez votre connexion.');const result=await mammoth.convertToHtml({arrayBuffer:await file.arrayBuffer()});const doc=new DOMParser().parseFromString(result.value,'text/html'),table=doc.querySelector('table');if(table)rows=[...table.rows].map(tr=>[...tr.cells].map(td=>planningCellText(td).trim()));else rows=result.value.replace(/<\/(p|div)>/gi,'\n').replace(/<[^>]+>/g,' ').split(/\n/).map(s=>s.split(/\s*[;|,\t]\s*/)).filter(r=>r.some(x=>x.trim()))}else throw Error('Format non pris en charge. Utilisez .xlsx, .docx ou .csv.');pending=normalizeRows(rows);renderPreview(pending)}catch(e){$('#importResult').innerHTML=`<div class="error-list">${escapeHtml(e.message||'Impossible de lire ce fichier.')}</div>`;$('#confirmImport').disabled=true}}
// Lire aussi les horaires écrits sans tiret, par exemple « 12H 14H ».
function planningTimeRanges(value){
  const text=String(value||'')
    .replace(/(\d{1,2}\s*h)(?=\d{1,2}\s*h)/gi,'$1 ')
    .replace(/(\d{1,2}\s*h\s*[0-5])[oO]\b/gi,(_,prefix)=>prefix+'0')
    .replace(/(\d{1,2}\s*h\s*[0-5])[oO](?=\s*(?:mn|min|[-–—à]|$))/gi,(_,prefix)=>prefix+'0');
  const tokens=[...text.matchAll(/\b(\d{1,2})\s*(?:h(?:\s*([0-5]\d)(?!\s*h))?|:\s*([0-5]\d))(?:\s*(?:mn|min))?/gi)];
  const ranges=[];
  for(let i=0;i+1<tokens.length;i++){
    const a=tokens[i],b=tokens[i+1],between=text.slice(a.index+a[0].length,b.index);
    if(!/^\s*(?:[-–—à/]|au|a|to)?\s*$/i.test(between))continue;
    const time=t=>{const h=Number(t[1]),m=Number(t[2]||t[3]||0);return h<24&&m<60?String(h).padStart(2,'0')+':'+String(m).padStart(2,'0'):null};
    const start=time(a),end=time(b);
    if(start&&end&&toMin(end)>toMin(start)){ranges.push({start,end,index:a.index,length:b.index+b[0].length-a.index});i++}
  }
  return ranges;
}
function planningCoveredSlots(times,from,to){
  const overlap=times.map(slot=>({slot,amount:Math.max(0,Math.min(to,slot.to)-Math.max(from,slot.from))}))
    .filter(item=>item.amount>0);
  const complete=overlap.filter(({slot,amount})=>amount/(slot.to-slot.from)>=.75);
  if(complete.length)return complete.map(item=>item.slot);
  if(!overlap.length)return [];
  const best=overlap.sort((a,b)=>b.amount-a.amount||a.slot.from-b.slot.from)[0];
  return [best.slot];
}
// Sous-créneaux des grilles CFPI et plages horaires de restitution.
function planningCanonicalSlot(start,end){
  const aliases={
    '10:00/12:00':['10:30','12:30'],
    '08:00/09:00':['08:00','10:00'],'09:00/10:00':['08:00','10:00'],
    '10:30/11:00':['10:30','12:30'],'11:00/12:00':['10:30','12:30'],
    '12:00/13:00':['12:30','14:30'],'13:00/14:00':['12:30','14:30'],'13:00/14:30':['12:30','14:30'],
    '14:15/15:00':['14:30','16:30'],'15:00/16:00':['14:30','16:30'],
    '14:30/15:30':['14:30','16:30'],'15:30/16:30':['14:30','16:30'],
    '10:30/12:00':['10:30','12:30'],'12:00/14:00':['12:30','14:30'],
    '12:00/14:30':['12:30','14:30'],'14:15/16:00':['14:30','16:30']
  };
  return aliases[start+'/'+end]||null;
}
function planningNormalizeHeaderSlots(slots){
  const fragments=new Set(slots.filter(s=>planningCanonicalSlot(s.start,s.end)).map(s=>s.start+'/'+s.end));
  return slots.map(slot=>{
    const canonical=fragments.size>=2||slot.start==='10:00'&&slot.end==='12:00'
      ?planningCanonicalSlot(slot.start,slot.end):null;
    return canonical?{...slot,start:canonical[0],end:canonical[1]}:slot;
  });
}
function planningNormalizeImportedSlots(rows){
  const fragments=new Set(rows.filter(c=>planningCanonicalSlot(c.debut,c.fin)).map(c=>c.debut+'/'+c.fin));
  const seen=new Map(),out=[];
  const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  for(const row of rows){
    const slot=fragments.size>=2||row.debut==='10:00'&&row.fin==='12:00'
      ?planningCanonicalSlot(row.debut,row.fin):null;
    const course=slot?{...row,debut:slot[0],fin:slot[1]}:row;
    const signature=JSON.stringify([course.upload_file_name,course._sourceCourseDate,course.course_date,course.jour,course.debut,course.fin,
      norm(course.filiere),norm(course.cours),norm(course.formateur),norm(course.salle),norm(course.type||'Cours')]);
    if(!seen.has(signature)){seen.set(signature,course);out.push(course)}else planningImportDuplicateCount++;
  }
  return out;
}
function planningCourseSlotGroups(slots){
  const groups=[];
  for(const slot of slots){
    const previous=groups.at(-1);
    if(previous&&previous.start===slot.start&&previous.end===slot.end)continue;
    const gap=previous?toMin(slot.start)-toMin(previous.end):Infinity;
    if(previous&&gap>=0&&gap<=30)previous.end=slot.end;
    else groups.push({start:slot.start,end:slot.end});
  }
  return groups;
}
function planningHtmlTableGrid(rows){
  const grid=Array.from({length:rows.length},()=>[]);
  rows.forEach((row,r)=>{
    let col=0;
    for(const cell of [...row.cells]){
      const width=Math.max(1,Math.min(100,Number(cell.colSpan)||1));
      const height=Number(cell.rowSpan)===0?rows.length-r:Math.max(1,Math.min(rows.length-r,Number(cell.rowSpan)||1));
      while(Array.from({length:width},(_,i)=>grid[r][col+i]).some(Boolean))col++;
      const entry={cell,from:col,to:col+width,origin:r};
      for(let y=r;y<r+height;y++)for(let x=col;x<col+width;x++)grid[y][x]=entry;
      col+=width;
    }
  });
  return grid.map(row=>[...new Set(row.filter(Boolean))]);
}
function planningImageColumns(periods,bounds,words,firstDayY,lastDayY,dayGap,width){
  if(bounds.length<3||!Number.isFinite(firstDayY))return periods;
  const cells=bounds.slice(0,-1).map((left,i)=>({left,right:bounds[i+1],width:bounds[i+1]-left}));
  const center=cell=>(cell.left+cell.right)/2;
  const headerWords=cell=>words.filter(w=>w.x+w.w/2>cell.left&&w.x+w.w/2<cell.right&&
    w.y+w.h/2>=firstDayY-dayGap*1.5&&w.y+w.h/2<firstDayY-dayGap*.28);
  const bodyWords=cell=>words.some(w=>w.x+w.w/2>cell.left&&w.x+w.w/2<cell.right&&
    w.y+w.h/2>=firstDayY-dayGap*.4&&w.y+w.h/2<=lastDayY+dayGap*.5);
  const readHeader=cell=>{
    const lines=[];
    for(const word of headerWords(cell).sort((a,b)=>a.y-b.y||a.x-b.x)){
      const line=lines.at(-1),tolerance=Math.max(3,word.h*.5);
      if(line&&Math.abs(line.y-word.y)<=tolerance)line.words.push(word);
      else lines.push({y:word.y,words:[word]});
    }
    return planningTimeRanges(lines.map(line=>line.words.sort((a,b)=>a.x-b.x).map(w=>w.text).join(' ')).join(' '))[0];
  };
  const known=periods.map(period=>({...period,cell:cells.find(cell=>period.x>cell.left&&period.x<cell.right)}));
  for(const cell of cells){
    if(known.some(p=>p.cell===cell))continue;
    const range=readHeader(cell);
    if(range)known.push({x:center(cell),start:range.start,end:range.end,cell});
  }
  const widths=known.filter(p=>p.cell).map(p=>p.cell.width).sort((a,b)=>a-b);
  if(!widths.length)return periods;
  const typical=widths[Math.floor(widths.length/2)],firstLeft=Math.min(...known.filter(p=>p.cell).map(p=>p.cell.left));
  const out=[];
  for(const cell of cells){
    const existing=known.find(p=>p.cell===cell);
    if(existing){out.push({...existing,x:center(cell),left:cell.left,right:cell.right});continue}
    if(cell.left<firstLeft||cell.width<Math.max(width*.045,typical*.55)||cell.width>typical*1.8)continue;
    const range=readHeader(cell);
    if(range)out.push({x:center(cell),start:range.start,end:range.end,left:cell.left,right:cell.right});
    else if(bodyWords(cell))out.push({x:center(cell),start:'',end:'',left:cell.left,right:cell.right,unresolved:true});
  }
  // Une colonne étroite de séparation ne termine jamais la lecture du tableau.
  return out.length?out:periods;
}
function planningTeachingIntervals(start,end){
  const a=toMin(start),b=toMin(end);
  // La pause de 10h à 10h30 est exclue des longues plages du matin.
  if(a===480&&[750,870,990].includes(b))return [[a,600],[630,b]];
  return [[a,b]];
}
function planningTeachingMinutes(start,end){
  return planningTeachingIntervals(start,end).reduce((total,[a,b])=>total+b-a,0);
}
async function ocrImageRows(file){
  if(!window.Tesseract?.createWorker)throw Error('Le module de reconnaissance d’image est indisponible. Vérifiez la connexion, rechargez la page puis réessayez.');
  const worker=await Tesseract.createWorker('fra+eng',1,{logger:message=>{if(message.status==='recognizing text')$('#importResult').innerHTML=`<p class="modal-sub">Lecture de l’image : ${Math.round((message.progress||0)*100)} %…</p>`}});
  try{
    const image=await createImageBitmap(file),scale=Math.min(2.5,Math.max(1,2000/image.width)),canvas=document.createElement('canvas');
    canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
    canvas.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0,canvas.width,canvas.height);
    const {data}=await worker.recognize(canvas,{}, {text:true,tsv:true}),groups=new Map,allWords=[];
    for(const line of (data.tsv||'').split(/\r?\n/).slice(1)){
      const p=line.split('\t');if(p.length<12||p[0]!=='5'||!p[11].trim()||Number(p[10])<0)continue;
      const word={x:Number(p[6]),y:Number(p[7]),w:Number(p[8]),h:Number(p[9]),text:p.slice(11).join('\t').trim()},id=p.slice(1,6).join(':');
      if(!groups.has(id))groups.set(id,[]);groups.get(id).push(word);allWords.push(word);
    }
    const lines=[...groups.values()].map(words=>{words.sort((a,b)=>a.x-b.x);return{words,text:words.map(word=>word.text).join(' '),x1:Math.min(...words.map(word=>word.x)),x2:Math.max(...words.map(word=>word.x+word.w)),y:words.reduce((sum,word)=>sum+word.y+word.h/2,0)/words.length}}).sort((a,b)=>a.y-b.y);
    const ranges=[];
    for(const line of lines){
      let cursor=0;const spans=line.words.map(word=>{const span={word,start:cursor,end:cursor+word.text.length};cursor=span.end+1;return span});
      for(const match of planningTimeRanges(line.text)){
        const involved=spans.filter(span=>span.start<match.index+match.length&&span.end>match.index);
        const x=involved.length?involved.reduce((sum,span)=>sum+span.word.x+span.word.w/2,0)/involved.length:line.x1+(line.x2-line.x1)*(match.index+match.length/2)/Math.max(1,line.text.length);
        ranges.push({x,start:match.start,end:match.end,y:line.y});
      }
    }
    const dayNames=['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'],norm=value=>String(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z]/g,'');
    const dayAnchors=[];for(const word of allWords){const day=dayNames.find(name=>norm(word.text)===norm(name));if(day&&word.x<canvas.width*.2&&!dayAnchors.some(anchor=>anchor.day===day))dayAnchors.push({day,y:word.y+word.h/2})}dayAnchors.sort((a,b)=>a.y-b.y);
    const dayGap=dayAnchors.length>1?(dayAnchors.at(-1).y-dayAnchors[0].y)/(dayAnchors.length-1):90;
    // Les heures écrites dans les cours ne sont pas des en-têtes de colonnes.
    const headerRanges=ranges.filter(range=>dayAnchors.length&&range.y<dayAnchors[0].y-dayGap*.28);
    const periods=headerRanges.sort((a,b)=>a.x-b.x).filter((range,index,array)=>!index||Math.abs(range.x-array[index-1].x)>canvas.width*.035);
    const classMatch=(data.text||'').match(/(?:m[eé]tier|classe|fili[eè]re|groupe)\s*[:\-]\s*([^\r\n]+)/i),className=classMatch?.[1]?.trim()||'';
    const parseCell=words=>{const text=normalizePlanningCellText(words.sort((a,b)=>a.y-b.y||a.x-b.x).map(word=>word.text).join(' ').replace(/\s+/g,' ').trim());if(!planningHasContent(text))return null;const room=text.match(/\b(?:SALLE\s*(?:MI|\d+|[A-Z](?![\p{L}\d]))|ATELIER\s+[\p{L}\d-]+|LABORATOIRE\s+[\p{L}\d-]+|LABO\s+[\p{L}\d-]+|CENTRES?\s+RESS?OURCES?)/iu),teacherCandidate=text.match(/\b(?:MADAME|MONSIEUR|M(?:ME)?\.?)\s+[\p{L}][\p{L}'’.-]*(?:\s+(?!SALLE\b|ATELIER\b|LABORATOIRE\b|LABO\b|CENTRE\b|CENTRES\b|TP\b|TD\b|CM\b|EPS\b)[\p{L}][\p{L}'’.-]*){0,2}/iu),module=text.match(/\bM\s*\d{1,3}\s*:?/i);const teacher=teacherCandidate&&!isPlanningSubjectLabel(teacherCandidate[0])?teacherCandidate:null;let title=text;if(room)title=title.replace(room[0],' ');if(teacher)title=title.replace(teacher[0],' ');if(module)title=title.replace(module[0],' ');title=title.replace(/[|:;,.·•]+/g,' ').replace(/\s+/g,' ').trim();const cours=[module?.[0]?.replace(/\s/g,''),title].filter(Boolean).join(' — ')||text;return{cours,formateur:teacher?.[0].trim()||'',salle:room?.[0].trim()||'À préciser'}};
    const pixelData=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    const hasVerticalBorder=(x,top,bottom)=>{let hit=0,total=0;for(let y=Math.ceil(top+3);y<Math.floor(bottom-3);y+=2){total++;for(let dx=-4;dx<=4;dx++){const ix=Math.max(0,Math.min(canvas.width-1,Math.round(x)+dx)),i=(y*canvas.width+ix)*4;if(pixelData[i]<100&&pixelData[i+1]<100&&pixelData[i+2]<100){hit++;break}}}return total>0&&hit/total>.58};
    const sample=(x,y)=>{const i=(Math.round(y)*canvas.width+Math.round(x))*4;return pixelData[i]<130&&pixelData[i+1]<130&&pixelData[i+2]<130};
    const clusters=(values,maxGap=3)=>{const out=[];for(const value of values){const last=out.at(-1);if(last&&value-last.at(-1)<=maxGap)last.push(value);else out.push([value])}return out.map(group=>group[Math.floor(group.length/2)])};
    const gridTop=Math.max(0,Math.min(ranges[0]?.y??dayAnchors[0]?.y,dayAnchors[0]?.y)-dayGap*.65),gridBottom=Math.min(canvas.height,dayAnchors.at(-1)?.y+dayGap*.62);
    const verticalLines=[];if(dayAnchors.length&&gridBottom>gridTop){for(let x=0;x<canvas.width;x+=2){let hit=0,total=0;for(let y=gridTop;y<gridBottom;y+=3){total++;if(sample(x,y)||sample(Math.min(canvas.width-1,x+1),y))hit++}if(total&&hit/total>.48)verticalLines.push(x)} }
    const verticalBounds=clusters(verticalLines,6);
    if(dayAnchors.length)periods.splice(0,periods.length,...planningImageColumns(periods,verticalBounds,allWords,dayAnchors[0].y,dayAnchors.at(-1).y,dayGap,canvas.width));
    const horizontalLines=[];if(verticalBounds.length>1){const left=verticalBounds[0],right=verticalBounds.at(-1);for(let y=Math.ceil(gridTop);y<gridBottom;y+=2){let hit=0,total=0;for(let x=left;x<right;x+=3){total++;if(sample(x,y)||sample(x,y+1))hit++}if(total&&hit/total>.48)horizontalLines.push(y)}}
    const horizontalBounds=clusters(horizontalLines,6);
    const enclosing=(values,x)=>({left:values.filter(v=>v<x).at(-1),right:values.find(v=>v>x)});
    const courses=[];if(periods.length&&dayAnchors.length){for(let d=0;d<dayAnchors.length;d++){const day=dayAnchors[d],prev=horizontalBounds.filter(y=>y<day.y).at(-1),next=horizontalBounds.find(y=>y>day.y),top=prev!=null?prev+1:d?((dayAnchors[d-1].y+day.y)/2):day.y-dayGap/2,bottom=next!=null?next:d<dayAnchors.length-1?(day.y+dayAnchors[d+1].y)/2:day.y+dayGap/2,periodCells=periods.map((period,index)=>{const bounds=enclosing(verticalBounds,period.x),fallbackLeft=index?(periods[index-1].x+period.x)/2:period.x-(periods[index+1]?.x-period.x||120)/2,fallbackRight=index<periods.length-1?(period.x+periods[index+1].x)/2:period.x+(period.x-periods[index-1]?.x||120)/2;return{left:bounds.left??fallbackLeft,right:bounds.right??fallbackRight}}),merged=new Set;for(let first=0;first+1<periods.length;first++){const gap=toMin(periods[first+1].start)-toMin(periods[first].end);if(gap>=0&&gap<=30&&Math.abs(periodCells[first].right-periodCells[first+1].left)<=4&&!hasVerticalBorder(periodCells[first].right,top,bottom)){merged.add(first);first++}}for(let p=0;p<periods.length;){const end=merged.has(p)?p+1:p,left=periodCells[p].left,right=periodCells[end].right,words=allWords.filter(word=>{const x=word.x+word.w/2,y=word.y+word.h/2;return y>=top&&y<bottom&&x>=left&&x<right}),parsed=parseCell(words);if(parsed)for(let slot=p;slot<=end;slot++)courses.push({jour:day.day,debut:periods[slot].start,fin:periods[slot].end,salle:parsed.salle,cours:parsed.cours,formateur:parsed.formateur,filiere:className,_planningUnresolvedColumn:periods[slot].unresolved?String(periods[slot].x):'',type:/atelier|labo/i.test(parsed.salle)?'Pratique':'Cours'});p=end+1}}}
    const rows=[];for(const line of lines){const heights=line.words.map(word=>word.h).sort((a,b)=>a-b),gap=Math.max(14,(heights[Math.floor(heights.length/2)]||10)*1.65),cells=[];for(const word of line.words){const cell=cells.at(-1);if(cell&&word.x-cell.right<=gap){cell.text+=' '+word.text;cell.right=word.x+word.w}else cells.push({text:word.text,right:word.x+word.w})}if(cells.length)rows.push(cells.map(cell=>cell.text.trim()))}
    image.close();return{rows,courses,text:data.text||'',gridDetected:periods.length>0&&dayAnchors.length>0};
  }finally{await worker.terminate()}
}
function parseDocxTimetables(html){const doc=new DOMParser().parseFromString(html,'text/html'),tables=[...doc.querySelectorAll('table')],out=[];let currentClass='';const normalize=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim(),timeRange=s=>planningTimeRanges(s)[0]||null,span=c=>Math.max(1,Number(c.colSpan)||1),cellText=c=>normalize(planningCellText(c));
  const parseCell=cell=>{let text=(planningCellText(cell)).replace(/\u00a0/g,' ').replace(/\r/g,' ').replace(/\n+/g,' / ').replace(/\s+/g,' ').replace(/(?:\s*\/\s*){2,}/g,' / ').trim();if(!planningHasContent(text)||/^(?:PAUSE|LIBRE|REPOS)$/i.test(text))return null;text=text.replace(/\bM\s*\/\s*ME\b/gi,'Mme').replace(/\bM\s*\/\s*M\.?\b/gi,'M.');text=normalizePlanningCellText(text);let teacherMatch=text.match(/\b(MADAME|MONSIEUR|MME|MELLE|MLLE|MR|M)(?:\.\s*|\s+|\/\s*)([\p{L}][\p{L}\p{M}’.-]*(?:\s+(?!(?:SALLE|ATELIER|LABORATOIRE|LABO|CENTRE|CENTRES|TP|TD|CM|EPS)\b)[\p{L}][\p{L}\p{M}’.-]*){0,2})/iu);if(teacherMatch&&isPlanningSubjectLabel(teacherMatch[0]))teacherMatch=null;const teacherTitle=teacherMatch?.[1]||'';let teacher=teacherMatch?.[2]||'';if(teacherMatch){const normalizedTitle=/^(?:MADAME|MME)$/i.test(teacherTitle)?'Mme':/^(?:MELLE|MLLE)$/i.test(teacherTitle)?'Mlle':'M';teacher=normalizedTitle+' '+teacher.trim()}const roomMatch=text.match(/\b(?:SALLE\s*(?:\/\s*)?(?:MI|\d{1,2}|[A-Z][\p{L}-]*)?|ATELIER\s*(?:\/\s*)?(?:[\p{L}]+(?:\s+[\p{L}]+)?|ELECTRICITE|PLOMBERIE|FROID)|CENTRE\s+RESS?OURCE(?:S)?|LABORATOIRE(?:\s+[\p{L}\d-]+)?|LABO(?:\s+[\p{L}\d-]+)?)/iu);let room=roomMatch?.[0]?.replace(/\s*\/\s*/g,' ').replace(/\s+/g,' ').trim()||'';
    const code=text.match(/\bM\s*O?\s*\d{1,3}\s*:?/i)?.[0]?.replace(/\s+/g,'').replace(/:$/,'')||'';let subject=text;if(roomMatch)subject=subject.replace(roomMatch[0],' ');if(teacherMatch)subject=subject.replace(teacherMatch[0],' ');else if(teacher)subject=subject.replace(new RegExp(teacher.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),' ');if(code)subject=subject.replace(code,' ');subject=subject.replace(/[|/:;,.·•]+/g,' ').replace(/\s+/g,' ').trim();if(!subject)subject=text.replace(/\s*\/\s*/g,' ').trim();if(/^P\.?\s*C\.?$/i.test(subject))subject='PHYSIQUE CHIMIE';return{cours:[code,subject].filter(Boolean).join(' — '),formateur:teacher||'',salle:room||'À préciser'};
  };
  for(const table of tables){
    let node=table.previousElementSibling;
    for(let i=0;node&&i<12;i++,node=node.previousElementSibling){
      const meta=cellText(node).match(/(?:m[eé]tier|classe|fili[eè]re|groupe)\s*[:\-]\s*(.*?)(?=\s+NIVEAU\s*:|$)/i);
      if(meta?.[1]){currentClass=meta[1].trim();break}
    }
    const grid=planningHtmlTableGrid([...table.rows]);
    const headerIndex=grid.findIndex(row=>row.filter(entry=>timeRange(cellText(entry.cell))).length>=2);
    if(headerIndex<0)continue;
    const times=planningNormalizeHeaderSlots(grid[headerIndex].flatMap(({cell,from,to})=>{
      const range=timeRange(cellText(cell));
      return range?[{from,to,start:range.start,end:range.end}]:[];
    }));
    for(const row of grid.slice(headerIndex+1)){
      const dayCell=row.find(entry=>entry.from===0);
      const day=dayCell&&canonicalDay(cellText(dayCell.cell));
      if(!day)continue;
      for(const {cell,from,to} of row){
        if(from===0)continue;
        const covered=times.filter(slot=>slot.from<to&&slot.to>from);
        if(!covered.length)continue;
        const parsed=parseCell(cell);
        if(!parsed)continue;
        for(const slot of planningCourseSlotGroups(planningCoveredSlots(covered,from,to))){
          out.push({jour:day,debut:slot.start,fin:slot.end,salle:parsed.salle,cours:parsed.cours,
            formateur:parsed.formateur,filiere:currentClass,type:/atelier|labo/i.test(parsed.salle)?'Pratique':'Cours'});
        }
      }
    }
  }
  const unique=new Map;for(const c of out)unique.set([c.filiere,c.jour,c.debut,c.fin,c.salle,c.formateur,c.cours].join('|'),c);return[...unique.values()]
}
async function readFileOne(file){if(!file)return;$('#importResult').innerHTML=`<p class="modal-sub">Analyse du fichier <strong>${escapeHtml(file.name)}</strong>…</p>`;try{const ext=file.name.split('.').pop().toLowerCase();let rows,imageCourses=[],imageOcrText='',imageGridDetected=false;if(['xlsx','xls','ods'].includes(ext)){if(!window.XLSX)throw Error('Le lecteur de tableur est indisponible. Vérifiez votre connexion.');const book=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});const all=[];for(const name of book.SheetNames){const sheet=XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,defval:''}).filter(r=>r.some(x=>String(x).trim()));const parsed=normalizeRows(sheet);all.push(...parsed);if(!rows||sheet.length>rows.length)rows=sheet}if(all.length)return all.map(course=>({...course,upload_file_name:file.name}));}else if(ext==='docx'){if(!window.mammoth)throw Error('Le lecteur Word est indisponible. Vérifiez votre connexion.');const result=await mammoth.convertToHtml({arrayBuffer:await file.arrayBuffer()});const docxCourses=parseDocxTimetables(result.value);if(docxCourses.length)return docxCourses.map(course=>({...course,upload_file_name:file.name}));const doc=new DOMParser().parseFromString(result.value,'text/html'),tables=[...doc.querySelectorAll('table')];rows=tables.flatMap(t=>[...t.rows].map(tr=>[...tr.cells].map(td=>planningCellText(td).trim())));if(!rows.length)rows=result.value.replace(/<\/(p|div)>/gi,'\n').replace(/<[^>]+>/g,' ').split(/\n/).filter(s=>s.trim()).map(s=>s.split(/\s*[;|,\t]\s*/))}else if(ext==='pdf'){if(!window.pdfjsLib)throw Error('Le lecteur PDF est indisponible. Vérifiez votre connexion.');const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;rows=[];for(let p=1;p<=pdf.numPages;p++){const page=await pdf.getPage(p),content=await page.getTextContent(),lines=new Map;for(const item of content.items){if(!item.str.trim())continue;const y=Math.round(item.transform[5]/3)*3;const line=lines.get(y)||[];line.push({x:item.transform[4],s:item.str});lines.set(y,line)}for(const line of [...lines.values()].reverse()){line.sort((a,b)=>a.x-b.x);const cells=[];for(const item of line){const last=cells.at(-1);if(last&&item.x-last.end<24){last.text+=` ${item.s}`;last.end=item.x+item.s.length*4}else cells.push({text:item.s,end:item.x+item.s.length*4})}rows.push(cells.map(c=>c.text.trim()))}}}else if(['png','jpg','jpeg','webp','bmp'].includes(ext)){const ocr=await ocrImageRows(file);rows=ocr.rows;imageCourses=ocr.courses;imageOcrText=ocr.text;imageGridDetected=ocr.gridDetected}else if(['csv','tsv','txt'].includes(ext)){const text=await file.text();rows=ext==='tsv'?text.split(/\r?\n/).filter(s=>s.trim()).map(s=>s.split('\t')):parseCSV(text)}else if(['html','htm'].includes(ext)){const doc=new DOMParser().parseFromString(await file.text(),'text/html');rows=[...doc.querySelectorAll('table')].flatMap(t=>[...t.rows].map(tr=>[...tr.cells].map(td=>planningCellText(td).trim())))}else if(ext==='doc'||ext==='docm')throw Error('Ce format Word ancien ou macro n’est pas lisible directement dans le navigateur. Enregistrez-le en .docx, puis réessayez.');else throw Error('Format non reconnu. Formats pris en charge : images JPG, PNG, WEBP, DOCX, XLSX, XLS, ODS, CSV, TSV, TXT, HTML et PDF.');const parsed=imageGridDetected||imageCourses.length?imageCourses:normalizeRows(rows||[]);if(['png','jpg','jpeg','webp','bmp'].includes(ext)&&!parsed.length&&!imageGridDetected)throw Error(`Image lue, mais certaines lignes sont difficiles à structurer. Vérifiez que les jours, horaires, cours, formateurs et salles sont visibles. Texte OCR : ${imageOcrText.slice(0,900)||'aucun texte reconnu'}`);return parsed.map(course=>({...course,upload_file_name:file.name,_planningDateText:imageOcrText}))}catch(e){throw new Error(e.message||'Lecture impossible. Vérifiez que le fichier contient un tableau ou un planning lisible.')}}
async function readFileSmart(fileList){const files=Array.from(fileList||[]);if(!files.length)return;pending=[];const failures=[];for(const file of files){try{pending.push(...await readFileOne(file))}catch(error){failures.push(file.name+': '+(error.message||'lecture impossible'))}}renderPreview(pending);if(failures.length)$('#importResult').insertAdjacentHTML('afterbegin',`<div class="error-list" style="margin-bottom:8px">Fichiers ignorés : ${failures.map(escapeHtml).join('<br>')}</div>`);if(!pending.length)$('#confirmImport').disabled=true}
readFile=readFileSmart;
function parseCSV(text){const first=text.split(/\r?\n/).find(x=>x.trim())||'',sep=(first.match(/;/g)||[]).length>(first.match(/,/g)||[]).length?';':',';return text.split(/\r?\n/).filter(x=>x.trim()).map(line=>{const out=[];let val='',inside=false;for(let i=0;i<line.length;i++){if(line[i]==='"'&&line[i+1]==='"'&&inside){val+='"';i++}else if(line[i]==='"')inside=!inside;else if(line[i]===sep&&!inside){out.push(val.trim());val=''}else val+=line[i]}out.push(val.trim());return out})}
function normalizeRows(rows){if(!rows.length)return[];const matrix=parseWeeklyMatrix(rows);if(matrix.length)return matrix;const aliases={jour:['jour','day','date'],debut:['début','debut','début heure','heure début','heure de début','start','début du cours'],fin:['fin','heure fin','heure de fin','end','fin du cours'],salle:['salle','room','lieu','local'],cours:['cours','module','matière','matiere','formation','activité','activite'],formateur:['formateur','enseignant','professeur','teacher','intervenant'],filiere:['filière','filiere','classe','groupe','formation'],type:['type','nature']};let headerIndex=rows.findIndex(r=>r.some(v=>Object.values(aliases).flat().includes(String(v).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''))));if(headerIndex<0)headerIndex=0;const header=(rows[headerIndex]||[]).map(v=>String(v).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''));const indices={};for(const[k,opts]of Object.entries(aliases))indices[k]=header.findIndex(h=>opts.map(o=>o.normalize('NFD').replace(/[\u0300-\u036f]/g,'')).includes(h));if(indices.jour<0||indices.debut<0||indices.fin<0||indices.salle<0||indices.cours<0||indices.formateur<0){if(headerIndex===0&&rows.length>1){Object.assign(indices,{jour:0,debut:1,fin:2,salle:3,cours:4,formateur:5})}else return[]}const out=[];for(const row of rows.slice(headerIndex+1)){if(!row.some(v=>String(v).trim()))continue;const get=k=>indices[k]>=0?row[indices[k]]||'':'';const c={jour:canonicalDay(String(get('jour'))),debut:normalizeTime(get('debut')),fin:normalizeTime(get('fin')),salle:String(get('salle')).trim(),cours:String(get('cours')).trim(),formateur:String(get('formateur')).trim(),filiere:String(get('filiere')).trim(),type:String(get('type')).trim()||'Cours'};if(c.jour&&c.debut&&c.fin&&c.salle&&c.cours&&c.formateur)out.push(c)}return out}
function parseWeeklyMatrix(rows){const headerIndex=rows.findIndex(r=>canonicalDay(String(r[1]||''))==='Lundi'&&/horaire/i.test(String(r[0]||'')));if(headerIndex<0)return[];const header=rows[headerIndex].map(v=>canonicalDay(String(v)));if(header.filter(Boolean).length<2)return[];const out=[];for(const row of rows.slice(headerIndex+1)){const time=String(row[0]||'').match(/(\d{1,2}\s*[h:]\s*\d{2})\s*[–—-]\s*(\d{1,2}\s*[h:]\s*\d{2})/i);if(!time)continue;for(let i=1;i<row.length;i++){const jour=header[i],cell=String(row[i]||'').trim();if(!jour||!cell)continue;const teacherAt=cell.search(/(?:Mme?\.|M\.)\s*/i),roomMatch=cell.match(/(?:Salle|Labo(?:ratoire)?|Atelier)\s*[^\n]*/i);if(teacherAt<0||!roomMatch)continue;const cours=cell.slice(0,teacherAt).trim().replace(/[•·\s]+$/,'');const formateur=cell.slice(teacherAt,roomMatch.index).trim();const salle=roomMatch[0].trim();if(!cours||!formateur||!salle)continue;out.push({jour,debut:normalizeTime(time[1]),fin:normalizeTime(time[2]),salle,cours,formateur,filiere:'',type:/labo|atelier/i.test(salle)?'Pratique':'Cours'})}}return out}
function normalizeRowsSmart(rows){if(!rows?.length)return[];const matrix=parseWeeklyMatrix(rows);if(matrix.length)return matrix;const norm=s=>String(s??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();const aliases={jour:['jour','day','date','weekday','journee'],debut:['debut','heure debut','heure de debut','start','start time','from','heure de commencement'],fin:['fin','heure fin','heure de fin','end','end time','to','heure de fin du cours'],salle:['salle','room','lieu','local','espace','classroom','atelier','laboratoire'],cours:['cours','module','matiere','formation','activite','subject','course','enseignement'],formateur:['formateur','enseignant','professeur','teacher','intervenant','instructor','trainer'],filiere:['filiere','classe','groupe','promotion','cohorte'],type:['type','nature','categorie'],horaire:['horaire','creneau','plage horaire','time','time slot','schedule']};const idx=rows.findIndex(r=>r.some(v=>Object.values(aliases).flat().some(a=>norm(v)===norm(a)||norm(v).includes(norm(a))&&norm(a).length>4)));if(idx<0)return[];const head=rows[idx].map(norm),col={};for(const[k,opts]of Object.entries(aliases))col[k]=head.findIndex(h=>opts.some(a=>h===norm(a)||norm(a).length>4&&h.includes(norm(a))));const get=(r,k)=>col[k]>=0?String(r[col[k]]??'').trim():'';const out=[];for(const r of rows.slice(idx+1)){const combined=get(r,'horaire').match(/(\d{1,2}\s*(?:h|:)\s*\d{2})\s*[–—-]\s*(\d{1,2}\s*(?:h|:)\s*\d{2})/i),debut=normalizeTime(get(r,'debut')||combined?.[1]),fin=normalizeTime(get(r,'fin')||combined?.[2]),jour=canonicalDay(get(r,'jour'));let salle=get(r,'salle'),cours=get(r,'cours'),formateur=get(r,'formateur');if(!salle)salle='À préciser';if(!jour||!debut||!fin||!cours){const all=r.map(v=>String(v??'')).join(' '),teacher=all.match(/(?:Mme?\.|M\.)\s*[\p{L}'’-]+(?:\s+[\p{L}'’-]+){1,3}/iu),room=all.match(/(?:salle|labo(?:ratoire)?|atelier|local)\s*[\p{L}\d-]+(?:\s+[\p{L}\d-]+){0,2}/iu);if(!jour||!debut||!fin||!teacher||!room)continue;formateur=formateur||teacher[0].trim();salle=salle||room[0].trim();cours=cours||all.slice(0,all.indexOf(teacher[0])).trim().replace(/[|;,·•]+$/,'');if(!cours)continue}out.push({jour,debut,fin,salle,cours,formateur,filiere:get(r,'filiere'),type:get(r,'type')||(/labo|atelier/i.test(salle)?'Pratique':'Cours')})}return out}
normalizeRows=normalizeRowsSmart;
function canonicalDay(s){let x=s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');if(/^\d{4}-\d{2}-\d{2}/.test(x)){const d=new Date(x);return weekdays[(d.getDay()+6)%7]}const aliases={lundi:'lun',mardi:'mar',mercredi:'mer',jeudi:'jeu',vendredi:'ven',samedi:'sam',dimanche:'dim'};return weekdays.find(d=>x===d.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')||x.startsWith(aliases[d.toLowerCase()]))||null}function normalizeTime(v){if(v instanceof Date)return`${String(v.getHours()).padStart(2,'0')}:${String(v.getMinutes()).padStart(2,'0')}`;if(typeof v==='number'&&v<1){const mins=Math.round(v*1440);return`${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`}const m=String(v).match(/(\d{1,2})[h:]\s*(\d{2})?/i);return m?`${String(+m[1]).padStart(2,'0')}:${m[2]||'00'}`:null}
function renderPreview(list){const known=[...rooms];for(const item of list){item.salle=roomName(item.salle,known);if(!known.some(room=>roomKey(room.name)===roomKey(item.salle)))known.push({name:item.salle})}const noData=!list.length,previewCourses=planningVisibleUniqueCourses(list);const errors=noData?['Colonnes introuvables : Jour, Début, Fin, Salle, Cours, Formateur.'] : list.flatMap((c,i)=>{const es=[];if(!weekdays.includes(c.jour))es.push(`Ligne ${i+2} : jour non reconnu.`);if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.debut)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.fin)||toMin(c.fin)<=toMin(c.debut))es.push(`Ligne ${i+2} : horaires invalides.`);if(toMin(c.debut)<DAY_MIN||toMin(c.fin)>DAY_MAX)es.push(`Ligne ${i+2} : les horaires doivent être entre 08:00 et 18:00.`);return es});const replacing=$('#importMode')?.value==='replace';const clash=conflicts([...(replacing?[]:courses),...list]);const newClash=clash.filter(x=>list.includes(x.a)||list.includes(x.b));$('#importResult').innerHTML=`<p class="modal-sub">${noData?'Aucun cours reconnu.':`${previewCourses.length} cours reconnu${previewCourses.length>1?'s':''} · ${new Set(previewCourses.map(c=>c.salle)).size} salle(s) · ${new Set(previewCourses.map(c=>c.formateur).filter(Boolean)).size} formateur(s) · ${new Set(list.map(c=>c.upload_file_name).filter(Boolean)).size} fichier(s)`}</p>${errors.length?`<div class="error-list">${errors.slice(0,8).map(escapeHtml).join('<br>')}</div>`:''}${newClash.length?`<div class="error-list" style="margin-top:9px"><strong>${newClash.length} chevauchement(s) détecté(s)</strong><br>${newClash.slice(0,6).map(x=>`${escapeHtml(x.a.jour)} ${x.a.debut}–${x.a.fin} : ${x.sameRoom?'salle « '+escapeHtml(x.a.salle)+' »':'formateur « '+escapeHtml(x.a.formateur)+' »'} est déjà réservé(e).`).join('<br>')}</div>`:''}${previewCourses.length?`<div class="table-scroll"><table class="preview-table"><thead><tr><th>Jour</th><th>Horaire</th><th>Cours reconnu</th><th>Classe</th><th>Salle</th><th>Formateur</th></tr></thead><tbody>${previewCourses.slice(0,8).map(c=>`<tr><td>${escapeHtml(c.jour)}</td><td>${c.debut}–${c.fin}</td><td>${escapeHtml(c.cours)}</td><td>${escapeHtml(c.filiere||'—')}</td><td>${escapeHtml(c.salle)}</td><td>${escapeHtml(c.formateur)}</td></tr>`).join('')}</tbody></table></div>`:''}`;$('#confirmImport').disabled=!!(noData||errors.length);$('#confirmImport').textContent='Enregistrer le planning';$('#confirmImport').onclick=()=>{if($('#confirmImport').disabled)return;if($('#importMode')?.value==='replace'&&!window.confirm('Remplacer tout le planning actuel par le fichier importé ?'))return;courses=$('#importMode')?.value==='replace'?[...pending]:[...courses,...pending];for(const c of pending)if(!rooms.some(r=>roomKey(r.name)===roomKey(c.salle)))rooms.push({name:c.salle,type:c.type==='Pratique'?'Atelier pratique':'Salle de cours',capacity:'Capacité à préciser'});save();closeModal();render();toast(`${pending.length} cours importés avec succès`)} }
function addCourse(){openModal(`<div class="modal-head"><div><h3>Ajouter un cours</h3><p class="modal-sub">Le cours sera ajouté au planning et vérifié avant enregistrement.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="courseForm"><div class="form-grid"><div class="field"><label>Jour</label><select name="jour">${weekdays.map(j=>`<option ${j===dayName(selectedDate)?'selected':''}>${j}</option>`).join('')}</select></div><div class="field"><label>Filière / groupe</label><input name="filiere" placeholder="Ex. Électricité"></div><div class="field"><label>Heure de début</label><input name="debut" type="time" value="08:00" required></div><div class="field"><label>Heure de fin</label><input name="fin" type="time" value="10:00" required></div><div class="field"><label>Salle</label><select name="salle">${rooms.map(r=>`<option>${escapeHtml(r.name)}</option>`).join('')}</select></div><div class="field"><label>Formateur</label><input name="formateur" placeholder="Nom du formateur" required></div><div class="field full"><label>Intitulé du cours</label><input name="cours" placeholder="Ex. Électricité bâtiment" required></div></div><div id="courseError"></div><div class="modal-actions"><button type="button" class="button button-light" id="cancelCourse">Annuler</button><button class="button button-primary">Enregistrer le cours</button></div></form>`);$('#cancelCourse').onclick=closeModal;$('#courseForm').onsubmit=e=>{e.preventDefault();const f=new FormData(e.currentTarget),c={jour:f.get('jour'),debut:f.get('debut'),fin:f.get('fin'),salle:f.get('salle'),formateur:String(f.get('formateur')).trim(),filiere:String(f.get('filiere')).trim(),cours:String(f.get('cours')).trim(),type:'Cours'};const sessionDate=planningDateForDay(planningMonday(selectedDate),c.jour),dateObj=new Date(sessionDate+'T12:00:00'),weekday=dateObj.getDay(),limit=(weekday===5||weekday===6)?12*60+30:DAY_MAX;c.course_date=sessionDate;if(weekday===0){$('#courseError').innerHTML='<div class="error-list">Aucun cours ne peut être programmé le dimanche.</div>';return}if(toMin(c.debut)<DAY_MIN||toMin(c.fin)>limit||toMin(c.fin)<=toMin(c.debut)){$('#courseError').innerHTML='<div class="error-list">'+(weekday===5||weekday===6?'Le vendredi et le samedi, les cours doivent se terminer au plus tard à 12 h 30.':'Vérifiez les horaires : de 08:00 à 18:00, avec une fin postérieure au début.')+'</div>';return}const clashes=courses.filter(other=>other.active!==false&&other.course_date===c.course_date&&toMin(c.debut)<toMin(other.fin)&&toMin(other.debut)<toMin(c.fin)).filter(other=>{const sameRoom=roomKey(other.salle)===roomKey(c.salle),sameTeacher=planningTeacherKey(other.formateur)===planningTeacherKey(c.formateur),sameClass=planningClassKey(other.filiere)===planningClassKey(c.filiere);const mutualized=sameTeacher&&planningConflictValueKey(other.cours)===planningConflictValueKey(c.cours)&&normalizeTime(other.debut)===normalizeTime(c.debut)&&normalizeTime(other.fin)===normalizeTime(c.fin);return sameRoom||sameClass||sameTeacher&&!mutualized});if(clashes.length){$('#courseError').innerHTML='<div class="error-list">Créneau indisponible : le formateur, la classe ou la salle est déjà occupé(e) le '+escapeHtml(c.jour)+' '+escapeHtml(c.course_date)+'.</div>';return}if(!rooms.some(r=>roomKey(r.name)===roomKey(c.salle)))rooms.push({name:c.salle,type:'Salle de cours',capacity:'Capacité à préciser'});courses.push(c);save();closeModal();render();toast('Cours ajouté au planning')}}
function showConflicts(){const list=conflicts(courses);openModal(`<div class="modal-head"><div><h3>Points de vigilance</h3><p class="modal-sub">${list.length?`${list.length} chevauchement(s) trouvé(s) dans le planning.`:'Aucun chevauchement détecté.'}</p></div><button class="close-modal" id="closeModal">×</button></div>${list.length?list.map(x=>`<div class="error-list" style="margin:9px 0"><strong>${escapeHtml(x.a.jour)} · ${(x.a.debut>x.b.debut?x.a.debut:x.b.debut)}–${(x.a.fin<x.b.fin?x.a.fin:x.b.fin)}</strong><br>${x.sameRoom?`Salle « ${escapeHtml(x.a.salle)} » : ${escapeHtml(x.a.cours)} et ${escapeHtml(x.b.cours)}.`:''}${x.sameRoom&&x.sameTeacher?'<br>':''}${x.sameTeacher?`Formateur « ${escapeHtml(x.a.formateur)} » : ${escapeHtml(x.a.cours)} et ${escapeHtml(x.b.cours)}.`:''}</div>`).join(''):'<div class="modal-note">Le planning ne présente pas de conflit de salle ni de formateur sur le même créneau.</div>'}<div class="modal-actions"><button class="button button-light" id="closeConflicts">Fermer</button></div>`);$('#closeConflicts').onclick=closeModal}
function directory(mode){const isRooms=mode==='salles',isClasses=mode==='classes',visibleCourses=coursesVisibleForCurrentUser(),classNames=currentProfile?.role==='formateur'?visibleCourses.map(c=>c.filiere):[...classes.map(x=>x.name),...visibleCourses.map(c=>c.filiere)],list=isRooms?rooms:isClasses?[...new Set(classNames.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr')).map(name=>({name})):teachers.filter(t=>t.active).map(t=>({name:t.full_name}));const label=isRooms?'Salles':isClasses?'Classes':'Formateurs';$('#title').innerHTML=label+' <span class="wave">✳</span>';$('#crumb').textContent=label;$('#subtitle').textContent=isRooms?'Les espaces de cours et de pratique du centre.':isClasses?currentProfile?.role==='formateur'?'Les classes de votre emploi du temps.':'Les classes et filières présentes dans les emplois du temps.':'Répertoire permanent des formateurs, même en l’absence de cours planifiés.';$('#scheduleGrid').innerHTML='<div class="directory-grid" style="padding:16px">'+list.map(item=>'<div class="directory-item"><div class="avatar">'+escapeHtml(item.name.split(' ').map(x=>x[0]).join('').slice(0,2))+'</div><div><strong>'+escapeHtml(item.name)+'</strong><small>'+(isRooms?escapeHtml(item.type)+' · '+escapeHtml(item.capacity):isClasses?visibleCourses.filter(c=>c.filiere===item.name).length+' cours planifié(s)':courses.filter(c=>c.formateur===item.name).length+' cours au planning')+'</small></div></div>').join('')+(list.length?'':'<p class="modal-sub">Aucun résultat.</p>')+'</div>';$('#resultCount').textContent=list.length+' '+(isRooms?'salle(s)':isClasses?'classe(s)':'formateur(s)')+' au total';$('#weekStrip').innerHTML='';$$('.nav').forEach(n=>n.classList.toggle('active',n.dataset.view===mode))}
function showSchedule(){const heading=$('#title');heading.innerHTML='Vue d’ensemble <span class="wave">✳</span>';$('#crumb').textContent='Vue d’ensemble';$('#subtitle').textContent='Toute votre activité pédagogique, en un coup d’œil.';const headingToday=$('#headingToday');if(headingToday)headingToday.textContent=`· ${fmtDate(selectedDate)}`;$$('.nav').forEach(n=>n.classList.toggle('active',n.dataset.view==='planning'));render()}
$('#importBtn').onclick=uploadModal;$('#sideImport').onclick=uploadModal;$('#sampleBtn').onclick=addCourse;$('#seeConflicts').onclick=showConflicts;$('#prevDay').onclick=()=>{selectedDate=new Date(selectedDate);selectedDate.setDate(selectedDate.getDate()-1);activeDate=selectedDate;render()};$('#nextDay').onclick=()=>{selectedDate=new Date(selectedDate);selectedDate.setDate(selectedDate.getDate()+1);activeDate=selectedDate;render()};$('#viewMode').onchange=gridRender;$('#classFilter')?.addEventListener('change',gridRender);$('#hourFilter').onchange=gridRender;$('#statusFilter').onchange=gridRender;$('#dayFilter').onchange=e=>{const monday=new Date(selectedDate);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));selectedDate=new Date(monday);selectedDate.setDate(monday.getDate()+weekdays.indexOf(e.target.value));activeDate=selectedDate;render()};$('#search').oninput=e=>{searchQuery=e.target.value;gridRender()};$('#viewFull').onclick=()=>{selectedDate=new Date();activeDate=selectedDate;$('#search').value='';searchQuery='';showSchedule()};$$('.nav').forEach(n=>n.onclick=()=>n.dataset.view==='planning'?showSchedule():directory(n.dataset.view));document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal();if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#search').focus()}});render();

/* Délégation robuste des boutons de vigilance.
   Le gestionnaire en capture fonctionne aussi pour le bouton ajouté dynamiquement
   par planning-review.js et appelle la dernière version de showConflicts. */
document.addEventListener('click', event => {
  const target = event.target;
  const button = target instanceof Element ? target.closest('#seeConflicts, #manageConflicts') : null;
  if (!button) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  try {
    if (typeof showConflicts !== 'function') {
      throw new Error('Le module de gestion des conflits n’est pas disponible.');
    }
    showConflicts();
  } catch (error) {
    console.error('Ouverture des points de vigilance impossible:', error);
    if (typeof toast === 'function') {
      toast('Impossible d’ouvrir les points de vigilance · ' + (error.message || 'Erreur inattendue.'));
    } else {
      window.alert(error.message || 'Impossible d’ouvrir les points de vigilance.');
    }
  }
}, true);

/* Notifications push CFPI : le Service Worker continue de recevoir les alertes en arrière-plan. */
(() => {
  const button = document.getElementById('enablePushNotifications');
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Service Worker CFPI:', error)));
  }
  if (!button) return;
  const vapidPublicKey = window.CFPI_CONFIG?.vapidPublicKey || '';
  const toBytes = value => {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  };
  button.addEventListener('click', async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        alert('Les notifications push ne sont pas prises en charge par ce navigateur. Sur iPhone, ajoutez d’abord le site à l’écran d’accueil.');
        return;
      }
      if (!supabaseClient) throw new Error('Le service de connexion est indisponible.');
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!session?.user) throw new Error('Connectez-vous pour activer les notifications.');
      if (!vapidPublicKey) throw new Error('La clé publique Web Push doit encore être configurée.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Autorisation de notification refusée dans le navigateur.');
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(vapidPublicKey) });
      const { error } = await supabaseClient.from('push_subscriptions').upsert({
        user_id: session.user.id, endpoint: subscription.endpoint, subscription: subscription.toJSON(), user_agent: navigator.userAgent, updated_at: new Date().toISOString()
      }, { onConflict: 'endpoint' });
      if (error) throw error;
      const { data, error: pushError } = await supabaseClient.functions.invoke('push-test', { body: {} });
      if (pushError) throw pushError;
      button.textContent = '✓';
      button.title = 'Notifications activées';
      alert('Notifications activées. ' + (data?.sent ? 'Une notification de test vient de vous être envoyée.' : 'Abonnement enregistré. Vérifiez la configuration Web Push du serveur.'));
    } catch (error) {
      console.error('Activation notifications CFPI:', error);
      alert(error.message || 'Impossible d’activer les notifications.');
    }
  });
})();

'use strict';

/* ═══════════════════════════════════════
   0. МИГРАЦИЯ / ОЧИСТКА СТАРЫХ ДЕМО-ДАННЫХ
   ═══════════════════════════════════════ */
(function migrateStorage(){
  const CURRENT_VERSION = '2';
  if (localStorage.getItem('rsdv_data_version') !== CURRENT_VERSION) {
    Object.keys(localStorage).forEach(k => { if (k.startsWith('rsdv_')) localStorage.removeItem(k); });
    localStorage.setItem('rsdv_data_version', CURRENT_VERSION);
  }
})();

/* ═══════════════════════════════════════
   1. НИЗКОУРОВНЕВЫЙ СЛОЙ ДАННЫХ
   ═══════════════════════════════════════ */

const LocalDB = {
  get(key, fallback){ try{ const v=JSON.parse(localStorage.getItem(key)); return v===null?fallback:v; }catch(e){ return fallback; } },
  set(key,val){ try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){ /* quota */ } },
};

const FB = { api: null, warned: false };
let lastOfflineNotice = 0;

function waitForFirebase(timeout = 8000) {
  return new Promise(resolve => {
    const started = Date.now();
    const check = () => {
      const api = window.FirebaseAPI;
      if (api) {
        Promise.resolve(api.ready).then(() => resolve(api), () => resolve(null));
        return;
      }
      if (Date.now() - started >= timeout) { resolve(null); return; }
      setTimeout(check, 50);
    };
    check();
  });
}

function fbCtx() {
  const api = FB.api;
  if (!api) {
    if (!FB.warned) { FB.warned = true; console.warn('window.FirebaseAPI недоступен, используется localStorage'); }
    return null;
  }
  const db = api.db || api.firestore;
  const missing = ['collection', 'doc', 'getDocs', 'addDoc', 'updateDoc', 'deleteDoc'].filter(n => typeof api[n] !== 'function');
  if (!db || missing.length) {
    if (!FB.warned) {
      FB.warned = true;
      console.warn('В window.FirebaseAPI не найдено: ' + (db ? [] : ['db']).concat(missing).join(', '));
    }
    return null;
  }
  return { api, db };
}

function notifyOffline() {
  const now = Date.now();
  if (now - lastOfflineNotice < 10000) return;
  lastOfflineNotice = now;
  showToast('Firebase недоступен — данные сохранены только на этом устройстве', 'error');
}

function cleanData(obj) {
  const copy = JSON.parse(JSON.stringify(obj || {}));
  delete copy.id;
  return copy;
}

function makeResource(name) {
  const key = 'rsdv_' + name;
  const isLocalId = id => String(id).startsWith('local_');
  const readCache = () => LocalDB.get(key, []);
  return {
    async list() {
      const fb = fbCtx();
      if (fb) {
        try {
          const snap = await fb.api.getDocs(fb.api.collection(fb.db, name));
          const remote = snap.docs.map(d => ({ ...d.data(), id: d.id }));
          remote.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
          const items = remote.concat(readCache().filter(i => isLocalId(i.id)));
          LocalDB.set(key, items);
          return items;
        } catch (e) { console.warn('Firestore list(' + name + ')', e); }
      }
      notifyOffline();
      return readCache();
    },
    async create(data) {
      const payload = { ...cleanData(data), createdAt: Date.now() };
      const fb = fbCtx();
      if (fb) {
        try {
          const ref = await fb.api.addDoc(fb.api.collection(fb.db, name), payload);
          const item = { ...payload, id: ref.id };
          LocalDB.set(key, readCache().concat([item]));
          return item;
        } catch (e) { console.warn('Firestore create(' + name + ')', e); }
      }
      notifyOffline();
      const item = { ...payload, id: 'local_' + Date.now() + '_' + Math.floor(Math.random() * 1000) };
      LocalDB.set(key, readCache().concat([item]));
      return item;
    },
    async update(id, patch) {
      const body = cleanData(patch);
      if (!isLocalId(id)) {
        const fb = fbCtx();
        if (fb) {
          try { await fb.api.updateDoc(fb.api.doc(fb.db, name, String(id)), body); }
          catch (e) { console.warn('Firestore update(' + name + ')', e); notifyOffline(); }
        } else { notifyOffline(); }
      }
      LocalDB.set(key, readCache().map(i => String(i.id) === String(id) ? { ...i, ...body } : i));
      return true;
    },
    async remove(id) {
      if (!isLocalId(id)) {
        const fb = fbCtx();
        if (fb) {
          try { await fb.api.deleteDoc(fb.api.doc(fb.db, name, String(id))); }
          catch (e) { console.warn('Firestore remove(' + name + ')', e); notifyOffline(); }
        } else { notifyOffline(); }
      }
      LocalDB.set(key, readCache().filter(i => String(i.id) !== String(id)));
      return true;
    },
  };
}

const EmployeesApi = makeResource('employees');
const ReadersApi   = makeResource('readers');
const TasksApi     = makeResource('tasks');
const EventsApi    = makeResource('events');
const PartnersApi  = makeResource('partners');
const MessagesApi  = makeResource('messages');
const ReportsApi   = makeResource('reports');

/* ═══════════════════════════════════════
   2. СОСТОЯНИЕ ПРИЛОЖЕНИЯ (в памяти, загружается из Api при старте)
   ═══════════════════════════════════════ */
const APP = {
  currentUserId: localStorage.getItem('rsdv_current_user_id') || null,
  employees: [],
  readers: [],
  tasks: [],
  events: [],
  partners: [],
  dayReports: [],
  activeChatUserId: null,
  chatPollTimer: null,
};

const STATE = {
  currentShelf: null,
  selectedTaskId: null,
  activeTaskFilter: null,
  calYear: 2026,
  calMonth: 7,
  shelfDbData: {},
};

const SHELF_ROWS=['А','Б','В','Г','Д','Е'];
const SHELF_COLS=[-3,-2,-1,1,2,3,4,5,6,7,8,9];
/** Дополнительные "дыры" в стеллаже (экран, диван, арка) — коды ячеек */
const MISSING_SHELVES=new Set(['В2','В3','Д4','Д5','Е4','Е5','В7','В8','Г7','Г8','Д7','Д8','Е7','Е8']);
const BOOK_COLORS=['#c0392b','#e74c3c','#1d4ed8','#2980b9','#3498db','#27ae60','#10b981','#f39c12','#e67e22','#8e44ad','#6c3483','#1a5276','#0f766e','#d946ef','#0369a1'];

let carouselSlide=0, carouselTimer=null;
let eventLinkCounter=0, eventRowCounter=1, excRowCounter=1;
const TODAY=new Date();

/* ═══════════════════════════════════════
   3. ИНИЦИАЛИЗАЦИЯ
   ═══════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', async () => {
  loadTheme();
  startClock();
  startCarousel();
  lucide.createIcons();

  FB.api = await waitForFirebase();
  await loadEmployees();
  const me = APP.employees.find(e => e.id === APP.currentUserId);
  if (!me) {
    openRegisterModal(true); // mandatory=true — блокирует остальной интерфейс
    return; // остальная инициализация произойдёт после регистрации (см. submitRegister)
  }
  await bootApp();
});

async function bootApp(){
  await Promise.all([loadReaders(), loadTasks(), loadEvents(), loadPartners(), loadReports()]);
  initCalendarDate();
  refreshProfileView();
  renderColleaguesList();
  renderAccountCharts();
  updateDashboardMatrix();
  checkReminders();
  renderShelfMatrix();
  renderTasksList();
  renderReadersGrid();
  renderPartnersGrid();
  renderLoansTab();
  updateReportPeriodOptions();
  setReportDateToday();
  lucide.createIcons();
  loadShelfFromDb();
}

/* ═══════════════════════════════════════
   4. УТИЛИТЫ
   ═══════════════════════════════════════ */
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function escA(s){ return String(s||'').replace(/'/g,"\\'"); }
function calcAge(dateStr){
  if(!dateStr) return 0;
  const b=new Date(dateStr), t=new Date();
  let a=t.getFullYear()-b.getFullYear();
  if(t.getMonth()<b.getMonth()||(t.getMonth()===b.getMonth()&&t.getDate()<b.getDate())) a--;
  return a;
}
function ageWord(n){ if(n%10===1&&n%100!==11) return 'год'; if([2,3,4].includes(n%10)&&![12,13,14].includes(n%100)) return 'года'; return 'лет'; }
function fmtDate(dateStr,opts={}){
  if(!dateStr) return '—';
  const d=new Date(dateStr+'T00:00:00');
  return d.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',...opts});
}
function daysUntil(dateStr){
  const due=new Date(dateStr+'T00:00:00'), now=new Date(); now.setHours(0,0,0,0);
  return Math.ceil((due-now)/864e5);
}
function deadlineLabel(days){
  if(days<0) return `<span class="tc-deadline over">Просрочено ${Math.abs(days)} дн.</span>`;
  if(days===0) return `<span class="tc-deadline red">Сегодня!</span>`;
  if(days<=2) return `<span class="tc-deadline red">${days} дн.</span>`;
  if(days<=7) return `<span class="tc-deadline amber">${days} дн.</span>`;
  return `<span class="tc-deadline green">${days} дн.</span>`;
}
function getInitials(name){ return String(name||'?').trim().split(' ').slice(0,2).map(w=>w[0]||'').join('').toUpperCase(); }
function quadColor(q){ return {q1:'#ef4444',q2:'#3b82f6',q3:'#eab308',q4:'#22c55e'}[q]||'#94a3b8'; }
function statusLabel(s){ return {'not-started':'Не начата','in-progress':'В работе','done':'Завершена'}[s]||s; }
function fullName(p){ return [p.last,p.first,p.middle].filter(Boolean).join(' '); }
function employeeFullName(e){ return [e.lastName,e.firstName].filter(Boolean).join(' '); }
function showToast(msg,type='success'){
  const t=document.getElementById('toast'); if(!t) return;
  t.textContent=(type==='success'?'✓ ':type==='error'?'✕ ':'ℹ ')+msg;
  t.className='toast '+type;
  clearTimeout(t._timer);
  t._timer=setTimeout(()=>t.classList.add('hidden'),3500);
}

/* ═══════════════════════════════════════
   5. ТЕМА
   ═══════════════════════════════════════ */
function loadTheme(){ applyTheme(localStorage.getItem('rsdv-theme')||'light'); }
function toggleTheme(){ applyTheme((document.documentElement.dataset.theme||'light')==='light'?'dark':'light'); }
function applyTheme(t){
  document.documentElement.dataset.theme=t;
  localStorage.setItem('rsdv-theme',t);
  const icon=document.getElementById('themeIcon'), label=document.getElementById('themeLabel');
  if(icon) icon.setAttribute('data-lucide',t==='dark'?'sun':'moon');
  if(label) label.textContent=t==='dark'?'Светлая тема':'Тёмная тема';
  lucide.createIcons();
}

/* ═══════════════════════════════════════
   6. НАВИГАЦИЯ
   ═══════════════════════════════════════ */
function switchScreen(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.nav-account').forEach(b=>b.classList.remove('active'));
  document.getElementById(id)?.classList.add('active');
  const key=id.replace('-screen','');
  document.getElementById('btn-'+key)?.classList.add('active');
  if(id==='account-screen') document.getElementById('navAccountBtn')?.classList.add('active');
  if(id==='calendar-screen') renderCalendar();
  closeMobileMenu();
  lucide.createIcons();
}
function toggleMobileMenu(){ document.getElementById('mainNav').classList.toggle('open'); document.getElementById('navOverlay').classList.toggle('on'); }
function closeMobileMenu(){ document.getElementById('mainNav').classList.remove('open'); document.getElementById('navOverlay').classList.remove('on'); }

/* ═══════════════════════════════════════
   7. ЧАСЫ / КАРУСЕЛЬ
   ═══════════════════════════════════════ */
function startClock(){ updateClock(); setInterval(updateClock,1000); }
function updateClock(){
  const t=document.getElementById('timeDisplay'), d=document.getElementById('dateDisplay');
  if(!t||!d) return;
  const now=new Date();
  t.textContent=now.toLocaleTimeString('ru-RU');
  const s=now.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
  d.textContent=s.charAt(0).toUpperCase()+s.slice(1);
}
function startCarousel(){ carouselTimer=setInterval(()=>{carouselSlide++;updateCarousel();},5000); }
function updateCarousel(){
  const tr=document.getElementById('carouselTrack'); if(!tr) return;
  const cnt=tr.querySelectorAll('.carousel-slide').length; if(!cnt) return;
  if(carouselSlide>=cnt) carouselSlide=0; if(carouselSlide<0) carouselSlide=cnt-1;
  tr.style.transform=`translateX(-${carouselSlide*100}%)`;
}
function nextSlide(e){ if(e)e.stopPropagation(); carouselSlide++; updateCarousel(); resetCarousel(); }
function prevSlide(e){ if(e)e.stopPropagation(); carouselSlide--; updateCarousel(); resetCarousel(); }
function resetCarousel(){ clearInterval(carouselTimer); startCarousel(); }

/* ═══════════════════════════════════════
   8. РЕГИСТРАЦИЯ СОТРУДНИКОВ
   ═══════════════════════════════════════ */
async function loadEmployees(){ APP.employees = await EmployeesApi.list(); APP.employees.forEach(e=>e.id=String(e.id)); }

function openRegisterModal(mandatory){
  const modal=document.getElementById('registerModal');
  const title=document.getElementById('registerModalTitle');
  const intro=document.getElementById('registerIntro');
  const closeBtn=document.getElementById('registerCloseBtn');
  const cancelBtn=document.getElementById('registerCancelBtn');
  modal.dataset.mandatory = mandatory ? '1' : '0';
  modal.classList.toggle('mandatory', !!mandatory);
  if(mandatory){
    title.innerHTML='<i data-lucide="user-plus"></i> Добро пожаловать! Регистрация';
    intro.textContent='Это ваш первый вход на этот компьютер/телефон. Заполните данные — вы появитесь в списке коллег для всего отдела.';
    closeBtn.classList.add('hidden'); cancelBtn.classList.add('hidden');
  } else {
    title.innerHTML='<i data-lucide="user-plus"></i> Добавить сотрудника';
    intro.textContent='Добавьте нового сотрудника в систему. Он появится в общем списке коллег.';
    closeBtn.classList.remove('hidden'); cancelBtn.classList.remove('hidden');
  }
  ['regLast','regFirst','regPosition','regBirth','regHireDate','regPhone','regEmail'].forEach(id=>document.getElementById(id).value='');
  modal.classList.remove('hidden');
  lucide.createIcons();
}
function closeRegisterModal(){
  const modal=document.getElementById('registerModal');
  if(modal.dataset.mandatory==='1') return; // нельзя закрыть обязательную регистрацию
  modal.classList.add('hidden');
}

async function submitRegister(){
  const last=document.getElementById('regLast').value.trim();
  const first=document.getElementById('regFirst').value.trim();
  const position=document.getElementById('regPosition').value.trim();
  const birth=document.getElementById('regBirth').value;
  const hireDate=document.getElementById('regHireDate').value;
  const phone=document.getElementById('regPhone').value.trim();
  const email=document.getElementById('regEmail').value.trim();

  if(!last||!first||!position||!birth||!hireDate||!phone||!email){
    showToast('Заполните все обязательные поля','error'); return;
  }

  const modal=document.getElementById('registerModal');
  const isMandatory=modal.dataset.mandatory==='1';

  const employee=await EmployeesApi.create({lastName:last,firstName:first,position,birthDate:birth,hireDate,phone,email});
  APP.employees.push(employee);

  if(isMandatory){
    APP.currentUserId=employee.id;
    localStorage.setItem('rsdv_current_user_id', employee.id);
    modal.classList.add('hidden');
    await bootApp();
    showToast(`Добро пожаловать, ${first}!`,'success');
  } else {
    modal.classList.add('hidden');
    renderColleaguesList();
    showToast(`Сотрудник ${last} ${first} зарегистрирован`,'success');
  }
}

function getCurrentEmployee(){ return APP.employees.find(e=>e.id===APP.currentUserId) || null; }
function getEmployeeById(id){ return APP.employees.find(e=>e.id===id) || null; }

/* ═══════════════════════════════════════
   9. АККАУНТ — профиль
   ═══════════════════════════════════════ */
function refreshProfileView(){
  const u=getCurrentEmployee(); if(!u) return;
  const age=calcAge(u.birthDate);
  document.getElementById('pv-name').textContent=employeeFullName(u);
  document.getElementById('pv-position').textContent=u.position;
  document.getElementById('pv-birth').textContent=`${fmtDate(u.birthDate)} · ${age} ${ageWord(age)}`;
  document.getElementById('pv-phone').textContent=u.phone;
  document.getElementById('pv-email').textContent=u.email;
  document.getElementById('pv-since').textContent=`В штате с ${fmtDate(u.hireDate,{day:'numeric',month:'short',year:'numeric'})}`;
  document.getElementById('navUserName').textContent=employeeFullName(u);
  document.getElementById('navUserRole').textContent=u.position;
  const ini=getInitials(employeeFullName(u));
  document.getElementById('profileInitials').textContent=ini;
  document.getElementById('navAvatarDisplay').textContent=ini;
  if(u.photo){
    document.getElementById('profilePhotoImg').src=u.photo;
    document.getElementById('profilePhotoImg').style.display='block';
    document.getElementById('profileInitials').style.display='none';
  }
}

function toggleProfileEdit(on){
  document.getElementById('profileViewMode').classList.toggle('hidden',on);
  document.getElementById('profileEditMode').classList.toggle('hidden',!on);
  if(on){
    const u=getCurrentEmployee(); if(!u) return;
    document.getElementById('pe-name').value=employeeFullName(u);
    document.getElementById('pe-position').value=u.position;
    document.getElementById('pe-birth').value=u.birthDate;
    document.getElementById('pe-phone').value=u.phone;
    document.getElementById('pe-email').value=u.email;
  }
}

async function saveProfile(){
  const u=getCurrentEmployee(); if(!u) return;
  const fullNameVal=document.getElementById('pe-name').value.trim();
  const [firstName,...rest]=fullNameVal.split(' ');
  const lastName=rest.join(' ')||u.lastName;
  const patch={
    firstName: firstName||u.firstName, lastName,
    position: document.getElementById('pe-position').value.trim()||u.position,
    birthDate: document.getElementById('pe-birth').value||u.birthDate,
    phone: document.getElementById('pe-phone').value.trim()||u.phone,
    email: document.getElementById('pe-email').value.trim()||u.email,
  };
  await EmployeesApi.update(u.id,patch);
  Object.assign(u,patch);
  refreshProfileView();
  toggleProfileEdit(false);
  showToast('Профиль сохранён','success');
}

function uploadProfilePhoto(e){
  const file=e.target.files[0]; if(!file) return;
  const reader=new FileReader();
  reader.onload=async ev=>{
    const img=document.getElementById('profilePhotoImg'), ini=document.getElementById('profileInitials');
    img.src=ev.target.result; img.style.display='block'; ini.style.display='none';
    const u=getCurrentEmployee(); if(u){ u.photo=ev.target.result; await EmployeesApi.update(u.id,{photo:u.photo}); }
  };
  reader.readAsDataURL(file);
}

function renderAccountCharts(){
  const u=getCurrentEmployee(); if(!u) return;
  const quads=[{k:'q1',label:'Q1',color:'#ef4444'},{k:'q2',label:'Q2',color:'#3b82f6'},{k:'q3',label:'Q3',color:'#eab308'},{k:'q4',label:'Q4',color:'#22c55e'}];
  const myTasks=APP.tasks.filter(t=>(t.assignees||[]).includes(u.id));
  let totalDone=0,totalAll=myTasks.length;
  const perQuad={};
  quads.forEach(({k})=>{
    const qt=myTasks.filter(t=>t.quad===k);
    const done=qt.filter(t=>t.status==='done').length;
    perQuad[k]={done,total:qt.length};
    totalDone+=done;
  });
  const pct=totalAll>0?Math.round(totalDone/totalAll*100):0;
  const r=48,circ=2*Math.PI*r,offset=circ*(1-pct/100);
  const donut=document.getElementById('donutChart');
  if(donut) donut.innerHTML=`<svg viewBox="0 0 110 110" width="100" height="100">
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--border)" stroke-width="11"/>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--cobalt)" stroke-width="11"
      stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
      stroke-linecap="round" transform="rotate(-90 55 55)" style="transition:stroke-dashoffset 1s ease"/>
    <text x="55" y="59" text-anchor="middle" font-size="18" font-weight="800" fill="currentColor">${pct}%</text>
  </svg>`;
  const bars=document.getElementById('taskBars');
  if(bars) bars.innerHTML=quads.map(({k,label,color})=>{
    const {done,total}=perQuad[k]; const p=total>0?Math.round(done/total*100):0;
    return `<div class="bar-item"><span class="bar-label" style="color:${color}">${label}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${p}%;background:${color}"></div></div>
      <span class="bar-pct">${done}/${total}</span></div>`;
  }).join('');
}

/* ═══════════════════════════════════════
   10. КОЛЛЕГИ + ЧАТ
   ═══════════════════════════════════════ */
function renderColleaguesList(){
  const grid=document.getElementById('colleaguesGrid'); if(!grid) return;
  const others=APP.employees;
  if(others.length<=1){
    grid.innerHTML='<p class="empty-colleagues">Пока нет других сотрудников.<br>Нажмите «Добавить сотрудника» выше.</p>';
    return;
  }
  grid.innerHTML=others.map(e=>{
    const isMe=e.id===APP.currentUserId;
    return `<div class="colleague-card${APP.activeChatUserId===e.id?' active':''}" onclick="${isMe?'':`openChat('${escA(e.id)}')`}" style="${isMe?'cursor:default;opacity:.7':''}">
      <div class="col-avatar">${getInitials(employeeFullName(e))}</div>
      <div class="col-info">
        <div class="col-name">${esc(employeeFullName(e))}</div>
        <div class="col-position">${esc(e.position)}</div>
      </div>
      ${isMe?'<span class="col-you-tag">Это вы</span>':''}
    </div>`;
  }).join('');
}

async function openChat(employeeId){
  APP.activeChatUserId=employeeId;
  renderColleaguesList();
  const emp=getEmployeeById(employeeId); if(!emp) return;
  const header=document.getElementById('chatHeader');
  header.classList.add('has-active');
  header.innerHTML=`<i data-lucide="message-circle"></i><span>${esc(employeeFullName(emp))} · ${esc(emp.position)}</span>`;
  document.getElementById('chatInputRow').classList.remove('hidden');
  lucide.createIcons();
  await renderChatMessages();
  clearInterval(APP.chatPollTimer);
  APP.chatPollTimer=setInterval(renderChatMessages,4000); // простой поллинг для "живого" чата
}

function chatPairKey(a,b){ return [a,b].sort().join('__'); }

async function renderChatMessages(){
  if(!APP.activeChatUserId) return;
  const container=document.getElementById('chatMessages'); if(!container) return;
  const all=await MessagesApi.list();
  all.forEach(m=>{ m.fromId=String(m.fromId); m.toId=String(m.toId); });
  const pair=chatPairKey(APP.currentUserId,APP.activeChatUserId);
  const msgs=all.filter(m=>chatPairKey(m.fromId,m.toId)===pair).sort((a,b)=>(a.ts||0)-(b.ts||0));
  if(!msgs.length){ container.innerHTML='<div class="chat-empty">Сообщений пока нет. Напишите первым!</div>'; return; }
  container.innerHTML=msgs.map(m=>{
    const mine=m.fromId===APP.currentUserId;
    return `<div class="msg-bubble ${mine?'mine':'theirs'}">${esc(m.text)}<div class="msg-time">${m.time||''}</div></div>`;
  }).join('');
  container.scrollTop=container.scrollHeight;
}

async function sendChatMessage(e){
  e.preventDefault();
  if(!APP.activeChatUserId) return;
  const input=document.getElementById('chatInput');
  const text=input.value.trim(); if(!text) return;
  const now=new Date();
  await MessagesApi.create({
    fromId:APP.currentUserId, toId:APP.activeChatUserId, text,
    time:`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`,
    ts:now.getTime(),
  });
  input.value='';
  await renderChatMessages();
}

/* ═══════════════════════════════════════
   11. СТЕЛЛАЖ (только ряд А имеет отрицательные полки)
   ═══════════════════════════════════════ */
function generateBookStyle(){
  return { color:BOOK_COLORS[Math.floor(Math.random()*BOOK_COLORS.length)],
    height:Math.floor(Math.random()*35+60)+'%', width:Math.floor(Math.random()*9+10)+'px' };
}

const RACK_COLLECTION = 'rack_books';

function toShelfBook(src, id) {
  return {
    id: String(id), title: src.title, author: src.author,
    inventoryNumber: src.inventoryNumber, bbk: src.bbk,
    style: src.style || generateBookStyle(), createdAt: src.createdAt || 0,
  };
}

function placeBook(data, code, book) {
  if (!data[code]) data[code] = { status: 'occupied', books: [] };
  data[code].status = 'occupied';
  data[code].books.push(book);
}

async function loadShelfFromDb() {
  const fb = fbCtx();
  if (fb) {
    try {
      const snap = await fb.api.getDocs(fb.api.collection(fb.db, RACK_COLLECTION));
      const rows = snap.docs
        .map(d => ({ code: d.data().shelf_code, book: toShelfBook(d.data(), d.id) }))
        .filter(r => r.code)
        .sort((a, b) => a.book.createdAt - b.book.createdAt);
      const data = {};
      rows.forEach(r => placeBook(data, r.code, r.book));
      const cached = LocalDB.get('rsdv_shelf', {});
      Object.keys(cached).forEach(code => (cached[code].books || [])
        .filter(b => String(b.id).startsWith('local_'))
        .forEach(b => placeBook(data, code, b)));
      STATE.shelfDbData = data;
      LocalDB.set('rsdv_shelf', data);
      renderShelfMatrix();
      return;
    } catch (e) { console.warn('Firestore load ' + RACK_COLLECTION, e); }
  }
  notifyOffline();
  STATE.shelfDbData = LocalDB.get('rsdv_shelf', {});
  renderShelfMatrix();
}

async function saveBookToDb() {
  const code = document.getElementById('modalCellCode').value;
  const title = document.getElementById('bookTitleInput').value.trim();
  const author = document.getElementById('bookAuthorInput').value.trim();
  const inv = document.getElementById('inventoryNumberInput').value.trim();
  const bbk = document.getElementById('bbkCodeInput').value.trim();
  if (!code || !title || !author || !inv || !bbk) { showToast('Заполните все поля', 'error'); return; }
  const payload = { shelf_code: code, title, author, inventoryNumber: inv, bbk, style: generateBookStyle(), createdAt: Date.now() };
  let id = null;
  const fb = fbCtx();
  if (fb) {
    try {
      const ref = await fb.api.addDoc(fb.api.collection(fb.db, RACK_COLLECTION), payload);
      id = ref.id;
    } catch (e) { console.warn('Firestore add ' + RACK_COLLECTION, e); }
  }
  if (!id) { notifyOffline(); id = 'local_' + Date.now(); }
  placeBook(STATE.shelfDbData, code, toShelfBook(payload, id));
  LocalDB.set('rsdv_shelf', STATE.shelfDbData);
  renderShelfMatrix();
  ['bookTitleInput', 'bookAuthorInput', 'inventoryNumberInput', 'bbkCodeInput'].forEach(f => document.getElementById(f).value = '');
  openShelfPanel(code);
  showToast('Книга «' + title + '» добавлена на полку ' + code, 'success');
}

async function removeBook(code, id) {
  if (!confirm('Изъять книгу с полки?')) return;
  if (!String(id).startsWith('local_')) {
    const fb = fbCtx();
    if (fb) {
      try { await fb.api.deleteDoc(fb.api.doc(fb.db, RACK_COLLECTION, String(id))); }
      catch (e) { console.warn('Firestore delete ' + RACK_COLLECTION, e); notifyOffline(); }
    } else { notifyOffline(); }
  }
  const data = STATE.shelfDbData;
  if (data[code]) {
    data[code].books = data[code].books.filter(b => String(b.id) !== String(id));
    if (!data[code].books.length) delete data[code];
  }
  LocalDB.set('rsdv_shelf', data);
  renderShelfMatrix();
  openShelfPanel(code);
  showToast('Книга изъята', 'success');
}

function renderShelfMatrix(kw=''){
  const grid=document.getElementById('shelfMatrix'); if(!grid) return;
  grid.innerHTML='';
  const q=kw.toLowerCase().trim();
  SHELF_ROWS.forEach(row=>{
    SHELF_COLS.forEach(col=>{
      const code=`${row}${col}`;
      const cell=document.createElement('div');
      // Отрицательные полки — только у ряда А
      const isNegativeOutsideA = (col<0 && row!=='А');
      if(MISSING_SHELVES.has(code) || isNegativeOutsideA){ cell.className='cell-box missing-shelf'; grid.appendChild(cell); return; }
      const data=STATE.shelfDbData[code]||{status:'empty',books:[]};
      const books=Array.isArray(data.books)?data.books:[];
      const has=books.length>0;
      let match=false;
      if(q&&has) match=books.some(b=>[b.title,b.author,b.inventoryNumber,b.bbk].some(v=>(v||'').toLowerCase().includes(q)));
      cell.className=`cell-box ${has?'occupied':'empty'}`;
      if(q) cell.classList.add(match?'gold-glow':'search-dim');
      if(has){
        const spines=books.map(b=>{ const s=b.style||generateBookStyle();
          return `<div class="book-spine" style="background:${s.color};height:${s.height};width:${s.width}" title="${esc(b.title)}"></div>`; }).join('');
        cell.innerHTML=`<span class="cell-code">${code}</span><div class="shelf-books-container">${spines}</div><div class="shelf-board-strip"></div>`;
      } else {
        cell.innerHTML=`<span class="cell-code">${code}</span><span class="cell-action">+ Положить</span>`;
      }
      cell.addEventListener('click',()=>openShelfPanel(code));
      grid.appendChild(cell);
    });
  });
}

function openShelfPanel(code){
  STATE.currentShelf=code;
  document.getElementById('selectedShelfCode').textContent=code;
  document.getElementById('modalCellCode').value=code;
  document.getElementById('shelfSelectedInfo').classList.add('hidden');
  document.getElementById('shelfAddForm').classList.remove('hidden');
  renderPanelBooks(code);
}

function renderPanelBooks(code){
  const panel=document.getElementById('shelfBooksOnPanel'); if(!panel) return;
  const books=(STATE.shelfDbData[code]?.books)||[];
  if(!books.length){ panel.innerHTML='<p style="color:var(--muted);font-size:.82rem">Полка пуста</p>'; return; }
  panel.innerHTML=books.map(b=>`<div class="panel-book-item">
    <div class="panel-book-title">${esc(b.title)}</div>
    <div class="panel-book-author">${esc(b.author)} · Инв: ${esc(b.inventoryNumber)}</div>
    <button class="btn-remove-small" onclick="removeBook('${escA(code)}','${escA(b.id)}')">✕ Изъять</button>
  </div>`).join('');
}

function filterShelfMatrix(){
  const inp=document.getElementById('shelfSearchInput'), btn=document.getElementById('searchClearBtn');
  if(!inp) return;
  btn.classList.toggle('hidden',!inp.value);
  renderShelfMatrix(inp.value);
}
function clearSearch(){
  const inp=document.getElementById('shelfSearchInput');
  if(inp){ inp.value=''; inp.focus(); }
  document.getElementById('searchClearBtn')?.classList.add('hidden');
  renderShelfMatrix('');
}
function closeBookModal(){ document.getElementById('bookModal')?.classList.add('hidden'); }

/* ═══════════════════════════════════════
   12. ДАШБОРД — матрица и напоминания
   ═══════════════════════════════════════ */
function updateDashboardMatrix(){
  const u=getCurrentEmployee(); if(!u) return;
  const myTasks=APP.tasks.filter(t=>(t.assignees||[]).includes(u.id));
  ['q1','q2','q3','q4'].forEach(q=>{
    const el=document.getElementById('cnt-'+q); if(!el) return;
    const tasks=myTasks.filter(t=>t.quad===q);
    const done=tasks.filter(t=>t.status==='done').length;
    el.textContent=`${done}/${tasks.length} выполнено`;
  });
  const urgent=myTasks.filter(t=>t.status!=='done').length;
  const badge=document.getElementById('tasksBadge');
  if(badge){ badge.textContent=urgent>0?urgent:''; badge.style.display=urgent>0?'':'none'; }
  const dot=document.getElementById('notifDot'); if(dot) dot.classList.toggle('on',urgent>0);
}

function checkReminders(){
  const banner=document.getElementById('reminderBanner'); if(!banner) return;
  const items=[];
  APP.readers.forEach(r=>{
    if(!r.birthDate) return;
    const b=new Date(r.birthDate+'T00:00:00');
    const thisYear=new Date(TODAY.getFullYear(),b.getMonth(),b.getDate());
    const diff=Math.ceil((thisYear-TODAY)/864e5);
    if(diff>=0&&diff<=3) items.push(`🎂 День рождения: ${r.first} ${r.last} (${diff===0?'сегодня':diff+' дн.'})`);
  });
  APP.readers.forEach(r=>(r.books||[]).forEach(b=>{
    const d=daysUntil(b.due);
    if(d<=1) items.push(`📚 Вернуть книгу: «${b.title}» — ${r.first} ${r.last} (${d<=0?'просрочено!':'завтра'})`);
  }));
  if(items.length){
    banner.classList.remove('hidden');
    banner.innerHTML='<strong>⚠ Напоминания:</strong> '+items.map(i=>`<span class="reminder-item">${i}</span>`).join('');
  } else banner.classList.add('hidden');
}

function filterTasksByQuad(q){
  STATE.activeTaskFilter=STATE.activeTaskFilter===q?null:q;
  renderTasksList();
  switchScreen('tasks-screen');
}

/* ═══════════════════════════════════════
   13. ЗАДАЧИ
   ═══════════════════════════════════════ */
async function loadTasks(){
  APP.tasks = await TasksApi.list();
  APP.tasks.forEach(t=>{ t.id=String(t.id); t.assignees=(t.assignees||[]).map(String); if(t.creator!=null) t.creator=String(t.creator); });
}

function renderTasksList(){
  const pList=document.getElementById('personalTasks'), sList=document.getElementById('sharedTasks');
  if(!pList||!sList) return;
  const filter=STATE.activeTaskFilter;
  const tasks=filter?APP.tasks.filter(t=>t.quad===filter):APP.tasks;
  pList.innerHTML=tasks.filter(t=>t.type==='personal').map(taskCard).join('')||'<p class="empty-msg" style="padding:10px 12px">Нет задач</p>';
  sList.innerHTML=tasks.filter(t=>t.type==='shared').map(taskCard).join('')||'<p class="empty-msg" style="padding:10px 12px">Нет задач</p>';
  updateDashboardMatrix();
}

function taskCard(t){
  const d=daysUntil(t.due);
  return `<div class="task-card${STATE.selectedTaskId===t.id?' active':''}" onclick="openTask('${escA(t.id)}')">
    <div class="tc-title">${esc(t.title)}</div>
    <div class="tc-meta"><span class="tc-quad" style="background:${quadColor(t.quad)}"></span><span>${t.quad.toUpperCase()}</span>${deadlineLabel(d)}</div>
  </div>`;
}

function openTask(id){
  STATE.selectedTaskId=id; renderTasksList();
  const t=APP.tasks.find(x=>x.id===id); if(!t) return;
  const panel=document.getElementById('taskDetailContent'), empty=document.getElementById('taskEmptyState');
  panel.classList.remove('hidden'); empty.classList.add('hidden');
  const d=daysUntil(t.due);
  const color=d<0||d<=2?'var(--red)':d<=7?'var(--amber)':'var(--green)';
  panel.innerHTML=`
    <div class="task-detail-header">
      <div class="task-detail-title">${esc(t.title)}</div>
      <select class="task-status-select" onchange="changeTaskStatus('${escA(id)}',this.value)" title="Статус задачи">
        <option value="not-started"${t.status==='not-started'?' selected':''}>Не начата</option>
        <option value="in-progress"${t.status==='in-progress'?' selected':''}>В работе</option>
        <option value="done"${t.status==='done'?' selected':''}>Завершена</option>
      </select>
    </div>
    <div class="task-meta-grid">
      <div class="tm-item"><label>Квадрант</label><span style="color:${quadColor(t.quad)};font-weight:800">${t.quad.toUpperCase()}</span></div>
      <div class="tm-item"><label>Тип</label><span>${t.type==='personal'?'Личная':'Общая'}</span></div>
      <div class="tm-item"><label>Дата создания</label><span>${fmtDate(t.created,{day:'numeric',month:'short'})}</span></div>
      <div class="tm-item"><label>Дедлайн</label><span>${fmtDate(t.due,{day:'numeric',month:'long'})}</span></div>
      <div class="tm-item" style="grid-column:1/-1"><label>До дедлайна</label>
        <span class="task-countdown" style="color:${color}">${d<0?'Просрочено на '+Math.abs(d)+' дн.':d===0?'Сегодня!':d+' дней'}</span></div>
    </div>
    <div class="task-desc-block">${esc(t.desc)||'<span style="color:var(--muted)">Описание не добавлено</span>'}</div>
    <div style="margin-bottom:8px;font-size:.78rem;font-weight:700;color:var(--muted)">Исполнители</div>
    <div class="task-assignees-row">${(t.assignees||[]).map(aid=>{const e=getEmployeeById(aid);return `<span class="assignee-chip">${esc(e?employeeFullName(e):'—')}</span>`;}).join('')}</div>
    <div style="margin-top:14px"><button class="btn-cancel" onclick="deleteTask('${escA(id)}')" style="color:var(--red);border-color:var(--red)"><i data-lucide="trash-2" style="width:14px;height:14px"></i> Удалить</button></div>`;
  lucide.createIcons();
}

async function changeTaskStatus(id,status){
  const t=APP.tasks.find(x=>x.id===id); if(!t) return;
  t.status=status; await TasksApi.update(id,{status});
  updateDashboardMatrix(); renderAccountCharts();
  showToast(`Статус обновлён: ${statusLabel(status)}`,'success');
}

async function deleteTask(id){
  if(!confirm('Удалить задачу?')) return;
  await TasksApi.remove(id);
  APP.tasks=APP.tasks.filter(t=>t.id!==id);
  STATE.selectedTaskId=null;
  document.getElementById('taskDetailContent').classList.add('hidden');
  document.getElementById('taskEmptyState').classList.remove('hidden');
  renderTasksList();
  showToast('Задача удалена','info');
}

function toggleSection(id){
  const el=document.getElementById(id), chv=document.getElementById('chv-'+id); if(!el) return;
  const open=el.style.display!=='none';
  el.style.display=open?'none':'flex';
  chv?.classList.toggle('open',!open);
}

function openAddTaskModal(){
  const box=document.getElementById('assigneeCheckboxes');
  box.innerHTML=APP.employees.map(p=>`<label class="assignee-chk"><input type="checkbox" value="${p.id}"${p.id===APP.currentUserId?' checked':''}> ${esc(employeeFullName(p))}</label>`).join('');
  document.getElementById('tCreated').value=new Date().toISOString().split('T')[0];
  document.getElementById('addTaskModal').classList.remove('hidden');
  lucide.createIcons();
}
function closeAddTaskModal(e){ if(!e||e.target===document.getElementById('addTaskModal')) document.getElementById('addTaskModal').classList.add('hidden'); }

async function saveTask(){
  const title=document.getElementById('tTitle').value.trim();
  if(!title){ showToast('Введите название задачи','error'); return; }
  const due=document.getElementById('tDue').value;
  if(!due){ showToast('Укажите дедлайн','error'); return; }
  const assignees=[...document.querySelectorAll('#assigneeCheckboxes input:checked')].map(c=>c.value);
  const task=await TasksApi.create({
    title, desc:document.getElementById('tDesc').value.trim(),
    quad:document.getElementById('tQuad').value, type:document.getElementById('tType').value,
    status:'not-started', creator:APP.currentUserId, assignees,
    created:document.getElementById('tCreated').value, due,
  });
  APP.tasks.push(task);
  renderTasksList(); closeAddTaskModal();
  showToast(`Задача «${title}» создана`,'success');
}

/* ═══════════════════════════════════════
   14. КАЛЕНДАРЬ
   ═══════════════════════════════════════ */
async function loadEvents(){ APP.events = await EventsApi.list(); APP.events.forEach(e=>e.id=String(e.id)); }

function initCalendarDate(){ const n=new Date(); STATE.calYear=n.getFullYear(); STATE.calMonth=n.getMonth(); }
function changeMonth(dir){
  STATE.calMonth+=dir;
  if(STATE.calMonth>11){STATE.calMonth=0;STATE.calYear++;}
  if(STATE.calMonth<0){STATE.calMonth=11;STATE.calYear--;}
  renderCalendar();
}
function goToday(){ initCalendarDate(); renderCalendar(); }

function renderCalendar(){
  const {calYear:y,calMonth:m}=STATE;
  const monthNames=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const dayNames=['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];
  document.getElementById('calMonthTitle').textContent=`${monthNames[m]} ${y}`;
  const now=new Date();
  const todStr=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const todLabel=`${dayNames[now.getDay()].charAt(0).toUpperCase()+dayNames[now.getDay()].slice(1)}, ${now.getDate()} ${monthNames[now.getMonth()].toLowerCase()} ${now.getFullYear()}`;
  document.getElementById('calTodayLabel').textContent=todLabel;

  const firstDay=new Date(y,m,1);
  let startDow=firstDay.getDay(); startDow=startDow===0?6:startDow-1;
  const daysInMonth=new Date(y,m+1,0).getDate();
  const prevDays=new Date(y,m,0).getDate();

  const eventsForDay={};
  APP.events.forEach(ev=>{
    getEventDatesInMonth(ev,y,m).forEach(d=>{ (eventsForDay[d]=eventsForDay[d]||[]).push(ev); });
  });

  const grid=document.getElementById('calGrid'); if(!grid) return;
  grid.innerHTML='';
  for(let i=startDow-1;i>=0;i--) grid.appendChild(makeCalDayCell(y,m-1,prevDays-i,eventsForDay,true,todStr));
  for(let d=1;d<=daysInMonth;d++) grid.appendChild(makeCalDayCell(y,m,d,eventsForDay,false,todStr));
  const total=startDow+daysInMonth, rows=Math.ceil(total/7);
  let next=1;
  for(let i=total;i<rows*7;i++) grid.appendChild(makeCalDayCell(y,m+1,next++,eventsForDay,true,todStr));

  const evDate=document.getElementById('evDate');
  if(evDate&&!evDate.value) evDate.value=todStr;
  const u=getCurrentEmployee();
  if(u) document.getElementById('evAuthor').value=employeeFullName(u);
}

function makeCalDayCell(y,m,d,eventsForDay,other,todStr){
  const nm=((m%12)+12)%12, ny=m<0?y-1:m>11?y+1:y;
  const key=`${ny}-${String(nm+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const isToday=key===todStr;
  const cell=document.createElement('div');
  cell.className=`cal-day${other?' other-month':''}${isToday?' today':''}`;
  cell.dataset.date=key;
  const evs=eventsForDay[key]||[];
  cell.innerHTML=`<div class="cal-day-num">${d}</div>`+
    evs.slice(0,3).map(ev=>`<div class="cal-event-pill" data-event-id="${escA(ev.id)}" style="background:${ev.bgColor};color:${ev.textColor}">${esc(ev.title)}</div>`).join('')+
    (evs.length>3?`<div style="font-size:.6rem;color:var(--muted)">+${evs.length-3} ещё</div>`:'');

  // Клик по дню — подставить дату в форму
  cell.addEventListener('click',()=>{
    document.getElementById('evDate').value=key;
    document.querySelectorAll('.cal-day').forEach(c=>c.style.outline='none');
    cell.style.outline='2px solid var(--cobalt)';
  });
  // Клик по конкретному мероприятию — открыть модалку просмотра (ИСПРАВЛЕНО)
  cell.querySelectorAll('.cal-event-pill').forEach(pill=>{
    pill.addEventListener('click', ev=>{
      ev.stopPropagation();
      openEventViewModal(pill.dataset.eventId);
    });
  });
  return cell;
}

function getEventDatesInMonth(ev,y,m){
  const dates=[]; const daysInMonth=new Date(y,m+1,0).getDate();
  const recur=ev.recur||'none';
  if(recur==='none'){
    const [ey,em]=ev.date.split('-').map(Number);
    if(ey===y&&em===m+1) dates.push(ev.date);
  } else if(recur==='daily'){
    for(let d=1;d<=daysInMonth;d++) dates.push(`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`);
  } else if(recur.startsWith('w')){
    const targetDow=parseInt(recur.slice(1));
    for(let d=1;d<=daysInMonth;d++){
      const date=new Date(y,m,d); const dow=date.getDay()===0?7:date.getDay();
      if(dow===targetDow) dates.push(`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`);
    }
  } else if(recur==='monthly'){
    const day=ev.date.split('-')[2];
    if(+day<=daysInMonth) dates.push(`${y}-${String(m+1).padStart(2,'0')}-${day}`);
  }
  return dates;
}

function addEventLink(){
  const list=document.getElementById('evLinksList'); const i=++eventLinkCounter;
  const row=document.createElement('div'); row.className='ev-link-row'; row.id='elink-'+i;
  row.innerHTML=`<input class="field-input" type="url" placeholder="https://zoom.us/…"><button type="button" class="btn-rm-link" onclick="document.getElementById('elink-${i}').remove()">✕</button>`;
  list.appendChild(row);
}

async function saveCalendarEvent(){
  const title=document.getElementById('evTitle').value.trim();
  if(!title){ showToast('Введите название мероприятия','error'); return; }
  const date=document.getElementById('evDate').value;
  if(!date){ showToast('Выберите дату','error'); return; }
  const links=[...document.querySelectorAll('#evLinksList input')].map(i=>i.value.trim()).filter(Boolean);
  const u=getCurrentEmployee();
  const ev=await EventsApi.create({
    title, date,
    timeStart:document.getElementById('evStart').value,
    timeEnd:document.getElementById('evEnd').value,
    recur:document.getElementById('evRecur').value,
    participants:+document.getElementById('evParticipants').value||0,
    links, desc:document.getElementById('evDesc').value.trim(),
    bgColor:document.getElementById('evBgColor').value,
    textColor:document.getElementById('evTextColor').value,
    creator: u?employeeFullName(u):'—',
    notifyDays:+document.getElementById('evNotifyDays').value||1,
  });
  APP.events.push(ev);
  renderCalendar();
  document.getElementById('evTitle').value='';
  document.getElementById('evLinksList').innerHTML='';
  document.getElementById('evDesc').value='';
  showToast(`Мероприятие «${title}» добавлено`,'success');
}

/** Модалка просмотра мероприятия — исправленный клик по событию в календаре */
function openEventViewModal(eventId){
  const ev=APP.events.find(e=>e.id===eventId); if(!ev) return;
  document.getElementById('evViewTitle').textContent=ev.title;
  const recurLabels={none:'Не повторяется',daily:'Каждый день',monthly:'Каждый месяц',
    w1:'Каждый понедельник',w2:'Каждый вторник',w3:'Каждую среду',w4:'Каждый четверг',w5:'Каждую пятницу',w6:'Каждую субботу',w7:'Каждое воскресенье'};
  document.getElementById('evViewBadge').textContent=recurLabels[ev.recur]||'Мероприятие';
  const body=document.getElementById('evViewBody');
  body.innerHTML=`
    <div class="ev-view-color-strip" style="background:${ev.bgColor}"></div>
    <div class="ev-view-row"><i data-lucide="calendar"></i>${fmtDate(ev.date,{day:'numeric',month:'long',year:'numeric'})} · ${esc(ev.timeStart)}–${esc(ev.timeEnd)}</div>
    <div class="ev-view-row"><i data-lucide="repeat"></i>${recurLabels[ev.recur]||'—'}</div>
    <div class="ev-view-row"><i data-lucide="users"></i>${ev.participants||0} участников</div>
    ${ev.links&&ev.links.length?`<div class="ev-view-row"><i data-lucide="link"></i><div class="ev-view-links">${ev.links.map(l=>`<a href="${esc(l)}" target="_blank" rel="noopener">${esc(l)}</a>`).join('')}</div></div>`:''}
    ${ev.desc?`<div class="ev-view-desc">${esc(ev.desc)}</div>`:''}
    <div class="ev-view-row"><i data-lucide="user"></i>Добавил: ${esc(ev.creator)}</div>
    <div class="ev-view-row"><i data-lucide="bell"></i>Уведомление за ${ev.notifyDays||1} дн.</div>`;
  document.getElementById('evDeleteBtn').onclick=()=>deleteEvent(ev.id);
  document.getElementById('eventViewModal').classList.remove('hidden');
  lucide.createIcons();
}
function closeEventViewModal(){ document.getElementById('eventViewModal').classList.add('hidden'); }

async function deleteEvent(id){
  if(!confirm('Удалить мероприятие?')) return;
  await EventsApi.remove(id);
  APP.events=APP.events.filter(e=>e.id!==id);
  closeEventViewModal();
  renderCalendar();
  showToast('Мероприятие удалено','info');
}

/* ═══════════════════════════════════════
   15. ЧИТАТЕЛИ
   ═══════════════════════════════════════ */
async function loadReaders(){
  APP.readers = await ReadersApi.list();
  APP.readers.forEach(r=>{ r.id=String(r.id); (r.books||[]).forEach(b=>{ if(b.id!=null) b.id=String(b.id); }); });
}

function filterReaders(){ renderReadersGrid(document.getElementById('readersSearchInput').value.trim().toLowerCase()); }

function renderReadersGrid(q=''){
  const grid=document.getElementById('readersGrid'); if(!grid) return;
  const filtered=q?APP.readers.filter(r=>{
    const s=fullName(r)+(r.phone||'')+(r.email||'')+(r.books||[]).map(b=>b.title+b.author).join(' ');
    return s.toLowerCase().includes(q);
  }):APP.readers;

  if(!filtered.length){
    grid.innerHTML=`<p class="empty-msg" style="padding:20px;color:var(--muted)">${q?'Читателей не найдено':'Пока нет читателей. Нажмите «Новый читатель», чтобы добавить первого.'}</p>`;
    return;
  }
  grid.innerHTML=filtered.map(r=>{
    const age=calcAge(r.birthDate);
    let hasBday=false;
    if(r.birthDate){
      const b=new Date(r.birthDate+'T00:00:00');
      const thisYearBday=new Date(new Date().getFullYear(),b.getMonth(),b.getDate());
      const bdDays=Math.ceil((thisYearBday-TODAY)/864e5);
      hasBday=bdDays>=0&&bdDays<=3;
    }
    const books=r.books||[];
    const overdue=books.some(bk=>daysUntil(bk.due)<0);
    const tags=[];
    if(books.length) tags.push(`<span class="rc-tag${overdue?' overdue':''}">📚 ${books.length} кн.</span>`);
    if((r.clubs||[]).length) tags.push(`<span class="rc-tag">🎯 ${r.clubs.length} клуб</span>`);
    return `<div class="reader-card" onclick="openReaderModal('${escA(r.id)}')">
      ${hasBday?'<span class="birthday-flag">🎂</span>':''}
      <div class="rc-photo">${getInitials(fullName(r))}</div>
      <div class="rc-name">${esc(fullName(r))}</div>
      <div class="rc-age">${r.birthDate?age+' '+ageWord(age)+' · '+fmtDate(r.birthDate,{day:'numeric',month:'short'}):'—'}</div>
      <div class="rc-tags">${tags.join('')}</div>
    </div>`;
  }).join('');
}

function openReaderModal(id){
  const r=APP.readers.find(x=>x.id===id); if(!r) return;
  const age=calcAge(r.birthDate);
  document.getElementById('readerModalTitle').textContent=fullName(r);
  document.getElementById('readerModalBadge').textContent=r.birthDate?`Читатель · ${age} ${ageWord(age)}`:'Читатель';
  const books=r.books||[];
  document.getElementById('readerModalBody').innerHTML=`
    <div class="reader-modal-body">
      <div class="reader-modal-section">
        <div class="rms-title">Контакты</div>
        <div class="rms-row"><i data-lucide="cake"></i>${r.birthDate?fmtDate(r.birthDate):'—'}</div>
        <div class="rms-row"><i data-lucide="phone"></i>${esc(r.phone)||'—'}</div>
        <div class="rms-row"><i data-lucide="mail"></i>${esc(r.email)||'—'}</div>
        <div class="rms-row"><i data-lucide="map-pin"></i>${esc(r.address)||'—'}</div>
      </div>
      <div class="reader-modal-section">
        <div class="rms-title">Активность</div>
        <div class="rms-row"><i data-lucide="award"></i>${(r.clubs||[]).length?esc(r.clubs.join(', ')):'Нет клубов'}</div>
        <div class="rms-row"><i data-lucide="calendar-check"></i>${(r.events||[]).length?esc(r.events.join(', ')):'Мероприятий нет'}</div>
      </div>
      <div class="reader-books-list">
        <div class="rms-title">Книги на руках (${books.length})</div>
        ${!books.length?'<p style="color:var(--muted);font-size:.85rem">Нет книг на руках</p>':
          books.map(bk=>{ const d=daysUntil(bk.due);
            return `<div class="reader-book-card${d<0?' overdue':''}">
              <div style="font-weight:700;font-size:.9rem">${esc(bk.title)}</div>
              <div style="font-size:.78rem;color:var(--muted)">${esc(bk.author)}</div>
              <div style="font-size:.78rem;margin-top:4px;display:flex;gap:12px"><span>Инв: ${esc(bk.inv)}</span><span>ББК: ${esc(bk.bbk)}</span></div>
              <div style="font-size:.78rem;margin-top:4px;color:${d<0?'var(--red)':d<=1?'var(--amber)':'var(--muted)'}">Вернуть: ${fmtDate(bk.due,{day:'numeric',month:'short'})} ${d<0?'(просрочено!)':d===0?'(сегодня!)':d===1?'(завтра!)':''}</div>
            </div>`;}).join('')}
      </div>
    </div>`;
  document.getElementById('readerModal').classList.remove('hidden');
  lucide.createIcons();
}
function closeReaderModal(e){ if(!e||e.target===document.getElementById('readerModal')) document.getElementById('readerModal').classList.add('hidden'); }

async function loadPartners(){ APP.partners = await PartnersApi.list(); APP.partners.forEach(p=>p.id=String(p.id)); }

function renderPartnersGrid(){
  const grid=document.getElementById('partnersGrid'); if(!grid) return;
  if(!APP.partners.length){ grid.innerHTML='<p class="empty-msg" style="padding:20px;color:var(--muted)">Партнёров пока нет</p>'; return; }
  grid.innerHTML=APP.partners.map(p=>`<div class="partner-card">
    <div class="pc-org">${esc(p.org)}</div><div class="pc-audience">${esc(p.audience)}</div>
    <div class="pc-rep"><i data-lucide="user" style="width:13px;height:13px"></i> ${esc(p.rep)}</div>
    <div style="font-size:.78rem;color:var(--cobalt);margin-top:4px">${esc(p.phone)}</div></div>`).join('');
  lucide.createIcons();
}

function renderLoansTab(){
  const el=document.getElementById('loansList'); if(!el) return;
  const loans=[];
  APP.readers.forEach(r=>(r.books||[]).forEach(b=>loans.push({reader:r,book:b,days:daysUntil(b.due)})));
  if(!loans.length){ el.innerHTML='<p class="empty-msg" style="padding:20px;color:var(--muted)">Нет выданных книг</p>'; return; }
  loans.sort((a,b)=>a.days-b.days);
  el.innerHTML=loans.map(({reader:r,book:bk,days:d})=>{
    const status=d<0?'overdue':d===0?'today':'ok';
    const statusText=d<0?'Просрочено':d===0?'Сегодня!':d===1?'Завтра':d+' дн.';
    return `<div class="loan-item${d<0?' overdue':''}">
      <div style="width:36px;height:36px;border-radius:50%;background:var(--cobalt);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:.8rem">${getInitials(fullName(r))}</div>
      <div class="loan-book-info"><div class="loan-title">${esc(bk.title)}</div><div class="loan-author">${esc(bk.author)}</div>
        <div class="loan-dates">Вернуть ${fmtDate(bk.due,{day:'numeric',month:'long'})}</div></div>
      <div class="loan-reader-name">${esc(fullName(r))}</div>
      <span class="loan-status-badge ${status}">${statusText}</span></div>`;
  }).join('');
}

function switchReadersTab(tab){
  ['readers','partners','loans'].forEach(t=>{
    document.getElementById('tab-content-'+t).classList.toggle('hidden',t!==tab);
    document.getElementById('tab-'+t).classList.toggle('active',t===tab);
  });
}

function openAddReaderModal(){ document.getElementById('addReaderModal').classList.remove('hidden'); lucide.createIcons(); }
function closeAddReaderModal(e){ if(!e||e.target===document.getElementById('addReaderModal')) document.getElementById('addReaderModal').classList.add('hidden'); }

async function saveReader(){
  const last=document.getElementById('rLast').value.trim();
  const first=document.getElementById('rFirst').value.trim();
  if(!last||!first){ showToast('Введите фамилию и имя','error'); return; }
  const reader=await ReadersApi.create({
    last, first, middle:document.getElementById('rMiddle').value.trim(),
    birthDate:document.getElementById('rBirth').value,
    phone:document.getElementById('rPhone').value.trim(),
    email:document.getElementById('rEmail').value.trim(),
    address:document.getElementById('rAddress').value.trim(),
    clubs:document.getElementById('rClubs').value.split(',').map(s=>s.trim()).filter(Boolean),
    events:[], books:[],
  });
  APP.readers.push(reader);
  renderReadersGrid(); renderLoansTab();
  closeAddReaderModal();
  showToast(`Читатель ${last} ${first} добавлен`,'success');
}

/* ═══════════════════════════════════════
   16. ОТЧЁТНОСТЬ
   ═══════════════════════════════════════ */
function setReportDateToday(){
  const now=new Date(), dateStr=now.toISOString().split('T')[0];
  const inp=document.getElementById('reportDate'); if(inp) inp.value=dateStr;
  const label=document.getElementById('reportDateLabel');
  if(label) label.textContent='Запись за: '+fmtDate(dateStr,{weekday:'long'});
}

function addEventRow(){
  const container=document.getElementById('eventRows'); const idx=++eventRowCounter;
  const div=document.createElement('div'); div.className='event-row'; div.dataset.idx=idx; div.style.position='relative';
  div.innerHTML=`<button type="button" class="btn-rm-link" style="position:absolute;top:8px;right:8px" onclick="this.parentElement.remove()">✕</button>
    <input class="field-input" type="text" placeholder="Название мероприятия">
    <div class="event-row-times"><input class="field-input" type="time" value="10:00" title="Время начала"><span>—</span><input class="field-input" type="time" value="12:00" title="Время окончания"></div>
    <input class="field-input" type="number" placeholder="Участников" min="0" title="Количество участников">
    <div class="guest-types">
      <label><input type="checkbox" value="Мл. школа"> Мл. школа</label><label><input type="checkbox" value="Ср. школа"> Ср. школа</label>
      <label><input type="checkbox" value="Ст. школа"> Ст. школа</label><label><input type="checkbox" value="Студенты"> Студенты</label>
      <label><input type="checkbox" value="Взрослые"> Взрослые</label><label><input type="checkbox" value="Дети+родители"> Дети+родители</label>
      <label><input type="checkbox" value="Организация" onchange="toggleOrgField(this)"> Организация</label></div>
    <input class="field-input org-field" type="text" placeholder="Название организации">
    <textarea class="field-input" rows="2" placeholder="Краткое описание"></textarea>`;
  container.appendChild(div);
}

function addExcursionRow(){
  const container=document.getElementById('excursionRows'); const idx=++excRowCounter;
  const div=document.createElement('div'); div.className='excursion-row'; div.dataset.idx=idx; div.style.position='relative';
  div.innerHTML=`<button type="button" class="btn-rm-link" style="position:absolute;top:8px;right:8px" onclick="this.parentElement.remove()">✕</button>
    <div class="form-row-2"><div class="form-row"><label>Детей</label><input class="field-input" type="number" placeholder="0" min="0" title="Количество детей"></div>
    <div class="form-row"><label>Время прихода</label><input class="field-input" type="time" value="10:00" title="Время прихода"></div></div>
    <div class="form-row"><label>Тип гостей</label><select class="field-input" title="Тип гостей"><option>Мл. школа</option><option>Ср. школа</option><option>Ст. школа</option><option>Дошкольники</option><option>Студенты</option><option>Организация</option></select></div>
    <div class="form-row"><label>Организация</label><input class="field-input" type="text" placeholder="Название организации"></div>
    <div class="form-row"><label>Экскурсовод / сопровождающий</label><input class="field-input" type="text" placeholder="ФИО"></div>`;
  container.appendChild(div);
}

function toggleOrgField(chk){
  const row=chk.closest('.event-row,.excursion-row'); const org=row?.querySelector('.org-field');
  if(org) org.classList.toggle('show',chk.checked);
}

async function loadReports(){
  APP.dayReports = await ReportsApi.list();
  APP.dayReports.forEach(r=>{ r.id=String(r.id); r.visitors=Number(r.visitors)||0; r.events=r.events||[]; r.excursions=r.excursions||[]; });
}

async function saveDayReport(){
  const date=document.getElementById('reportDate').value;
  const visitors=+document.getElementById('visitorsCount').value||0;
  const note=document.getElementById('visitorsNote').value.trim();
  const events=[]; document.querySelectorAll('.event-row').forEach(row=>{
    const inputs=[...row.querySelectorAll('input,textarea,select')];
    const title=inputs[0]?.value.trim(); if(!title) return;
    events.push({title,timeStart:inputs[1]?.value,timeEnd:inputs[2]?.value,participants:+inputs[3]?.value||0});
  });
  const excursions=[]; document.querySelectorAll('.excursion-row').forEach(row=>{
    const n=+row.querySelector('input[type=number]')?.value||0; if(!n) return;
    excursions.push({count:n});
  });
  const existing=APP.dayReports.find(r=>r.date===date);
  const record={date,visitors,note,events,excursions};
  if(existing){ Object.assign(existing,record); await ReportsApi.update(existing.id,record); }
  else { const created=await ReportsApi.create(record); APP.dayReports.push(created); }
  showToast(`Запись за ${fmtDate(date,{day:'numeric',month:'long'})} сохранена`,'success');
}

function updateReportPeriodOptions(){
  const type=document.getElementById('reportPeriodType')?.value;
  const sel=document.getElementById('reportPeriodValue'); if(!sel) return;
  const opts={
    month:['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'],
    quarter:['I квартал (Янв–Мар)','II квартал (Апр–Июн)','III квартал (Июл–Сен)','IV квартал (Окт–Дек)'],
    halfyear:['I полугодие (Янв–Июн)','II полугодие (Июл–Дек)'], year:['Весь год'],
  }[type]||[];
  sel.innerHTML=opts.map((o,i)=>`<option value="${i}">${o}</option>`).join('');
  if(type==='month') sel.value=new Date().getMonth();
  if(type==='quarter') sel.value=Math.floor(new Date().getMonth()/3);
}

function generateReport(){
  const type=document.getElementById('reportPeriodType').value;
  const valIdx=+document.getElementById('reportPeriodValue').value;
  const year=+document.getElementById('reportYear').value;
  const mFrom=type==='month'?valIdx:type==='quarter'?valIdx*3:type==='halfyear'?valIdx*6:0;
  const mTo=type==='month'?valIdx:type==='quarter'?valIdx*3+2:type==='halfyear'?valIdx*6+5:11;
  const mnNames=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const rows=[]; let tBooks=0,tVisit=0,tEvCnt=0,tEvPart=0,tExCnt=0,tExPart=0;
  for(let mn=mFrom;mn<=mTo;mn++){
    const md=APP.dayReports.filter(r=>{ const d=new Date(r.date); return d.getFullYear()===year&&d.getMonth()===mn; });
    const v=md.reduce((s,r)=>s+r.visitors,0);
    const ec=md.reduce((s,r)=>s+r.events.length,0), ep=md.reduce((s,r)=>s+r.events.reduce((a,e)=>a+e.participants,0),0);
    const xc=md.reduce((s,r)=>s+r.excursions.length,0), xp=md.reduce((s,r)=>s+r.excursions.reduce((a,e)=>a+e.count,0),0);
    const bk=md.length>0?Math.floor(v*1.4):0;
    tBooks+=bk;tVisit+=v;tEvCnt+=ec;tEvPart+=ep;tExCnt+=xc;tExPart+=xp;
    rows.push([mnNames[mn]+' '+year,bk,v,ec+' / '+ep,xc+' / '+xp]);
  }
  if(rows.length>1) rows.push(['ИТОГО',tBooks,tVisit,tEvCnt+' / '+tEvPart,tExCnt+' / '+tExPart]);
  document.getElementById('reportTableBody').innerHTML=rows.map((r,i)=>`<tr${i===rows.length-1&&rows.length>1?' style="font-weight:700"':''}>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('');
  document.getElementById('reportResult').classList.remove('hidden');
  showToast('Отчёт сформирован','success');
}

function printReport(){ window.print(); }
function exportCsv(){
  const table=document.getElementById('reportTable'); if(!table) return;
  const rows=[...table.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(c=>`"${c.textContent.replace(/"/g,'""')}"`).join(','));
  const csv='\uFEFF'+rows.join('\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=`Отчёт_ЦДО_${new Date().toLocaleDateString('ru-RU')}.csv`; a.click();
  URL.revokeObjectURL(url);
  showToast('CSV скачан','success');
}

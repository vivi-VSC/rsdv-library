'use strict';

/* ═══════════════════════════════════════
   1. ДАННЫЕ И КОНФИГУРАЦИЯ
   ═══════════════════════════════════════ */
const LocalDB = {
  get(key, fallback){ try{ const v=JSON.parse(localStorage.getItem(key)); return v===null?fallback:v; }catch(e){ return fallback; } },
  set(key,val){ try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){ /* quota */ } },
};

const FB = { api: null, user: null, warned: false };
let lastOfflineNotice = 0;

const WORLD_CITIES = [
  { name: 'Бишкек', tz: 'Asia/Bishkek' },
  { name: 'Москва', tz: 'Europe/Moscow' },
  { name: 'Лондон', tz: 'Europe/London' },
  { name: 'Вашингтон', tz: 'America/New_York' },
  { name: 'Нью-Йорк', tz: 'America/New_York' },
  { name: 'Токио', tz: 'Asia/Tokyo' },
  { name: 'Пекин', tz: 'Asia/Shanghai' },
  { name: 'Сеул', tz: 'Asia/Seoul' },
  { name: 'Астана', tz: 'Asia/Almaty' },
  { name: 'Ташкент', tz: 'Asia/Tashkent' },
  { name: 'Дубай', tz: 'Asia/Dubai' },
  { name: 'Берлин', tz: 'Europe/Berlin' },
  { name: 'Париж', tz: 'Europe/Paris' },
  { name: 'Стамбул', tz: 'Europe/Istanbul' },
  { name: 'Нью-Дели', tz: 'Asia/Kolkata' },
  { name: 'Сидней', tz: 'Australia/Sydney' },
];

const EVENT_TAGS = {
  kahoot:      { label: 'Кахут',        bg: '#D98591', fg: '#FFFFFF' },
  festival:    { label: 'Фестиваль',   bg: '#E99B59', fg: '#FFFFFF' },
  course:      { label: 'Курс',        bg: '#54A9D1', fg: '#FFFFFF' },
  competition: { label: 'Конкурс',     bg: '#79B96D', fg: '#FFFFFF' },
  club:        { label: 'Клуб',        bg: '#E77B65', fg: '#FFFFFF' },
  rental:      { label: 'Аренда',      bg: '#96968B', fg: '#FFFFFF' },
  conference:  { label: 'Конференция', bg: '#A9AA91', fg: '#FFFFFF' },
  other:       { label: 'Другое',      bg: '#77786D', fg: '#FFFFFF' },
  excursion:   { label: 'Экскурсия',   bg: '#A58BC6', fg: '#FFFFFF' },
  masterclass: { label: 'Мастер-класс',bg: '#C9A36D', fg: '#FFFFFF' },
  lecture:     { label: 'Лекция',      bg: '#E8B94F', fg: '#FFFFFF' },
};

const PIN_COLORS = [
  { label: 'Красный', value: '#ef4444' },
  { label: 'Синий', value: '#2563eb' },
  { label: 'Жёлтый', value: '#eab308' },
  { label: 'Зелёный', value: '#16a34a' },
  { label: 'Фиолетовый', value: '#8b5cf6' },
];

const APP = {
  currentUserId: null,
  employees: [],
  readers: [],
  tasks: [],
  events: [],
  partners: [],
  loans: [],
  dayReports: [],
  notes: [],
  links: [],
  chatMode: 'general', // 'general' | 'direct'
  activeChatUserId: null,
  chatUnsub: null,
  threadMode: false,
  threadFromId: null,
  selectedNoteColor: '#fef08a',
  selectedPinColor: '#ef4444',
  clockCity: LocalDB.get('rsdv_clock_city', WORLD_CITIES[0]),
  loanDays: Number(LocalDB.get('rsdv_loan_days', 14)) || 14,
  reminderDays: Number(LocalDB.get('rsdv_reminder_days', 3)) || 3,
  booted: false,
};

const STATE = {
  currentShelf: null,
  selectedTaskId: null,
  activeTaskFilter: null,
  calYear: 2026,
  calMonth: 11,
  shelfDbData: {},
  draggedEventId: null,
};

// Столбцы А–К (с Ё при наличии в стеллаже) слева направо, строки 1–6 сверху вниз
const SHELF_COLS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ё', 'Ж', 'З', 'И', 'Й', 'К'];
const SHELF_ROWS = [1, 2, 3, 4, 5, 6];
const MISSING_SHELVES = new Set([
  'А2', 'А3', 'А4', 'А5', 'А6',
  'Б2', 'Б3', 'Б4', 'Б5', 'Б6',
  'В2', 'В3', 'В4', 'В5', 'В6',
  'Д3', 'Е3',
  'Ё5', 'Ё6',
  'Ж5', 'Ж6',
  'И3', 'И4', 'И5', 'И6',
  'Й3', 'Й4', 'Й5', 'Й6',
]);
const BOOK_COLORS = ['#c0392b','#e74c3c','#1d4ed8','#2980b9','#3498db','#27ae60','#10b981','#f39c12','#e67e22','#8e44ad','#0f766e','#0369a1'];

let carouselSlide = 0, carouselTimer = null;
const TODAY = new Date();

/* ═══════════════════════════════════════
   2. FIREBASE HELPERS & AUTH
   ═══════════════════════════════════════ */
function waitForFirebase(timeout = 10000) {
  return new Promise(resolve => {
    const started = Date.now();
    const check = () => {
      if (window.FirebaseAPI) { resolve(window.FirebaseAPI); return; }
      if (Date.now() - started >= timeout) { resolve(null); return; }
      setTimeout(check, 50);
    };
    check();
  });
}

function fbCtx() {
  const api = FB.api;
  if (!api || !api.db) {
    if (!FB.warned) { FB.warned = true; console.warn('Firebase недоступен, используется localStorage'); }
    return null;
  }
  return { api, db: api.db };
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
        } catch (e) { console.warn('list ' + name, e); }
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
        } catch (e) { console.warn('create ' + name, e); }
      }
      notifyOffline();
      const item = { ...payload, id: 'local_' + Date.now() };
      LocalDB.set(key, readCache().concat([item]));
      return item;
    },
    async setWithId(id, data) {
      const payload = { ...cleanData(data), createdAt: Date.now() };
      const fb = fbCtx();
      if (fb) {
        try {
          await fb.api.setDoc(fb.api.doc(fb.db, name, String(id)), payload, { merge: true });
          const item = { ...payload, id: String(id) };
          const filtered = readCache().filter(i => String(i.id) !== String(id));
          LocalDB.set(key, filtered.concat([item]));
          return item;
        } catch (e) { console.warn('setWithId ' + name, e); }
      }
      notifyOffline();
      return { ...payload, id: String(id) };
    },
    async update(id, patch) {
      const body = cleanData(patch);
      if (!isLocalId(id)) {
        const fb = fbCtx();
        if (fb) {
          try { await fb.api.updateDoc(fb.api.doc(fb.db, name, String(id)), body); }
          catch (e) { console.warn('update ' + name, e); notifyOffline(); }
        }
      }
      LocalDB.set(key, readCache().map(i => String(i.id) === String(id) ? { ...i, ...body } : i));
      return true;
    },
    async remove(id) {
      if (!isLocalId(id)) {
        const fb = fbCtx();
        if (fb) {
          try { await fb.api.deleteDoc(fb.api.doc(fb.db, name, String(id))); }
          catch (e) { console.warn('remove ' + name, e); notifyOffline(); }
        }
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
const LoansApi     = makeResource('book_loans');
const ReportsApi   = makeResource('reports');
const NotesApi     = makeResource('private_notes');
const LinksApi     = makeResource('private_links');

document.addEventListener('DOMContentLoaded', async () => {
  loadTheme();
  ensureWorldClockUi();
  ensureEventTagsUi();
  ensureCalendarNavUi();
  ensureLoansUi();
  ensurePushpinUi();
  startClock();
  startCarousel();
  lucide.createIcons();

  FB.api = await waitForFirebase();
  const fb = fbCtx();
  if (!fb || !fb.api.onAuthStateChanged) {
    showAuthModal(true);
    return;
  }

  fb.api.onAuthStateChanged(fb.api.auth, async (user) => {
    FB.user = user || null;
    if (!user) {
      APP.currentUserId = null;
      if (APP.chatUnsub) { APP.chatUnsub(); APP.chatUnsub = null; }
      showAuthModal(true);
      return;
    }
    APP.currentUserId = user.uid;
    hideAuthModal();
    await bootApp();
  });
});

function showAuthModal(mandatory) {
  const m = document.getElementById('authModal');
  if (!m) return;
  m.classList.toggle('mandatory', !!mandatory);
  m.classList.remove('hidden');
  lucide.createIcons();
}
function hideAuthModal() { document.getElementById('authModal')?.classList.add('hidden'); }
function switchAuthTab(tab) {
  document.getElementById('authTabLogin').classList.toggle('active', tab === 'login');
  document.getElementById('authTabRegister').classList.toggle('active', tab === 'register');
  document.getElementById('authLoginForm').classList.toggle('hidden', tab !== 'login');
  document.getElementById('authRegisterForm').classList.toggle('hidden', tab !== 'register');
}

async function submitAuthLogin() {
  const fb = fbCtx(); if (!fb) return;
  const email = document.getElementById('loginEmail').value.trim();
  const pass = document.getElementById('loginPassword').value;
  if (!email || !pass) { showToast('Введите email и пароль', 'error'); return; }
  try {
    await fb.api.signInWithEmailAndPassword(fb.api.auth, email, pass);
    showToast('Вход выполнен', 'success');
  } catch (e) {
    showToast('Ошибка входа: ' + (e.message || 'проверьте данные'), 'error');
  }
}

async function submitAuthRegister() {
  const fb = fbCtx(); if (!fb) return;
  const last = document.getElementById('regLast').value.trim();
  const first = document.getElementById('regFirst').value.trim();
  const position = document.getElementById('regPosition').value.trim();
  const birthDate = document.getElementById('regBirth').value;
  const hireDate = document.getElementById('regHireDate').value;
  const phone = document.getElementById('regPhone').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  if (!last || !first || !position || !birthDate || !hireDate || !phone || !email || password.length < 6) {
    showToast('Заполните все поля (пароль от 6 символов)', 'error');
    return;
  }
  try {
    const cred = await fb.api.createUserWithEmailAndPassword(fb.api.auth, email, password);
    const uid = cred.user.uid;
    await EmployeesApi.setWithId(uid, { uid, lastName: last, firstName: first, position, birthDate, hireDate, phone, email });
    showToast('Аккаунт создан!', 'success');
  } catch (e) {
    showToast('Ошибка регистрации: ' + (e.message || ''), 'error');
  }
}

async function logoutUser() {
  const fb = fbCtx();
  if (fb && fb.api.signOut) {
    await fb.api.signOut(fb.api.auth);
    showToast('Вы вышли из аккаунта', 'info');
  }
}

async function bootApp() {
  await loadEmployees();
  let me = getCurrentEmployee();
  if (!me && FB.user) {
    me = await EmployeesApi.setWithId(FB.user.uid, {
      uid: FB.user.uid,
      lastName: 'Сотрудник',
      firstName: FB.user.email?.split('@')[0] || 'Пользователь',
      position: 'Библиотекарь',
      email: FB.user.email || '',
    });
    APP.employees.push(me);
  }
  await Promise.all([loadReaders(), loadTasks(), loadEvents(), loadPartners(), loadLoans(), loadReports(), loadNotesAndLinks()]);
  initCalendarDate();
  refreshProfileView();
  renderColleaguesList();
  subscribeActiveChat();
  renderUpcomingEvents();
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
  renderNotesBoard();
  lucide.createIcons();
  await loadShelfFromDb();
}

/* ═══════════════════════════════════════
   3. УТИЛИТЫ, ТЕМА, МИРОВОЕ ВРЕМЯ, ТЕГИ
   ═══════════════════════════════════════ */
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function escA(s){ return String(s||'').replace(/'/g,"\\'"); }
function calcAge(d){ if(!d) return 0; const b=new Date(d),t=new Date(); let a=t.getFullYear()-b.getFullYear(); if(t.getMonth()<b.getMonth()||(t.getMonth()===b.getMonth()&&t.getDate()<b.getDate())) a--; return a; }
function ageWord(n){ if(n%10===1&&n%100!==11) return 'год'; if([2,3,4].includes(n%10)&&![12,13,14].includes(n%100)) return 'года'; return 'лет'; }
function fmtDate(s,opts={}){ if(!s) return '—'; return new Date(s+'T00:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',...opts}); }
function daysUntil(s){ const due=new Date(s+'T00:00:00'),now=new Date(); now.setHours(0,0,0,0); return Math.ceil((due-now)/864e5); }
function deadlineLabel(d){ if(d<0) return `<span class="tc-deadline over">Просрочено ${Math.abs(d)} дн.</span>`; if(d===0) return `<span class="tc-deadline red">Сегодня!</span>`; if(d<=2) return `<span class="tc-deadline red">${d} дн.</span>`; if(d<=7) return `<span class="tc-deadline amber">${d} дн.</span>`; return `<span class="tc-deadline green">${d} дн.</span>`; }
function getInitials(name){ return String(name||'?').trim().split(' ').slice(0,2).map(w=>w[0]||'').join('').toUpperCase(); }
function quadColor(q){ return {q1:'#ef4444',q2:'#3b82f6',q3:'#eab308',q4:'#22c55e'}[q]||'#94a3b8'; }
function fullName(p){ return [p.last,p.first,p.middle].filter(Boolean).join(' '); }
function employeeFullName(e){ return [e.lastName,e.firstName].filter(Boolean).join(' '); }
function showToast(msg,type='success'){ const t=document.getElementById('toast'); if(!t) return; t.textContent=(type==='success'?'✓ ':type==='error'?'✕ ':'ℹ ')+msg; t.className='toast '+type; clearTimeout(t._timer); t._timer=setTimeout(()=>t.classList.add('hidden'),3500); }

function loadTheme(){ applyTheme(localStorage.getItem('rsdv-theme')||'light'); }
function toggleTheme(){ applyTheme((document.documentElement.dataset.theme||'light')==='light'?'dark':'light'); }
function applyTheme(t){ document.documentElement.dataset.theme=t; localStorage.setItem('rsdv-theme',t); const i=document.getElementById('themeIcon'),l=document.getElementById('themeLabel'); if(i) i.setAttribute('data-lucide',t==='dark'?'sun':'moon'); if(l) l.textContent=t==='dark'?'Светлая тема':'Тёмная тема'; lucide.createIcons(); }

function switchScreen(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById(id)?.classList.add('active');
  document.getElementById('btn-'+id.replace('-screen',''))?.classList.add('active');
  if(id==='calendar-screen') renderCalendar();
  if(id==='notes-screen') renderNotesBoard();
  if(id==='readers-screen') renderLoansTab();
  closeMobileMenu();
  lucide.createIcons();
}
function toggleMobileMenu(){ document.getElementById('mainNav').classList.toggle('open'); document.getElementById('navOverlay').classList.toggle('on'); }
function closeMobileMenu(){ document.getElementById('mainNav').classList.remove('open'); document.getElementById('navOverlay').classList.remove('on'); }

function ensureWorldClockUi(){
  const dt=document.querySelector('.datetime-block'); if(!dt || document.getElementById('cityClockBtn')) return;
  const btn=document.createElement('button');
  btn.type='button'; btn.id='cityClockBtn'; btn.className='btn-cancel';
  btn.style.cssText='padding:4px 8px;font-size:.75rem;margin-top:4px;';
  btn.onclick=openCityClockModal;
  dt.appendChild(btn);

  const modal=document.createElement('div');
  modal.id='cityClockModal'; modal.className='modal-backdrop hidden';
  modal.onclick=e=>{ if(e.target===modal) modal.classList.add('hidden'); };
  modal.innerHTML=`<div class="modal-card"><div class="modal-header"><h3>Мировое время</h3><button class="modal-close" onclick="document.getElementById('cityClockModal').classList.add('hidden')">&times;</button></div><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;">${WORLD_CITIES.map(c=>`<button type="button" class="btn-cancel" onclick="selectClockCity('${escA(c.tz)}','${escA(c.name)}')">${esc(c.name)}</button>`).join('')}</div></div>`;
  document.body.appendChild(modal);
}
function openCityClockModal(){ document.getElementById('cityClockModal')?.classList.remove('hidden'); }
function selectClockCity(tz,name){
  APP.clockCity={tz,name};
  LocalDB.set('rsdv_clock_city',APP.clockCity);
  document.getElementById('cityClockModal')?.classList.add('hidden');
  updateClock();
}

function startClock(){ updateClock(); setInterval(updateClock,1000); }
function updateClock(){
  const t=document.getElementById('timeDisplay'),d=document.getElementById('dateDisplay'),btn=document.getElementById('cityClockBtn');
  if(!t||!d) return;
  const city=APP.clockCity||WORLD_CITIES[0];
  const n=new Date();
  t.textContent=new Intl.DateTimeFormat('ru-RU',{timeZone:city.tz,hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(n);
  const s=new Intl.DateTimeFormat('ru-RU',{timeZone:city.tz,weekday:'long',day:'numeric',month:'long'}).format(n);
  d.textContent=s.charAt(0).toUpperCase()+s.slice(1);
  if(btn) btn.textContent=`🌐 ${city.name}`;
}

function renderEventTags(tags){
  const list=Array.isArray(tags)?tags:[];
  if(!list.length) return '';
  return `<div class="event-tags-row">${list.map(k=>{
    const cfg=EVENT_TAGS[k]; if(!cfg) return '';
    return `<span class="event-tag-chip" style="background:${cfg.bg};color:${cfg.fg}">${esc(cfg.label)}</span>`;
  }).join('')}</div>`;
}

function ensureEventTagsUi(){
  const form=document.querySelector('.cal-form'); if(!form || document.getElementById('evTagsPicker')) return;
  const wrap=document.createElement('div');
  wrap.className='form-row'; wrap.id='evTagsPicker';
  wrap.innerHTML=`<label>Теги мероприятия</label><div style="display:flex;flex-wrap:wrap;gap:6px;">${Object.entries(EVENT_TAGS).map(([k,v])=>`<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-size:.78rem;"><input type="checkbox" class="ev-tag-chk" value="${k}"><span class="event-tag-chip" style="background:${v.bg};color:${v.fg}">${esc(v.label)}</span></label>`).join('')}</div>`;
  const authorRow=document.getElementById('evAuthor')?.closest('.form-row');
  if(authorRow) form.insertBefore(wrap,authorRow); else form.appendChild(wrap);
}

function renderUpcomingEvents(){
  const track=document.getElementById('carouselTrack'); if(!track) return;
  const todayKey=new Date().toISOString().split('T')[0];
  const upcoming=(APP.events||[]).filter(e=>e.date && e.date>=todayKey).sort((a,b)=>a.date.localeCompare(b.date));
  if(!upcoming.length){ track.innerHTML=''; return; }
  track.innerHTML=upcoming.map(e=>`<div class="carousel-slide" onclick="openEventViewModal('${escA(e.id)}')" style="cursor:pointer"><span class="event-tag">${esc(fmtDate(e.date,{day:'numeric',month:'short'}))} ${esc(e.timeStart||'')}</span><h4>${esc(e.title)}</h4>${renderEventTags(e.tags)}<p>${esc(e.desc||'')}</p></div>`).join('');
}

function startCarousel(){ carouselTimer=setInterval(()=>{carouselSlide++;updateCarousel();},5000); }
function updateCarousel(){ const tr=document.getElementById('carouselTrack'); if(!tr) return; const cnt=tr.querySelectorAll('.carousel-slide').length; if(!cnt) return; if(carouselSlide>=cnt) carouselSlide=0; if(carouselSlide<0) carouselSlide=cnt-1; tr.style.transform=`translateX(-${carouselSlide*100}%)`; }
function nextSlide(e){ if(e)e.stopPropagation(); carouselSlide++; updateCarousel(); }
function prevSlide(e){ if(e)e.stopPropagation(); carouselSlide--; updateCarousel(); }

/* ═══════════════════════════════════════
   4. ПРОФИЛЬ И ЧАТ (2 РЕЖИМА, onSnapshot)
   ═══════════════════════════════════════ */
async function loadEmployees(){ APP.employees = await EmployeesApi.list(); APP.employees.forEach(e=>e.id=String(e.id)); }
function getCurrentEmployee(){ return APP.employees.find(e=>e.id===APP.currentUserId || e.uid===APP.currentUserId) || null; }
function getEmployeeById(id){ return APP.employees.find(e=>e.id===id || e.uid===id) || null; }

function refreshProfileView(){
  const u=getCurrentEmployee(); if(!u) return;
  const age=calcAge(u.birthDate);
  document.getElementById('pv-name').textContent=employeeFullName(u);
  document.getElementById('pv-position').textContent=u.position||'Сотрудник';
  document.getElementById('pv-birth').textContent=u.birthDate?`${fmtDate(u.birthDate)} · ${age} ${ageWord(age)}`:'—';
  document.getElementById('pv-phone').textContent=u.phone||'—';
  document.getElementById('pv-email').textContent=u.email||'—';
  document.getElementById('pv-since').textContent=u.hireDate?`В штате с ${fmtDate(u.hireDate,{day:'numeric',month:'short',year:'numeric'})}`:'—';
  document.getElementById('navUserName').textContent=employeeFullName(u);
  document.getElementById('navUserRole').textContent=u.position||'Сотрудник';
  const ini=getInitials(employeeFullName(u));
  document.getElementById('profileInitials').textContent=ini;
  document.getElementById('navAvatarDisplay').textContent=ini;
  if(document.getElementById('evAuthor')) document.getElementById('evAuthor').value=employeeFullName(u);
}

function toggleProfileEdit(on){
  document.getElementById('profileViewMode').classList.toggle('hidden',on);
  document.getElementById('profileEditMode').classList.toggle('hidden',!on);
  if(on){
    const u=getCurrentEmployee(); if(!u) return;
    document.getElementById('pe-name').value=employeeFullName(u);
    document.getElementById('pe-position').value=u.position||'';
    document.getElementById('pe-birth').value=u.birthDate||'';
    document.getElementById('pe-phone').value=u.phone||'';
    document.getElementById('pe-email').value=u.email||'';
  }
}
async function saveProfile(){
  const u=getCurrentEmployee(); if(!u) return;
  const parts=document.getElementById('pe-name').value.trim().split(' ');
  const patch={
    firstName:parts[0]||u.firstName, lastName:parts.slice(1).join(' ')||u.lastName,
    position:document.getElementById('pe-position').value.trim()||u.position,
    birthDate:document.getElementById('pe-birth').value||u.birthDate,
    phone:document.getElementById('pe-phone').value.trim()||u.phone,
    email:document.getElementById('pe-email').value.trim()||u.email,
  };
  await EmployeesApi.update(u.id,patch);
  Object.assign(u,patch);
  refreshProfileView(); toggleProfileEdit(false); renderColleaguesList();
  showToast('Профиль сохранён','success');
}
function uploadProfilePhoto(e){ const f=e.target.files[0]; if(!f) return; const r=new FileReader(); r.onload=async ev=>{ const img=document.getElementById('profilePhotoImg'),ini=document.getElementById('profileInitials'); img.src=ev.target.result; img.style.display='block'; ini.style.display='none'; const u=getCurrentEmployee(); if(u) await EmployeesApi.update(u.id,{photo:ev.target.result}); }; r.readAsDataURL(f); }

function renderColleaguesList(){
  const grid=document.getElementById('colleaguesGrid'); if(!grid) return;
  if(!APP.employees.length){ grid.innerHTML='<p class="empty-colleagues">Нет сотрудников</p>'; return; }
  grid.innerHTML=APP.employees.map(e=>{
    const isMe=String(e.id)===String(APP.currentUserId);
    const active=APP.chatMode==='direct' && String(APP.activeChatUserId)===String(e.id);
    return `<div class="colleague-card${active?' active':''}" onclick="${isMe?'':`selectDirectChat('${escA(e.id)}')`}" style="${isMe?'opacity:.65;cursor:default':''}">
      <div class="col-avatar">${getInitials(employeeFullName(e))}</div>
      <div class="col-info"><div class="col-name">${esc(employeeFullName(e))}</div><div class="col-position">${esc(e.position||'')}</div></div>
      ${isMe?'<span class="col-you-tag">Вы</span>':''}
    </div>`;
  }).join('');
}

function switchChatMode(mode){
  APP.chatMode=mode;
  document.getElementById('chatTabGeneral')?.classList.toggle('active',mode==='general');
  document.getElementById('chatTabDirect')?.classList.toggle('active',mode==='direct');
  if(mode==='general'){ APP.activeChatUserId=null; }
  else if(!APP.activeChatUserId){
    const other=APP.employees.find(e=>String(e.id)!==String(APP.currentUserId));
    APP.activeChatUserId=other?String(other.id):null;
  }
  renderColleaguesList();
  subscribeActiveChat();
}

function selectDirectChat(uid){
  APP.chatMode='direct';
  APP.activeChatUserId=String(uid);
  document.getElementById('chatTabGeneral')?.classList.remove('active');
  document.getElementById('chatTabDirect')?.classList.add('active');
  renderColleaguesList();
  subscribeActiveChat();
  document.querySelector('.chat-col')?.scrollIntoView({behavior:'smooth',block:'nearest'});
}

function subscribeActiveChat(){
  if(APP.chatUnsub){ APP.chatUnsub(); APP.chatUnsub=null; }
  const header=document.getElementById('chatHeader');
  const box=document.getElementById('chatMessages');
  const fb=fbCtx();
  if(!header||!box) return;

  if(APP.chatMode==='general'){
    header.innerHTML='<i data-lucide="users"></i><span>Общий чат отдела</span>';
    if(!fb) return;
    const q=fb.api.query(fb.api.collection(fb.db,'team_messages'),fb.api.orderBy('ts','desc'),fb.api.limit(30));
    APP.chatUnsub=fb.api.onSnapshot(q,snap=>renderChatList(snap.docs.map(d=>d.data()).reverse()));
  } else {
    const peer=getEmployeeById(APP.activeChatUserId);
    header.innerHTML=`<i data-lucide="message-circle"></i><span>${peer?esc(employeeFullName(peer)):'Выберите коллегу'}</span>`;
    if(!fb || !peer){ box.innerHTML='<div class="chat-empty">Выберите сотрудника слева</div>'; lucide.createIcons(); return; }
    const pairId=[String(APP.currentUserId),String(peer.id)].sort().join('__');
    const q=fb.api.query(fb.api.collection(fb.db,'direct_messages'),fb.api.where('pairId','==',pairId));
    APP.chatUnsub=fb.api.onSnapshot(q,snap=>{
      const msgs=snap.docs.map(d=>d.data()).sort((a,b)=>(a.ts||0)-(b.ts||0)).slice(-30);
      renderChatList(msgs);
    },err=>{
      console.warn('direct_messages snapshot:',err);
      showToast('Ошибка загрузки личного чата','error');
    });
  }
  lucide.createIcons();
}

function renderChatList(msgs){
  const box=document.getElementById('chatMessages'); if(!box) return;
  if(!msgs.length){ box.innerHTML='<div class="chat-empty">Сообщений пока нет</div>'; return; }
  box.innerHTML=msgs.map(m=>{
    const mine=String(m.senderUid)===String(APP.currentUserId);
    return `<div class="msg-bubble ${mine?'mine':'theirs'}">
      ${!mine?`<div style="font-size:.7rem;font-weight:700;margin-bottom:2px">${esc(m.senderName||'')}</div>`:''}
      ${esc(m.text)}<div class="msg-time">${esc(m.time||'')}</div>
    </div>`;
  }).join('');
  box.scrollTop=box.scrollHeight;
}

async function sendChatMessage(e){
  e.preventDefault();
  const inp=document.getElementById('chatInput');
  const text=(inp?.value||'').trim(); if(!text) return;
  const fb=fbCtx(); if(!fb || !APP.currentUserId){ notifyOffline(); return; }
  if(APP.chatMode==='direct' && !APP.activeChatUserId){ showToast('Сначала выберите коллегу для личного чата','error'); return; }

  const me=getCurrentEmployee();
  const now=new Date();
  const payload={
    senderUid:String(APP.currentUserId),
    senderName:me?employeeFullName(me):(FB.user?.email||'Сотрудник'),
    text,
    ts:now.getTime(),
    time:`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`,
  };
  try{
    if(APP.chatMode==='general'){
      await fb.api.addDoc(fb.api.collection(fb.db,'team_messages'),payload);
    } else {
      const peerId=String(APP.activeChatUserId);
      payload.pairId=[String(APP.currentUserId),peerId].sort().join('__');
      payload.participants=[String(APP.currentUserId),peerId];
      await fb.api.addDoc(fb.api.collection(fb.db,'direct_messages'),payload);
    }
    inp.value='';
  }catch(err){
    console.error('sendChatMessage failed:',err);
    showToast('Не удалось отправить: '+(err.code||err.message||'ошибка Firestore'),'error');
  }
}

/* ═══════════════════════════════════════
   5. ДОСКА ЛИЧНЫХ ЗАМЕТОК + ГВОЗДИКИ + НИТКИ
   ═══════════════════════════════════════ */
function ensurePushpinUi(){
  const bar=document.querySelector('.notes-topbar .notes-controls:last-child'); if(!bar || document.getElementById('pinColorSelect')) return;
  const sel=document.createElement('select');
  sel.id='pinColorSelect'; sel.className='field-input field-input-narrow'; sel.title='Цвет гвоздика';
  sel.innerHTML=PIN_COLORS.map(p=>`<option value="${p.value}">${p.label}</option>`).join('');
  sel.onchange=e=>{ APP.selectedPinColor=e.target.value; };
  bar.prepend(sel);
}

async function loadNotesAndLinks(){
  const fb=fbCtx();
  if(fb && APP.currentUserId){
    try{
      const nSnap=await fb.api.getDocs(fb.api.query(fb.api.collection(fb.db,'private_notes'),fb.api.where('ownerUid','==',APP.currentUserId)));
      APP.notes=nSnap.docs.map(d=>({...d.data(),id:d.id}));
      const lSnap=await fb.api.getDocs(fb.api.query(fb.api.collection(fb.db,'private_links'),fb.api.where('ownerUid','==',APP.currentUserId)));
      APP.links=lSnap.docs.map(d=>({...d.data(),id:d.id}));
      return;
    }catch(e){ console.warn('notes load',e); }
  }
  APP.notes=LocalDB.get('rsdv_notes_'+APP.currentUserId,[]);
  APP.links=LocalDB.get('rsdv_links_'+APP.currentUserId,[]);
}

function selectNoteColor(el){
  document.querySelectorAll('.swatch').forEach(s=>s.classList.remove('active'));
  el.classList.add('active');
  APP.selectedNoteColor=el.dataset.color;
}

function toggleThreadMode(){
  APP.threadMode=!APP.threadMode;
  APP.threadFromId=null;
  document.getElementById('threadModeBtn').classList.toggle('active',APP.threadMode);
  showToast(APP.threadMode?'Выберите две карточки для связи ниткой':'Режим ниток выключен','info');
}

async function createNoteCard(type){
  const maxZ=APP.notes.reduce((m,n)=>Math.max(m,n.zIndex||1),1);
  const payload={
    ownerUid:APP.currentUserId,
    type,
    title:type==='a4'?'Лист А4':'Стикер',
    text:'',
    color:type==='a4'?'#fffef8':APP.selectedNoteColor,
    pinColor:APP.selectedPinColor||'#ef4444',
    x:80+(APP.notes.length%5)*40,
    y:80+(APP.notes.length%4)*40,
    zIndex:maxZ+1,
    updatedAt:Date.now(),
  };
  const fb=fbCtx();
  let id='local_'+Date.now();
  if(fb){
    const ref=await fb.api.addDoc(fb.api.collection(fb.db,'private_notes'),payload);
    id=ref.id;
  }
  APP.notes.push({...payload,id});
  LocalDB.set('rsdv_notes_'+APP.currentUserId,APP.notes);
  renderNotesBoard();
}

function renderNotesBoard(){
  const board=document.getElementById('notesBoard'); if(!board) return;
  board.innerHTML='';
  APP.notes.forEach(n=>{
    const el=document.createElement('div');
    el.className=`note-card ${n.type||'sticky'}${APP.threadFromId===n.id?' thread-selected':''}`;
    el.style.left=(n.x||40)+'px';
    el.style.top=(n.y||40)+'px';
    el.style.background=n.color||'#fef08a';
    el.style.zIndex=n.zIndex||1;
    el.dataset.noteId=n.id;
    const pin=n.pinColor||'#ef4444';
    el.innerHTML=`
      <span class="note-pin" style="position:absolute;top:-8px;left:50%;transform:translateX(-50%);width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffffff88,${pin} 65%,#00000044);box-shadow:0 3px 6px rgba(0,0,0,.35);border:1px solid rgba(0,0,0,.2);"></span>
      <div class="note-card-hdr">
        <input class="note-title" value="${esc(n.title||'')}" onchange="updateNoteField('${escA(n.id)}','title',this.value)">
        <button class="note-del" onclick="deleteNoteCard('${escA(n.id)}')">✕</button>
      </div>
      <textarea class="note-body" placeholder="Текст записи…" onchange="updateNoteField('${escA(n.id)}','text',this.value)">${esc(n.text||'')}</textarea>
    `;
    el.addEventListener('pointerdown',e=>onNotePointerDown(e,n));
    board.appendChild(el);
  });
  renderThreadsSvg();
}

function onNotePointerDown(e,note){
  if(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA'||e.target.tagName==='BUTTON') return;
  if(APP.threadMode){
    if(!APP.threadFromId){ APP.threadFromId=note.id; renderNotesBoard(); return; }
    if(APP.threadFromId!==note.id){ createThreadLink(APP.threadFromId,note.id); }
    APP.threadFromId=null; APP.threadMode=false;
    document.getElementById('threadModeBtn').classList.remove('active');
    renderNotesBoard();
    return;
  }
  const maxZ=APP.notes.reduce((m,n)=>Math.max(m,n.zIndex||1),1);
  note.zIndex=maxZ+1;
  const card=e.currentTarget;
  card.style.zIndex=note.zIndex;

  const startX=e.clientX, startY=e.clientY;
  const origX=note.x||0, origY=note.y||0;
  card.setPointerCapture(e.pointerId);

  const onMove=ev=>{
    note.x=Math.max(0,origX+(ev.clientX-startX));
    note.y=Math.max(0,origY+(ev.clientY-startY));
    card.style.left=note.x+'px';
    card.style.top=note.y+'px';
    renderThreadsSvg();
  };
  const onUp=async()=>{
    card.removeEventListener('pointermove',onMove);
    card.removeEventListener('pointerup',onUp);
    LocalDB.set('rsdv_notes_'+APP.currentUserId,APP.notes);
    await NotesApi.update(note.id,{x:note.x,y:note.y,zIndex:note.zIndex,updatedAt:Date.now()});
  };
  card.addEventListener('pointermove',onMove);
  card.addEventListener('pointerup',onUp);
}

async function updateNoteField(id,field,value){
  const n=APP.notes.find(x=>x.id===id); if(!n) return;
  n[field]=value; n.updatedAt=Date.now();
  LocalDB.set('rsdv_notes_'+APP.currentUserId,APP.notes);
  await NotesApi.update(id,{[field]:value,updatedAt:n.updatedAt});
}

async function deleteNoteCard(id){
  APP.notes=APP.notes.filter(n=>n.id!==id);
  const badLinks=APP.links.filter(l=>l.fromId===id||l.toId===id);
  APP.links=APP.links.filter(l=>l.fromId!==id&&l.toId!==id);
  LocalDB.set('rsdv_notes_'+APP.currentUserId,APP.notes);
  LocalDB.set('rsdv_links_'+APP.currentUserId,APP.links);
  await NotesApi.remove(id);
  for(const l of badLinks) await LinksApi.remove(l.id);
  renderNotesBoard();
}

async function createThreadLink(fromId,toId){
  const color=document.getElementById('threadColorSelect').value||'#ef4444';
  const payload={ownerUid:APP.currentUserId,fromId,toId,color};
  const fb=fbCtx(); let id='local_'+Date.now();
  if(fb){ const ref=await fb.api.addDoc(fb.api.collection(fb.db,'private_links'),payload); id=ref.id; }
  APP.links.push({...payload,id});
  LocalDB.set('rsdv_links_'+APP.currentUserId,APP.links);
  renderThreadsSvg();
}

function renderThreadsSvg(){
  const svg=document.getElementById('notesThreadsSvg'); if(!svg) return;
  const map={};
  APP.notes.forEach(n=>{
    const el=document.querySelector(`.note-card[data-note-id="${CSS.escape(n.id)}"]`);
    if(!el) return;
    map[n.id]={x:(n.x||0)+el.offsetWidth/2, y:(n.y||0)+el.offsetHeight/2};
  });
  svg.innerHTML=APP.links.map(l=>{
    const a=map[l.fromId], b=map[l.toId]; if(!a||!b) return '';
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${esc(l.color||'#ef4444')}" stroke-width="3" style="cursor:pointer" onclick="deleteThreadLink('${escA(l.id)}')"><title>Кликните, чтобы удалить нить</title></line>`;
  }).join('');
}

async function deleteThreadLink(id){
  APP.links=APP.links.filter(l=>l.id!==id);
  LocalDB.set('rsdv_links_'+APP.currentUserId,APP.links);
  await LinksApi.remove(id);
  renderThreadsSvg();
}

/* ═══════════════════════════════════════
   6. СТЕЛЛАЖ (А–К/Ё слева направо, 1–6 сверху вниз)
   ═══════════════════════════════════════ */
const RACK_COLLECTION='rack_books';
function generateBookStyle(){ return {color:BOOK_COLORS[Math.floor(Math.random()*BOOK_COLORS.length)],height:Math.floor(Math.random()*35+60)+'%',width:Math.floor(Math.random()*9+10)+'px'}; }
function toShelfBook(src,id){ return {id:String(id),title:src.title,author:src.author,inventoryNumber:src.inventoryNumber,bbk:src.bbk,style:src.style||generateBookStyle(),createdAt:src.createdAt||0}; }
function placeBook(data,code,book){ if(!data[code]) data[code]={status:'occupied',books:[]}; data[code].status='occupied'; data[code].books.push(book); }

async function loadShelfFromDb(){
  const fb=fbCtx();
  if(fb){
    try{
      const snap=await fb.api.getDocs(fb.api.collection(fb.db,RACK_COLLECTION));
      const rows=snap.docs.map(d=>({code:d.data().shelf_code,book:toShelfBook(d.data(),d.id)})).filter(r=>r.code).sort((a,b)=>a.book.createdAt-b.book.createdAt);
      const data={}; rows.forEach(r=>placeBook(data,r.code,r.book));
      STATE.shelfDbData=data; LocalDB.set('rsdv_shelf',data); renderShelfMatrix(); return;
    }catch(e){ console.warn('rack load',e); }
  }
  notifyOffline(); STATE.shelfDbData=LocalDB.get('rsdv_shelf',{}); renderShelfMatrix();
}

async function saveBookToDb(){
  const code=document.getElementById('modalCellCode').value;
  const title=document.getElementById('bookTitleInput').value.trim();
  const author=document.getElementById('bookAuthorInput').value.trim();
  const inv=document.getElementById('inventoryNumberInput').value.trim();
  const bbk=document.getElementById('bbkCodeInput').value.trim();
  if(!code||!title||!author||!inv||!bbk){ showToast('Заполните все поля','error'); return; }
  const payload={shelf_code:code,title,author,inventoryNumber:inv,bbk,style:generateBookStyle(),createdAt:Date.now()};
  let id='local_'+Date.now();
  const fb=fbCtx();
  if(fb){ const ref=await fb.api.addDoc(fb.api.collection(fb.db,RACK_COLLECTION),payload); id=ref.id; }
  placeBook(STATE.shelfDbData,code,toShelfBook(payload,id));
  LocalDB.set('rsdv_shelf',STATE.shelfDbData);
  renderShelfMatrix(); openShelfPanel(code);
  ['bookTitleInput','bookAuthorInput','inventoryNumberInput','bbkCodeInput'].forEach(f=>document.getElementById(f).value='');
  showToast(`Книга «${title}» добавлена на полку ${code}`,'success');
}

async function removeBook(code,id){
  if(!confirm('Изъять книгу с полки?')) return;
  const fb=fbCtx();
  if(fb && !String(id).startsWith('local_')) await fb.api.deleteDoc(fb.api.doc(fb.db,RACK_COLLECTION,String(id)));
  const data=STATE.shelfDbData;
  if(data[code]){ data[code].books=data[code].books.filter(b=>String(b.id)!==String(id)); if(!data[code].books.length) delete data[code]; }
  LocalDB.set('rsdv_shelf',data); renderShelfMatrix(); openShelfPanel(code);
}

function renderShelfMatrix(kw=''){
  const grid=document.getElementById('shelfMatrix'); if(!grid) return;
  grid.style.gridTemplateColumns=`repeat(${SHELF_COLS.length}, minmax(84px, 1fr))`;
  grid.innerHTML='';
  const q=kw.toLowerCase().trim();
  SHELF_ROWS.forEach(row=>{
    SHELF_COLS.forEach(col=>{
      const code=`${col}${row}`;
      const cell=document.createElement('div');
      if(MISSING_SHELVES.has(code)){ cell.className='cell-box missing-shelf'; grid.appendChild(cell); return; }
      const books=(STATE.shelfDbData[code]?.books)||[];
      const has=books.length>0;
      let match=false;
      if(q&&has) match=books.some(b=>[b.title,b.author,b.inventoryNumber,b.bbk].some(v=>(v||'').toLowerCase().includes(q)));
      cell.className=`cell-box ${has?'occupied':'empty'}`;
      if(q) cell.classList.add(match?'gold-glow':'search-dim');
      if(has){
        const spines=books.map(b=>{const s=b.style||generateBookStyle(); return `<div class="book-spine" style="background:${s.color};height:${s.height};width:${s.width}"></div>`;}).join('');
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
  const books=(STATE.shelfDbData[code]?.books)||[];
  document.getElementById('shelfBooksOnPanel').innerHTML=books.length?books.map(b=>`<div class="panel-book-item"><div class="panel-book-title">${esc(b.title)}</div><div class="panel-book-author">${esc(b.author)} · Инв: ${esc(b.inventoryNumber)}</div><button class="btn-remove-small" onclick="removeBook('${escA(code)}','${escA(b.id)}')">✕ Изъять</button></div>`).join(''):'<p style="color:var(--muted);font-size:.82rem">Полка пуста</p>';
}
function filterShelfMatrix(){ const inp=document.getElementById('shelfSearchInput'); document.getElementById('searchClearBtn')?.classList.toggle('hidden',!inp.value); renderShelfMatrix(inp.value); }
function clearSearch(){ const inp=document.getElementById('shelfSearchInput'); if(inp){inp.value='';} document.getElementById('searchClearBtn')?.classList.add('hidden'); renderShelfMatrix(''); }

/* ═══════════════════════════════════════
   7. ЗАДАЧИ, КАЛЕНДАРЬ (D&D), ВЫДАЧА КНИГ, ОТЧЁТЫ
   ═══════════════════════════════════════ */
async function loadTasks(){ APP.tasks=await TasksApi.list(); APP.tasks.forEach(t=>{t.id=String(t.id);t.assignees=(t.assignees||[]).map(String);}); }
function updateDashboardMatrix(){
  const my=APP.tasks.filter(t=>(t.assignees||[]).includes(APP.currentUserId));
  ['q1','q2','q3','q4'].forEach(q=>{ const el=document.getElementById('cnt-'+q); if(!el) return; const qt=my.filter(t=>t.quad===q); el.textContent=`${qt.filter(t=>t.status==='done').length}/${qt.length} выполнено`; });
}

function checkReminders(){
  const b=document.getElementById('reminderBanner'); if(!b) return;
  const dueLoans=(APP.loans||[]).filter(l=>!l.returned && l.dueDate && daysUntil(l.dueDate)<=APP.reminderDays);
  if(!dueLoans.length){ b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.innerHTML=`<strong>Позвонить читателю о возврате книги:</strong> ` + dueLoans.map(l=>`${esc(l.readerName)} (${esc(l.phone||'—')}) — «${esc(l.title)}» до ${esc(fmtDate(l.dueDate,{day:'numeric',month:'short'}))}`).join(' · ');
}

function filterTasksByQuad(q){ STATE.activeTaskFilter=STATE.activeTaskFilter===q?null:q; renderTasksList(); switchScreen('tasks-screen'); }
function renderTasksList(){
  const p=document.getElementById('personalTasks'),s=document.getElementById('sharedTasks'); if(!p||!s) return;
  const tasks=STATE.activeTaskFilter?APP.tasks.filter(t=>t.quad===STATE.activeTaskFilter):APP.tasks;
  p.innerHTML=tasks.filter(t=>t.type==='personal').map(taskCard).join('')||'<p class="empty-msg">Нет задач</p>';
  s.innerHTML=tasks.filter(t=>t.type==='shared').map(taskCard).join('')||'<p class="empty-msg">Нет задач</p>';
  updateDashboardMatrix();
}
function taskCard(t){ const d=daysUntil(t.due); return `<div class="task-card${STATE.selectedTaskId===t.id?' active':''}" onclick="openTask('${escA(t.id)}')"><div class="tc-title">${esc(t.title)}</div><div class="tc-meta"><span class="tc-quad" style="background:${quadColor(t.quad)}"></span>${deadlineLabel(d)}</div></div>`; }
function openTask(id){
  STATE.selectedTaskId=id; renderTasksList();
  const t=APP.tasks.find(x=>x.id===id); if(!t) return;
  document.getElementById('taskEmptyState').classList.add('hidden');
  const panel=document.getElementById('taskDetailContent'); panel.classList.remove('hidden');
  panel.innerHTML=`<div class="task-detail-header"><div class="task-detail-title">${esc(t.title)}</div><select class="task-status-select" onchange="changeTaskStatus('${escA(id)}',this.value)"><option value="not-started"${t.status==='not-started'?' selected':''}>Не начата</option><option value="in-progress"${t.status==='in-progress'?' selected':''}>В работе</option><option value="done"${t.status==='done'?' selected':''}>Завершена</option></select></div><div class="task-desc-block">${esc(t.desc||'')}</div><button class="btn-cancel" onclick="deleteTask('${escA(id)}')">Удалить</button>`;
}
async function changeTaskStatus(id,status){ const t=APP.tasks.find(x=>x.id===id); if(!t) return; t.status=status; await TasksApi.update(id,{status}); updateDashboardMatrix(); renderAccountCharts(); }
async function deleteTask(id){ await TasksApi.remove(id); APP.tasks=APP.tasks.filter(t=>t.id!==id); renderTasksList(); }
function toggleSection(id){ const el=document.getElementById(id); if(el) el.style.display=el.style.display==='none'?'flex':'none'; }
function openAddTaskModal(){ document.getElementById('assigneeCheckboxes').innerHTML=APP.employees.map(e=>`<label class="assignee-chk"><input type="checkbox" value="${e.id}"${e.id===APP.currentUserId?' checked':''}> ${esc(employeeFullName(e))}</label>`).join(''); document.getElementById('tCreated').value=new Date().toISOString().split('T')[0]; document.getElementById('addTaskModal').classList.remove('hidden'); }
function closeAddTaskModal(e){ if(!e||e.target===document.getElementById('addTaskModal')) document.getElementById('addTaskModal').classList.add('hidden'); }
async function saveTask(){ const title=document.getElementById('tTitle').value.trim(),due=document.getElementById('tDue').value; if(!title||!due){showToast('Заполните название и дедлайн','error');return;} const assignees=[...document.querySelectorAll('#assigneeCheckboxes input:checked')].map(c=>c.value); const task=await TasksApi.create({title,desc:document.getElementById('tDesc').value.trim(),quad:document.getElementById('tQuad').value,type:document.getElementById('tType').value,status:'not-started',creator:APP.currentUserId,assignees,created:document.getElementById('tCreated').value,due}); APP.tasks.push(task); renderTasksList(); closeAddTaskModal(); }
function renderAccountCharts(){ const d=document.getElementById('donutChart'); if(d) d.innerHTML='—'; }

/* Календарь + навигация + Drag-and-Drop */
function ensureCalendarNavUi(){
  const side=document.querySelector('.cal-sidebar'); if(!side || document.getElementById('calQuickNav')) return;
  const bar=document.createElement('div');
  bar.id='calQuickNav';
  bar.style.cssText='display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;';
  bar.innerHTML=`<button type="button" class="btn-cancel" onclick="changeMonth(-1)">← Пред.</button><button type="button" class="btn-cancel" onclick="goToday()">Сегодня</button><button type="button" class="btn-cancel" onclick="changeMonth(1)">След. →</button>`;
  side.prepend(bar);
}

async function loadEvents(){ APP.events=await EventsApi.list(); APP.events.forEach(e=>e.id=String(e.id)); renderUpcomingEvents(); }
function initCalendarDate(){ const n=new Date(); STATE.calYear=n.getFullYear(); STATE.calMonth=n.getMonth(); }
function changeMonth(dir){ STATE.calMonth+=dir; if(STATE.calMonth>11){STATE.calMonth=0;STATE.calYear++;} if(STATE.calMonth<0){STATE.calMonth=11;STATE.calYear--;} renderCalendar(); }
function goToday(){ initCalendarDate(); renderCalendar(); }

async function moveEventToDate(eventId,newDate){
  const ev=APP.events.find(e=>String(e.id)===String(eventId));
  if(!ev || !newDate || ev.date===newDate) return;
  ev.date=newDate;
  await EventsApi.update(ev.id,{date:newDate});
  renderCalendar(); renderUpcomingEvents();
  showToast(`Мероприятие перенесено на ${fmtDate(newDate)}`,'success');
}

function renderCalendar(){
  const {calYear:y,calMonth:m}=STATE;
  const mNames=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  document.getElementById('calMonthTitle').textContent=`${mNames[m]} ${y}`;
  const first=new Date(y,m,1); let start=first.getDay(); start=start===0?6:start-1;
  const days=new Date(y,m+1,0).getDate();
  const grid=document.getElementById('calGrid'); if(!grid) return;
  grid.innerHTML='';
  for(let i=0;i<start;i++){ const c=document.createElement('div'); c.className='cal-day other-month'; grid.appendChild(c); }
  for(let d=1;d<=days;d++){
    const key=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const evs=APP.events.filter(e=>e.date===key);
    const c=document.createElement('div'); c.className='cal-day';
    c.innerHTML=`<div class="cal-day-num">${d}</div>`+evs.map(e=>`<div class="cal-event-pill" draggable="true" data-event-id="${esc(e.id)}" style="background:${e.bgColor||'#3b82f6'};color:${e.textColor||'#fff'}">${esc(e.title)}</div>`).join('');
    c.addEventListener('dragover',ev=>{ ev.preventDefault(); c.classList.add('drag-over'); });
    c.addEventListener('dragleave',()=>c.classList.remove('drag-over'));
    c.addEventListener('drop',ev=>{
      ev.preventDefault(); c.classList.remove('drag-over');
      const id=ev.dataTransfer?.getData('text/plain')||STATE.draggedEventId;
      if(id) moveEventToDate(id,key);
    });
    c.querySelectorAll('.cal-event-pill').forEach(pill=>{
      pill.addEventListener('dragstart',ev=>{
        STATE.draggedEventId=pill.dataset.eventId;
        ev.dataTransfer?.setData('text/plain',pill.dataset.eventId);
      });
    });
    c.addEventListener('click',()=>{ document.getElementById('evDate').value=key; if(evs[0]) openEventViewModal(evs[0].id); });
    grid.appendChild(c);
  }
}

function addEventLink(){ const d=document.createElement('div'); d.className='ev-link-row'; d.innerHTML='<input class="field-input" type="url" placeholder="https://...">'; document.getElementById('evLinksList').appendChild(d); }
async function saveCalendarEvent(){
  const title=document.getElementById('evTitle').value.trim(), date=document.getElementById('evDate').value;
  if(!title||!date){showToast('Укажите название и дату','error');return;}
  const tags=[...document.querySelectorAll('.ev-tag-chk:checked')].map(x=>x.value);
  const ev=await EventsApi.create({title,date,tags,timeStart:document.getElementById('evStart').value,timeEnd:document.getElementById('evEnd').value,participants:+document.getElementById('evParticipants').value||0,desc:document.getElementById('evDesc').value.trim(),bgColor:document.getElementById('evBgColor').value,textColor:document.getElementById('evTextColor').value,creator:document.getElementById('evAuthor').value||'—'});
  APP.events.push(ev); renderCalendar(); renderUpcomingEvents(); showToast('Мероприятие добавлено','success');
}
function openEventViewModal(id){
  const ev=APP.events.find(e=>e.id===id); if(!ev) return;
  document.getElementById('evViewTitle').textContent=ev.title;
  document.getElementById('evViewBody').innerHTML=`<p>${fmtDate(ev.date)}</p>${renderEventTags(ev.tags)}<p>${esc(ev.desc||'')}</p><div class="form-row" style="margin-top:10px;"><label>Перенести на дату (удобно на телефоне)</label><input type="date" class="field-input" value="${esc(ev.date)}" onchange="moveEventToDate('${escA(ev.id)}',this.value)"></div>`;
  document.getElementById('evDeleteBtn').onclick=()=>deleteEvent(ev.id);
  document.getElementById('eventViewModal').classList.remove('hidden');
}
function closeEventViewModal(){ document.getElementById('eventViewModal').classList.add('hidden'); }
async function deleteEvent(id){ await EventsApi.remove(id); APP.events=APP.events.filter(e=>e.id!==id); closeEventViewModal(); renderCalendar(); renderUpcomingEvents(); }

/* Читатели + Выдача/возврат книг */
function ensureLoansUi(){
  const top=document.querySelector('.readers-topbar'); if(!top || document.getElementById('issueBookBtn')) return;
  const btn=document.createElement('button');
  btn.type='button'; btn.id='issueBookBtn'; btn.className='btn-cancel';
  btn.innerHTML='Выдать книгу';
  btn.onclick=openIssueBookModal;
  top.appendChild(btn);

  const modal=document.createElement('div');
  modal.id='issueBookModal'; modal.className='modal-backdrop hidden';
  modal.onclick=e=>{ if(e.target===modal) modal.classList.add('hidden'); };
  modal.innerHTML=`<div class="modal-card"><div class="modal-header"><h3>Выдача книги</h3><button class="modal-close" onclick="document.getElementById('issueBookModal').classList.add('hidden')">&times;</button></div>
    <div class="form-row-2"><div class="form-row"><label>ФИО читателя *</label><input id="loanReader" class="field-input"></div><div class="form-row"><label>Телефон *</label><input id="loanPhone" class="field-input"></div></div>
    <div class="form-row-2"><div class="form-row"><label>Название книги *</label><input id="loanTitle" class="field-input"></div><div class="form-row"><label>Автор *</label><input id="loanAuthor" class="field-input"></div></div>
    <div class="form-row-2"><div class="form-row"><label>Инв. номер *</label><input id="loanInv" class="field-input"></div><div class="form-row"><label>ББК *</label><input id="loanBbk" class="field-input"></div></div>
    <div class="form-row-2"><div class="form-row"><label>Дата выдачи</label><input id="loanIssueDate" type="date" class="field-input" onchange="recalcLoanDueDate()"></div><div class="form-row"><label>Срок возврата (авто)</label><input id="loanDueDate" type="date" class="field-input"></div></div>
    <div class="form-row"><label>Стандартный срок выдачи (дней)</label><input id="loanPeriodDays" type="number" min="1" max="365" class="field-input" value="${APP.loanDays}" onchange="updateLoanPeriodDays(this.value)"></div>
    <div class="modal-actions"><button type="button" class="btn-add" onclick="saveBookLoan()">Оформить выдачу</button></div></div>`;
  document.body.appendChild(modal);
}
function openIssueBookModal(){
  const today=new Date().toISOString().split('T')[0];
  document.getElementById('loanIssueDate').value=today;
  document.getElementById('loanPeriodDays').value=APP.loanDays;
  recalcLoanDueDate();
  document.getElementById('issueBookModal')?.classList.remove('hidden');
}
function updateLoanPeriodDays(v){
  APP.loanDays=Math.max(1,Number(v)||14);
  LocalDB.set('rsdv_loan_days',APP.loanDays);
  recalcLoanDueDate();
}
function recalcLoanDueDate(){
  const issue=document.getElementById('loanIssueDate')?.value; if(!issue) return;
  const d=new Date(issue+'T00:00:00'); d.setDate(d.getDate()+APP.loanDays);
  document.getElementById('loanDueDate').value=d.toISOString().split('T')[0];
}
async function loadLoans(){ APP.loans=await LoansApi.list(); }
async function saveBookLoan(){
  const rec={
    readerName:document.getElementById('loanReader').value.trim(),
    phone:document.getElementById('loanPhone').value.trim(),
    title:document.getElementById('loanTitle').value.trim(),
    author:document.getElementById('loanAuthor').value.trim(),
    inventoryNumber:document.getElementById('loanInv').value.trim(),
    bbk:document.getElementById('loanBbk').value.trim(),
    issueDate:document.getElementById('loanIssueDate').value,
    dueDate:document.getElementById('loanDueDate').value,
    returned:false,
    returnedAt:null,
  };
  if(!rec.readerName||!rec.title||!rec.dueDate){ showToast('Заполните ФИО, книгу и дату выдачи','error'); return; }
  const created=await LoansApi.create(rec);
  APP.loans.push(created);
  document.getElementById('issueBookModal')?.classList.add('hidden');
  renderLoansTab(); checkReminders(); showToast('Выдача зарегистрирована','success');
}
async function markLoanReturned(id){
  const item=APP.loans.find(l=>String(l.id)===String(id)); if(!item) return;
  item.returned=true; item.returnedAt=new Date().toISOString().split('T')[0];
  await LoansApi.update(item.id,{returned:true,returnedAt:item.returnedAt});
  renderLoansTab(); checkReminders(); showToast('Книга отмечена как возвращённая','success');
}
function renderLoansTab(){
  const el=document.getElementById('loansList'); if(!el) return;
  if(!APP.loans.length){ el.innerHTML='<p class="empty-msg">Нет записей о выдаче книг</p>'; return; }
  el.innerHTML=APP.loans.slice().reverse().map(l=>`<div class="card" style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
    <div><strong>${esc(l.title)}</strong> (${esc(l.author||'')}) · Инв: ${esc(l.inventoryNumber||'—')} · ББК: ${esc(l.bbk||'—')}
      <div style="font-size:.82rem;color:var(--muted)">Читатель: ${esc(l.readerName)} (${esc(l.phone||'—')}) · Выдано: ${esc(fmtDate(l.issueDate,{day:'numeric',month:'short'}))} · Вернуть до: ${esc(fmtDate(l.dueDate,{day:'numeric',month:'short'}))}</div>
    </div>
    ${l.returned?`<span class="badge">Возвращено ${esc(l.returnedAt||'')}</span>`:`<button type="button" class="btn-add" onclick="markLoanReturned('${escA(l.id)}')">Отметить возврат</button>`}
  </div>`).join('');
}

async function loadReaders(){ APP.readers=await ReadersApi.list(); }
function filterReaders(){ renderReadersGrid(document.getElementById('readersSearchInput').value.trim().toLowerCase()); }
function renderReadersGrid(q=''){ const g=document.getElementById('readersGrid'); if(!g) return; const list=q?APP.readers.filter(r=>fullName(r).toLowerCase().includes(q)):APP.readers; g.innerHTML=list.map(r=>`<div class="reader-card" onclick="openReaderModal('${escA(r.id)}')"><div class="rc-photo">${getInitials(fullName(r))}</div><div class="rc-name">${esc(fullName(r))}</div></div>`).join('')||'<p class="empty-msg">Нет читателей</p>'; }
function openReaderModal(id){ const r=APP.readers.find(x=>x.id===id); if(!r) return; document.getElementById('readerModalTitle').textContent=fullName(r); document.getElementById('readerModalBody').innerHTML=`<p>Тел: ${esc(r.phone||'—')}</p><p>Email: ${esc(r.email||'—')}</p>`; document.getElementById('readerModal').classList.remove('hidden'); }
function closeReaderModal(e){ if(!e||e.target===document.getElementById('readerModal')) document.getElementById('readerModal').classList.add('hidden'); }
async function loadPartners(){ APP.partners=await PartnersApi.list(); }
function renderPartnersGrid(){ const g=document.getElementById('partnersGrid'); if(g) g.innerHTML=APP.partners.map(p=>`<div class="partner-card"><div class="pc-org">${esc(p.org)}</div></div>`).join('')||'<p class="empty-msg">Нет партнёров</p>'; }
function switchReadersTab(tab){ ['readers','partners','loans'].forEach(t=>{document.getElementById('tab-content-'+t).classList.toggle('hidden',t!==tab);document.getElementById('tab-'+t).classList.toggle('active',t===tab);}); if(tab==='loans') renderLoansTab(); }
function openAddReaderModal(){ document.getElementById('addReaderModal').classList.remove('hidden'); }
function closeAddReaderModal(e){ if(!e||e.target===document.getElementById('addReaderModal')) document.getElementById('addReaderModal').classList.add('hidden'); }
async function saveReader(){ const last=document.getElementById('rLast').value.trim(),first=document.getElementById('rFirst').value.trim(); if(!last||!first){showToast('Введите ФИ','error');return;} const r=await ReadersApi.create({last,first,middle:document.getElementById('rMiddle').value.trim(),birthDate:document.getElementById('rBirth').value,phone:document.getElementById('rPhone').value.trim(),email:document.getElementById('rEmail').value.trim(),address:document.getElementById('rAddress').value.trim(),clubs:document.getElementById('rClubs').value.split(',').map(s=>s.trim()).filter(Boolean)}); APP.readers.push(r); renderReadersGrid(); closeAddReaderModal(); }

function setReportDateToday(){ const s=new Date().toISOString().split('T')[0]; const i=document.getElementById('reportDate'); if(i) i.value=s; const l=document.getElementById('reportDateLabel'); if(l) l.textContent='Запись за: '+fmtDate(s); }
function addEventRow(){ const d=document.createElement('div'); d.className='event-row'; d.innerHTML='<input class="field-input" type="text" placeholder="Название мероприятия"><input class="field-input" type="number" placeholder="Участников" min="0">'; document.getElementById('eventRows').appendChild(d); }
function addExcursionRow(){ const d=document.createElement('div'); d.className='excursion-row'; d.innerHTML='<input class="field-input" type="number" placeholder="Детей" min="0">'; document.getElementById('excursionRows').appendChild(d); }
async function loadReports(){ APP.dayReports=await ReportsApi.list(); APP.dayReports.forEach(r=>{r.id=String(r.id);r.visitors=Number(r.visitors)||0;r.events=r.events||[];r.excursions=r.excursions||[];}); }
async function saveDayReport(){
  const date=document.getElementById('reportDate').value, visitors=+document.getElementById('visitorsCount').value||0, note=document.getElementById('visitorsNote').value.trim();
  const existing=APP.dayReports.find(r=>r.date===date);
  const rec={date,visitors,note,events:[],excursions:[]};
  if(existing){ Object.assign(existing,rec); await ReportsApi.update(existing.id,rec); }
  else { const cr=await ReportsApi.create(rec); APP.dayReports.push(cr); }
  showToast('Запись дня сохранена','success');
}
function updateReportPeriodOptions(){ const sel=document.getElementById('reportPeriodValue'); if(sel) sel.innerHTML=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'].map((m,i)=>`<option value="${i}">${m}</option>`).join(''); }
function generateReport(){
  const m=+document.getElementById('reportPeriodValue').value, y=+document.getElementById('reportYear').value;
  const md=APP.dayReports.filter(r=>{const d=new Date(r.date);return d.getFullYear()===y&&d.getMonth()===m;});
  const v=md.reduce((s,r)=>s+r.visitors,0);
  document.getElementById('reportTableBody').innerHTML=`<tr><td>${m+1}.${y}</td><td>—</td><td>${v}</td><td>—</td><td>—</td></tr>`;
  document.getElementById('reportResult').classList.remove('hidden');
}
function printReport(){ window.print(); }
function exportCsv(){ const t=document.getElementById('reportTable'); if(!t) return; const csv='\uFEFF'+[...t.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(c=>`"${c.textContent}"`).join(',')).join('\n'); const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); a.download='report.csv'; a.click(); }
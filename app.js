const SUPABASE_URL = 'https://uqoeyuanklntlauyoauw.supabase.co';
const SUPABASE_KEY = 'sb_publishable_wx0GjnYnt56EnoORmhQbqQ_HbReh-ZE';
const OLD_STORAGE_KEY = 'todis_turni_cassa_v2';
const DAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const COLORS = {
    M: 'bg-emerald-100 text-emerald-900 border-emerald-300', P: 'bg-blue-100 text-blue-900 border-blue-300',
    S: 'bg-orange-100 text-orange-900 border-orange-300', R: 'bg-gray-100 text-gray-500 border-gray-200',
    F: 'bg-purple-100 text-purple-900 border-purple-300', ML: 'bg-rose-100 text-rose-900 border-rose-300'
};
const CUSTOM_COLOR = 'bg-indigo-100 text-indigo-900 border-indigo-300';
const DEFAULT_SHIFT_TYPES = [
    { code: 'M', label: 'Mattina', time: '07:30-13:30', hours: 6, slot: 'morning' },
    { code: 'P', label: 'Pomeriggio', time: '14:00-20:00', hours: 6, slot: 'afternoon' },
    { code: 'S', label: 'Spezzato', time: '08:30-13:00 / 16:00-19:30', hours: 8, slot: 'split' },
    { code: 'R', label: 'Riposo', time: 'Riposo', hours: 0, slot: 'rest' },
    { code: 'F', label: 'Ferie', time: 'Ferie', hours: 0, slot: 'leave' },
    { code: 'ML', label: 'Malattia', time: 'Malattia', hours: 0, slot: 'sick' }
];
const TABLES = ['employees', 'employee_private', 'profiles', 'settings', 'schedules', 'week_locks', 'leave_days', 'templates', 'cash_tx', 'cash_closings', 'audit_log'];
const BOSS_TABLES = ['templates', 'cash_tx', 'cash_closings', 'audit_log'];
const ORDER = { employees: ['name', 'id'], employee_private: ['employee_id'], profiles: ['created_at', 'id'], settings: ['id'], schedules: ['week_key', 'employee_id'], week_locks: ['week_key'], leave_days: ['day', 'employee_id'], templates: ['name'], cash_tx: ['date', 'id'], cash_closings: ['date', 'id'], audit_log: ['id'] };

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);

let db = emptyDb();
let me = null;              // profilo dell'utente collegato
let userId = null;
let currentView = 'grid';
let currentWeekKey = getISOWeekKey(new Date());
let selectedDay = (new Date().getDay() + 6) % 7;
let gridMode = 'edit';
let selectedCell = null;
let undoStack = [];
let modalContext = null;
let editingEmpId = null;
let leaveMonthDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let cashChart = null;
let signupMode = false;
let channel = null;
let reloadTimer = null;
let pendingWrites = 0;

function emptyDb() { return Object.fromEntries(TABLES.map(t => [t, []])); }
const isBoss = () => me?.role === 'capo';

/* ---------- utilità ---------- */
function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function localISO(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function getISOWeekKey(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - yearStart) / 86400000 + 1) / 7)).padStart(2, '0')}`;
}
function getWeekDates(weekKey) {
    const [y, w] = weekKey.split('-W').map(Number);
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const monday = new Date(Date.UTC(y, 0, 4 - ((jan4.getUTCDay() || 7) - 1) + (w - 1) * 7));
    return Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86400000).toISOString().slice(0, 10));
}
const fmtEur = n => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(n || 0));
const fmtH = n => `${Math.round(n * 100) / 100}h`;
const signed = n => `${n >= 0 ? '+' : ''}${fmtH(n)}`;
const fmtDay = iso => iso.split('-').reverse().join('/');
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function toast(msg, type = 'info') {
    const el = document.createElement('div');
    const bg = type === 'error' ? 'bg-rose-600' : type === 'success' ? 'bg-todis-green' : 'bg-gray-900';
    el.className = `${bg} text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-lg`;
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3500);
}
function setStatus(text) { $('syncStatus').textContent = text; }

/* ---------- accesso ---------- */
function toggleAuthMode() {
    signupMode = !signupMode;
    $('authTitle').textContent = signupMode ? 'Crea il tuo account' : 'Accedi';
    $('authSubmit').textContent = signupMode ? 'Registrati' : 'Accedi';
    $('authToggle').textContent = signupMode ? 'Hai già un account? Accedi' : 'Non hai un account? Registrati';
    $('authName').classList.toggle('hidden', !signupMode);
    $('authName').required = signupMode;
}
async function submitAuth(ev) {
    ev.preventDefault();
    const email = $('authEmail').value.trim();
    const password = $('authPass').value;
    $('authSubmit').disabled = true;
    const { data, error } = signupMode
        ? await sb.auth.signUp({ email, password, options: { data: { full_name: $('authName').value.trim() }, emailRedirectTo: location.href.split('#')[0] } })
        : await sb.auth.signInWithPassword({ email, password });
    $('authSubmit').disabled = false;
    if (error) return toast(signupMode ? `Registrazione non riuscita: ${error.message}` : 'Email o password non corretti, oppure email da confermare', 'error');
    if (signupMode && !data.session) toast('Controlla la tua email per confermare la registrazione', 'success');
}
async function logout() {
    localStorage.removeItem(`todis_cache_${userId}`);
    await sb.auth.signOut();
}
function showScreen(name) {
    $('authBox').classList.toggle('hidden', name !== 'auth');
    $('waitBox').classList.toggle('hidden', name !== 'wait');
    const inApp = name === 'app';
    document.body.classList.toggle('logged', inApp);
    $('mainNav').classList.toggle('hidden', !inApp);
    $('mainNav').classList.toggle('flex', inApp);
    $('btnLogout').classList.toggle('hidden', name === 'auth');
    if (!inApp) document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
}

/* ---------- dati ---------- */
async function fetchAll(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        let q = sb.from(table).select('*');
        for (const col of ORDER[table]) q = q.order(col, { ascending: table !== 'audit_log' });
        const { data, error } = await q.range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000 || table === 'audit_log') return table === 'audit_log' ? rows.slice(0, 200) : rows;
    }
}
async function reloadAll() {
    if (!userId) return;
    try {
        const { data: profile, error } = await sb.from('profiles').select('*').eq('id', userId).single();
        if (error) throw error;
        me = profile;
        if (me.role === 'attesa') { db = emptyDb(); localStorage.removeItem(`todis_cache_${userId}`); setStatus(me.email); return showScreen('wait'); }
        const wanted = TABLES.filter(t => isBoss() || !BOSS_TABLES.includes(t));
        const results = await Promise.all(wanted.map(fetchAll));
        db = emptyDb();
        wanted.forEach((t, i) => db[t] = results[i]);
        localStorage.setItem(`todis_cache_${userId}`, JSON.stringify({ me, db }));
        setStatus(`Sincronizzato ${new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })} • ${isBoss() ? 'Capo' : 'Dipendente'}`);
    } catch (e) {
        console.warn(e);
        const cached = localStorage.getItem(`todis_cache_${userId}`);
        if (!cached) { setStatus('Impossibile caricare i dati'); return toast('Connessione non riuscita', 'error'); }
        ({ me, db } = JSON.parse(cached));
        setStatus('Senza connessione: sola lettura, dati salvati');
    }
    showScreen('app');
    buildNav();
    render();
}
function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => pendingWrites ? scheduleReload() : reloadAll(), 500);
}
/* Ogni scrittura va subito sul database; se fallisce si ricaricano i dati veri. */
async function write(...queries) {
    pendingWrites++;
    setStatus('Salvataggio…');
    let failed = null;
    for (const q of queries) {
        const { error } = await q;
        if (error) { failed = error; break; }
    }
    pendingWrites--;
    if (failed) { console.warn(failed); toast(`Non salvato: ${failed.message}`, 'error'); }
    scheduleReload();
    return !failed;
}
const logAudit = (action, detail) => sb.from('audit_log').insert({ actor: me.full_name || me.email, action, detail }).then(({ error }) => error && console.warn(error));

function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel('todis-live').on('postgres_changes', { event: '*', schema: 'public' }, scheduleReload).subscribe();
}
sb.auth.onAuthStateChange((event, session) => {
    const id = session?.user?.id || null;
    if (id === userId && event !== 'INITIAL_SESSION') return;
    userId = id;
    setTimeout(() => {
        if (!userId) { me = null; db = emptyDb(); undoStack = []; setStatus(''); return showScreen('auth'); }
        subscribe();
        reloadAll();
    }, 0);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && userId) scheduleReload(); });
window.addEventListener('online', scheduleReload);

/* ---------- letture ---------- */
const settings = () => db.settings[0] || {};
const shiftTypes = () => settings().shift_types?.length ? settings().shift_types : DEFAULT_SHIFT_TYPES;
function getShiftMeta(code) {
    if (!code) return { code: '', label: '—', time: '—', hours: 0, slot: 'none', color: 'bg-white text-gray-300 border-dashed border-gray-300' };
    const st = shiftTypes().find(s => s.code === code) || { code, label: code, time: code, hours: 0, slot: 'custom' };
    return { ...st, color: COLORS[code] || CUSTOM_COLOR };
}
const empById = id => db.employees.find(e => e.id === id);
const priv = id => db.employee_private.find(p => p.employee_id === id) || { contract_hours: 40, hourly_rate: 0, phone: '', annual_leave_days: 26, bank_adjustments: {} };
const myEmployees = () => isBoss() ? db.employees : db.employees.filter(e => e.id === me.employee_id);
const isLocked = wk => db.week_locks.some(l => l.week_key === wk);
const scheduleRow = (wk, empId) => db.schedules.find(s => s.week_key === wk && s.employee_id === empId);
const leaveOn = (empId, date) => db.leave_days.find(l => l.employee_id === empId && l.day === date);
/* turno effettivo: un'assenza approvata copre il turno previsto */
function effectiveWeek(wk, empId) {
    const dates = getWeekDates(wk);
    const planned = scheduleRow(wk, empId)?.days || Array(7).fill('');
    return dates.map((date, i) => {
        const l = leaveOn(empId, date);
        return l?.status === 'approvata' ? l.code : planned[i];
    });
}
const hoursOf = codes => codes.reduce((s, c) => s + getShiftMeta(c).hours, 0);
const covers = (code, slot) => { const s = getShiftMeta(code).slot; return s === slot || s === 'split'; };

/* ---------- navigazione ---------- */
function buildNav() {
    const items = isBoss()
        ? [['grid', 'Turni'], ['history', 'Ore'], ['leave', 'Ferie'], ['employees', 'Staff'], ['cash', 'Cassa'], ['backup', 'Setup']]
        : [['grid', 'Turni'], ['history', 'Le mie ore'], ['leave', 'Ferie']];
    if (!items.some(([v]) => v === currentView)) currentView = 'grid';
    $('mainNav').innerHTML = items.map(([v, label]) =>
        `<button onclick="switchView('${v}')" class="px-2.5 py-2 rounded-xl text-xs font-bold ${v === currentView ? 'bg-white text-todis-green' : 'bg-white/15 text-white'}">${label}</button>`).join('');
    document.querySelectorAll('.boss-only').forEach(el => el.style.display = isBoss() ? '' : 'none');
    document.querySelectorAll('.dip-only').forEach(el => el.style.display = isBoss() ? 'none' : '');
}
function switchView(v) {
    currentView = v;
    selectedCell = null;
    buildNav();
    render();
}
function render() {
    document.querySelectorAll('.view').forEach(el => el.classList.toggle('hidden', el.id !== `view-${currentView}`));
    $('headerStoreTitle').textContent = `${settings().store_name || 'Todis'} — Turni & Cassa`;
    ({ grid: renderGrid, history: renderHistoryView, leave: renderLeave, employees: renderEmployees, cash: renderCashView, backup: renderSettingsView })[currentView]();
}

/* ---------- griglia ---------- */
function changeWeek(delta) {
    const d = new Date(getWeekDates(currentWeekKey)[0] + 'T12:00:00');
    d.setDate(d.getDate() + delta * 7);
    currentWeekKey = getISOWeekKey(d);
    selectedCell = null;
    render();
}
function goToday() {
    currentWeekKey = getISOWeekKey(new Date());
    selectedDay = (new Date().getDay() + 6) % 7;
    selectedCell = null;
    render();
}
function selectDay(i) { selectedDay = i; renderGrid(); }
function setGridMode(m) { gridMode = m; selectedCell = null; renderGrid(); }

function cellButton(emp, d, code, locked, big) {
    const meta = getShiftMeta(code);
    const sel = selectedCell?.empId === emp.id && selectedCell?.date === getWeekDates(currentWeekKey)[d];
    const text = ['rest', 'leave', 'sick', 'none'].includes(meta.slot)
        ? `<div>${esc(meta.label)}</div>`
        : String(meta.time).split('/').map(p => `<div class="whitespace-nowrap">${esc(p.trim())}</div>`).join('');
    const drag = isBoss() && !locked ? `draggable="true" ondragstart="onDragStart('${emp.id}',${d})" ondragover="event.preventDefault()" ondrop="onDrop(event,'${emp.id}',${d})"` : '';
    return `<button ${drag} ${isBoss() ? `onclick="onCellClick('${emp.id}',${d})"` : ''}
        class="${big ? 'min-h-[52px] w-36' : 'min-h-[64px] w-full'} leading-tight px-1.5 py-1.5 rounded-xl border-2 text-xs font-extrabold flex flex-col items-center justify-center ${meta.color} ${sel ? 'swap-selected' : ''}">
        ${text}${meta.hours > 0 ? `<div class="text-[10px] font-semibold opacity-70">${fmtH(meta.hours)}</div>` : ''}</button>`;
}

function renderGrid() {
    const dates = getWeekDates(currentWeekKey);
    const locked = isLocked(currentWeekKey);
    const today = localISO();
    $('weekTitle').textContent = `Settimana ${Number(currentWeekKey.split('-W')[1])}${locked ? ' 🔒' : ''}`;
    $('weekDatesLabel').textContent = `${fmtDay(dates[0])} – ${fmtDay(dates[6])}`;
    $('btnWeekLock').textContent = locked ? 'Sblocca sett.' : 'Blocca sett.';
    $('btnUndo').disabled = !undoStack.length;
    ['edit', 'swap', 'copy'].forEach(m => $(`mode-${m}`).className = `btn ${m === gridMode ? 'btn-g' : 'bg-white'}`);

    $('gridHead').innerHTML = `<th class="py-3 px-4 text-left w-52 sticky left-0 bg-todis-green z-10">Dipendente</th>` +
        dates.map((date, i) => `<th class="py-3 px-2 text-center ${date === today ? 'bg-todis-orange' : ''}">${DAYS[i]} ${date.slice(8)}</th>`).join('');

    const weeks = Object.fromEntries(db.employees.map(e => [e.id, effectiveWeek(currentWeekKey, e.id)]));
    const hoursLabel = e => {
        if (isBoss()) return `${fmtH(hoursOf(weeks[e.id]))} / ${fmtH(priv(e.id).contract_hours)}`;
        return fmtH(hoursOf(weeks[e.id]));
    };
    $('scheduleBody').innerHTML = db.employees.map(emp => `<tr class="${emp.id === me.employee_id ? 'bg-todis-greenLight' : ''}">
        <td class="py-2 px-4 sticky left-0 bg-white z-10 border-r"><div class="font-extrabold text-sm">${esc(emp.name)}</div><div class="text-[11px] text-gray-500">${esc(emp.dept)} • <span class="font-bold text-todis-green">${hoursLabel(emp)}</span></div></td>
        ${weeks[emp.id].map((code, d) => `<td class="p-1 ${dates[d] === today ? 'bg-orange-50' : ''}">${cellButton(emp, d, code, locked)}</td>`).join('')}</tr>`).join('')
        || '<tr><td colspan="8" class="p-6 text-center text-sm text-gray-500">Nessun dipendente. Aggiungili in Staff, oppure importa i dati in Setup.</td></tr>';

    $('dayPicker').innerHTML = dates.map((date, i) => `<button onclick="selectDay(${i})" class="rounded-xl py-1.5 text-[11px] font-bold ${i === selectedDay ? 'bg-todis-green text-white' : date === today ? 'bg-orange-100' : 'bg-gray-100'}">${DAYS[i]}<br><span class="text-sm">${date.slice(8)}</span></button>`).join('');
    $('dayList').innerHTML = db.employees.map(emp => `<div class="flex items-center justify-between gap-2 px-3 py-2 ${emp.id === me.employee_id ? 'bg-todis-greenLight' : ''}">
        <div class="min-w-0"><div class="font-extrabold text-sm truncate">${esc(emp.name)}</div><div class="text-[11px] text-gray-500">${esc(emp.dept)} • ${hoursLabel(emp)}</div></div>
        ${cellButton(emp, selectedDay, weeks[emp.id][selectedDay], locked, true)}</div>`).join('') || '<p class="p-4 text-sm text-gray-500">Nessun dipendente.</p>';

    if (isBoss()) {
        const conflicts = [];
        let covered = 0;
        for (let d = 0; d < 7; d++) {
            for (const [slot, name] of [['morning', 'mattina'], ['afternoon', 'pomeriggio']]) {
                if (db.employees.some(e => e.dept === 'Cassa' && covers(weeks[e.id][d], slot))) covered++;
                else conflicts.push(`${DAYS[d]} ${name}: nessuno in Cassa`);
            }
        }
        for (const e of db.employees) {
            const h = hoursOf(weeks[e.id]), max = priv(e.id).contract_hours;
            if (h > max) conflicts.push(`${e.name}: ${fmtH(h)} su ${fmtH(max)} di contratto`);
        }
        const planned = db.schedules.some(s => s.week_key === currentWeekKey);
        const list = planned ? conflicts : [];
        $('conflictsBox').classList.toggle('hidden', !list.length);
        $('conflictsTitle').textContent = `${list.length === 1 ? '1 avviso' : list.length + ' avvisi'} su copertura e ore`;
        $('conflictsList').innerHTML = list.map(c => `<li>${esc(c)}</li>`).join('');
        const todayIdx = getWeekDates(getISOWeekKey(new Date())).indexOf(today);
        const working = db.employees.filter(e => getShiftMeta(effectiveWeek(getISOWeekKey(new Date()), e.id)[todayIdx]).hours > 0).length;
        $('kpis').innerHTML = [`Ore settimana: ${fmtH(db.employees.reduce((s, e) => s + hoursOf(weeks[e.id]), 0))}`, `In turno oggi: ${working}`, `Copertura cassa: ${covered}/14`]
            .map(t => `<span class="card px-3 py-2">${t}</span>`).join('');
    }
    renderTodayTab();
}

/* ---------- modifiche ai turni (solo capo) ---------- */
/* stato di una cella: turno previsto + eventuale assenza */
function snapshot(empId, date) {
    const wk = getISOWeekKey(new Date(date + 'T12:00:00'));
    const idx = getWeekDates(wk).indexOf(date);
    const leave = leaveOn(empId, date);
    return { empId, date, planned: scheduleRow(wk, empId)?.days[idx] || '', leave: leave ? { ...leave } : null };
}
const effectiveCode = s => s.leave?.status === 'approvata' ? s.leave.code : s.planned;
function withCode(s, code) {
    if (code === 'F' || code === 'ML') return { ...s, leave: { employee_id: s.empId, day: s.date, code, status: 'approvata' } };
    return { ...s, planned: code, leave: s.leave?.status === 'approvata' ? null : s.leave };
}
/* applica un gruppo di celle: aggiorna la memoria, poi il database */
function putCells(cells) {
    const queries = [];
    const touched = new Map();
    for (const c of cells) {
        const wk = getISOWeekKey(new Date(c.date + 'T12:00:00'));
        let row = scheduleRow(wk, c.empId);
        if (!row) { row = { week_key: wk, employee_id: c.empId, days: Array(7).fill('') }; db.schedules.push(row); }
        row.days = [...row.days];
        row.days[getWeekDates(wk).indexOf(c.date)] = c.planned;
        touched.set(`${wk}|${c.empId}`, row);
        db.leave_days = db.leave_days.filter(l => !(l.employee_id === c.empId && l.day === c.date));
        if (c.leave) {
            db.leave_days.push(c.leave);
            queries.push(sb.from('leave_days').upsert(c.leave));
        } else queries.push(sb.from('leave_days').delete().match({ employee_id: c.empId, day: c.date }));
    }
    queries.unshift(sb.from('schedules').upsert([...touched.values()]));
    return write(...queries);
}
function editCells(changes, action, detail) {
    if (changes.some(([s]) => isLocked(getISOWeekKey(new Date(s.date + 'T12:00:00'))))) { toast('Settimana bloccata', 'error'); return false; }
    undoStack.push(changes.map(([before]) => before));
    putCells(changes.map(([before, code]) => withCode(before, code)));
    logAudit(action, detail);
    render();
    return true;
}
function undoLastAction() {
    const last = undoStack.at(-1);
    if (!last) return;
    if (last.some(s => isLocked(getISOWeekKey(new Date(s.date + 'T12:00:00'))))) return toast('Settimana bloccata', 'error');
    undoStack.pop();
    putCells(last.filter(s => empById(s.empId)));
    logAudit('UNDO', last.map(s => `${empById(s.empId)?.name} ${fmtDay(s.date)}`).join(', '));
    render();
}
function swapCells(a, b) {
    const sa = snapshot(a.empId, a.date), sbb = snapshot(b.empId, b.date);
    editCells([[sa, effectiveCode(sbb)], [sbb, effectiveCode(sa)]], 'SWAP_SHIFT',
        `${empById(a.empId).name} ${fmtDay(a.date)} <-> ${empById(b.empId).name} ${fmtDay(b.date)}`);
}
let dragSrc = null;
function onDragStart(empId, d) { dragSrc = { empId, date: getWeekDates(currentWeekKey)[d] }; }
function onDrop(ev, empId, d) {
    ev.preventDefault();
    const target = { empId, date: getWeekDates(currentWeekKey)[d] };
    if (dragSrc && (dragSrc.empId !== target.empId || dragSrc.date !== target.date)) swapCells(dragSrc, target);
    dragSrc = null;
}
function onCellClick(empId, d) {
    if (isLocked(currentWeekKey)) return toast('Settimana bloccata', 'error');
    const cell = { empId, date: getWeekDates(currentWeekKey)[d] };
    if (gridMode === 'edit') return openShiftModal(empId, d);
    if (!selectedCell) {
        selectedCell = cell;
        toast(gridMode === 'copy' ? 'Turno copiato: tocca la destinazione' : 'Tocca il secondo turno');
        return renderGrid();
    }
    const src = selectedCell;
    if (gridMode === 'swap') { selectedCell = null; return swapCells(src, cell); }
    editCells([[snapshot(cell.empId, cell.date), effectiveCode(snapshot(src.empId, src.date))]], 'COPY_SHIFT', `${empById(cell.empId).name} ${fmtDay(cell.date)}`);
}

function openModal(id) { $(id).classList.remove('hidden'); $(id).classList.add('flex'); if (window.lucide) lucide.createIcons(); }
function closeModal(id) { $(id).classList.add('hidden'); $(id).classList.remove('flex'); }
const closeShiftModal = () => closeModal('shiftModal');
const closeHoursModal = () => closeModal('hoursModal');

function openShiftModal(empId, d) {
    const emp = empById(empId);
    const date = getWeekDates(currentWeekKey)[d];
    modalContext = { empId, date, dayIdx: d };
    $('shiftModalTitle').textContent = `${emp.name} — ${DAYS[d]} ${fmtDay(date)}`;
    $('shiftModalSub').textContent = `${emp.dept} • Attuale: ${getShiftMeta(effectiveCode(snapshot(empId, date))).label}`;
    $('shiftModalOptions').innerHTML = shiftTypes().map(st => `
        <button onclick="applyShiftCode('${esc(st.code)}')" class="p-2.5 rounded-xl border text-left text-xs font-bold ${getShiftMeta(st.code).color}">
            <div>${esc(st.code)} — ${esc(st.label)}</div><div class="text-[10px] opacity-80">${esc(st.time)} (${fmtH(st.hours)})</div></button>`).join('');
    renderSubstitutes();
    openModal('shiftModal');
}
function applyShiftCode(code) {
    const { empId, date } = modalContext;
    closeShiftModal();
    editCells([[snapshot(empId, date), code]], 'EDIT_SHIFT', `${empById(empId).name} ${fmtDay(date)} -> ${code}`);
}
function markAbsentAndFindSub(code) {
    const { empId, date } = modalContext;
    if (editCells([[snapshot(empId, date), code]], 'ABSENCE', `${empById(empId).name} ${fmtDay(date)} -> ${code}`)) renderSubstitutes();
}
/* il turno da coprire è quello previsto, anche dopo aver segnato l'assenza */
function renderSubstitutes() {
    const { empId, date, dayIdx } = modalContext;
    const absent = empById(empId);
    const needed = snapshot(empId, date).planned;
    const meta = getShiftMeta(needed);
    const box = $('substituteCandidates');
    if (!meta.hours) { box.innerHTML = '<p class="text-xs text-gray-500">Nessun turno di lavoro da coprire in questo giorno.</p>'; return; }
    const list = db.employees.filter(e => e.id !== empId)
        .map(e => {
            const week = effectiveWeek(currentWeekKey, e.id);
            const code = week[dayIdx], hours = hoursOf(week), max = priv(e.id).contract_hours;
            return { e, code, hours, max, score: (e.dept === absent.dept ? 30 : 0) + (hours + meta.hours <= max ? 15 : 0) };
        })
        .filter(c => c.code === 'R' || c.code === '')
        .sort((a, b) => b.score - a.score);
    box.innerHTML = list.map(c => `<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-gray-50 border text-xs">
        <div><span class="font-bold">${esc(c.e.name)}</span> <span class="text-gray-500">(${esc(c.e.dept)} • ${fmtH(c.hours)}/${fmtH(c.max)})</span></div>
        <button onclick="assignSubstitute('${c.e.id}')" class="btn btn-g">Assegna ${esc(needed)}</button></div>`).join('')
        || '<p class="text-xs text-gray-500">Nessuno libero quel giorno.</p>';
}
function assignSubstitute(subId) {
    const { empId, date } = modalContext;
    const needed = snapshot(empId, date).planned;
    closeShiftModal();
    if (editCells([[snapshot(subId, date), needed]], 'SUBSTITUTE', `${empById(subId).name} ${fmtDay(date)} <- ${needed}`)) toast('Sostituto assegnato', 'success');
}
function toggleWeekLock() {
    const locked = isLocked(currentWeekKey);
    db.week_locks = locked ? db.week_locks.filter(l => l.week_key !== currentWeekKey) : [...db.week_locks, { week_key: currentWeekKey }];
    write(locked ? sb.from('week_locks').delete().eq('week_key', currentWeekKey) : sb.from('week_locks').upsert({ week_key: currentWeekKey }));
    logAudit('LOCK_WEEK', `${currentWeekKey}: ${locked ? 'sbloccata' : 'bloccata'}`);
    renderGrid();
}
function replaceWeek(rows, action, detail) {
    const dates = getWeekDates(currentWeekKey);
    undoStack.push(rows.flatMap(r => dates.map(date => snapshot(r.employee_id, date))));
    db.schedules = db.schedules.filter(s => !(s.week_key === currentWeekKey && rows.some(r => r.employee_id === s.employee_id))).concat(rows);
    write(sb.from('schedules').upsert(rows));
    logAudit(action, detail);
    renderGrid();
}
/* quanti turni M/P e spezzati servono per avvicinarsi al contratto senza superarlo */
function weekMix(contract) {
    const h = code => getShiftMeta(code).hours;
    const short = Math.max(h('M'), h('P')), long = h('S');
    let best = { days: 0, split: 0, hours: 0 };
    for (let days = 1; days <= 6; days++) for (let split = 0; split <= days; split++) {
        const hours = (days - split) * short + split * long;
        if (hours <= contract && (hours > best.hours || (hours === best.hours && split < best.split))) best = { days, split, hours };
    }
    return best;
}
function autoGenerateWeek() {
    if (isLocked(currentWeekKey)) return toast('Settimana bloccata', 'error');
    if (!db.employees.length) return toast('Aggiungi prima i dipendenti', 'error');
    if (db.schedules.some(s => s.week_key === currentWeekKey) && !confirm('Sostituire i turni di questa settimana?')) return;
    const dates = getWeekDates(currentWeekKey);
    const cover = {};   // reparto -> per giorno {m, p}
    const rows = [...db.employees].sort((a, b) => priv(b.id).contract_hours - priv(a.id).contract_hours).map((emp, n0) => {
        const c = cover[emp.dept] ||= dates.map(() => ({ m: 0, p: 0 }));
        const absent = dates.map(d => leaveOn(emp.id, d)?.status === 'approvata');
        const mix = weekMix(priv(emp.id).contract_hours);
        const days = Array(7).fill('R');
        const chosen = [0, 1, 2, 3, 4, 5, 6]
            .sort((a, b) => (c[a].m + c[a].p) - (c[b].m + c[b].p) || (a + 7 - n0 * 2 % 7) % 7 - (b + 7 - n0 * 2 % 7) % 7)
            .slice(0, mix.days);
        chosen.forEach((d, n) => {
            const code = n < mix.split ? 'S' : c[d].m <= c[d].p ? 'M' : 'P';
            days[d] = code;           // il turno previsto resta anche se c'è un'assenza
            if (!absent[d]) { if (code !== 'P') c[d].m++; if (code !== 'M') c[d].p++; }
        });
        return { week_key: currentWeekKey, employee_id: emp.id, days };
    });
    replaceWeek(rows, 'AUTO_GEN', currentWeekKey);
    toast('Turni generati: controlla gli avvisi', 'success');
}
function saveCurrentWeekTemplate() {
    const cells = Object.fromEntries(db.schedules.filter(s => s.week_key === currentWeekKey).map(s => [s.employee_id, s.days]));
    if (!Object.keys(cells).length) return toast('Questa settimana è vuota', 'error');
    const name = prompt('Nome modello settimana:', 'Standard Negozio')?.trim();
    if (!name) return;
    write(sb.from('templates').upsert({ name, cells })).then(ok => ok && toast(`Modello "${name}" salvato`, 'success'));
}
function applySavedTemplate() {
    const names = db.templates.map(t => t.name);
    if (!names.length) return toast('Nessun modello salvato', 'error');
    const name = prompt(`Modelli disponibili: ${names.join(', ')}`, names[0]);
    const tpl = db.templates.find(t => t.name === name);
    if (!tpl) return;
    if (isLocked(currentWeekKey)) return toast('Settimana bloccata', 'error');
    const rows = db.employees.filter(e => tpl.cells[e.id]).map(e => ({ week_key: currentWeekKey, employee_id: e.id, days: tpl.cells[e.id] }));
    if (rows.length) replaceWeek(rows, 'APPLY_TEMPLATE', name);
}

/* ---------- in negozio ---------- */
function renderTodayTab() {
    const inp = $('todayDateInput');
    if (!inp.value) inp.value = localISO();
    const wk = getISOWeekKey(new Date(inp.value + 'T12:00:00'));
    const idx = getWeekDates(wk).indexOf(inp.value);
    const cols = [['Mattina', []], ['Pomeriggio', []], ['Spezzato / Altri', []], ['Riposo / Assenti', []]];
    for (const emp of db.employees) {
        const meta = getShiftMeta(effectiveWeek(wk, emp.id)[idx]);
        if (meta.slot === 'none') continue;
        const col = meta.slot === 'morning' ? 0 : meta.slot === 'afternoon' ? 1 : meta.hours > 0 || meta.slot === 'split' ? 2 : 3;
        cols[col][1].push({ emp, meta });
    }
    $('todayColumns').innerHTML = cols.map(([title, list]) => `<div class="space-y-2">
        <h4 class="text-xs font-extrabold uppercase text-gray-500">${title} (${list.length})</h4>
        ${list.map(({ emp, meta }) => `<div class="p-2.5 rounded-xl border ${meta.color} flex items-center justify-between text-xs">
            <div><div class="font-bold">${esc(emp.name)}</div><div class="opacity-80">${esc(emp.dept)} • ${esc(meta.time)}</div></div>
            ${isBoss() && priv(emp.id).phone ? `<a href="tel:+${priv(emp.id).phone.replace(/\D/g, '')}" class="px-2 py-1 rounded bg-white/80 text-gray-900 font-bold">Chiama</a>` : ''}</div>`).join('')
            || '<p class="text-xs text-gray-400">Nessuno</p>'}</div>`).join('');
}

/* ---------- ore ---------- */
function monthBank(empId, month) {
    let worked = 0, target = 0;
    for (const row of db.schedules.filter(s => s.employee_id === empId)) {
        const dates = getWeekDates(row.week_key);
        if (dates[3].slice(0, 7) !== month || !row.days.some(Boolean)) continue;
        // le assenze approvate valgono quanto il turno previsto
        worked += hoursOf(row.days);
        target += Number(priv(empId).contract_hours);
    }
    const adj = Number(priv(empId).bank_adjustments?.[month] || 0);
    return { worked, target, adj, diff: worked - target + adj };
}
const selectedEmployee = () => empById($('histEmpSelect').value) || myEmployees()[0];
function renderHistoryView() {
    const sel = $('histEmpSelect');
    const prev = sel.value;
    sel.innerHTML = myEmployees().map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('');
    if (myEmployees().some(e => e.id === prev)) sel.value = prev;
    const emp = selectedEmployee();
    const month = getWeekDates(currentWeekKey)[3].slice(0, 7);
    $('bankMonthLabel').textContent = month.split('-').reverse().join('/');
    $('cardStore').textContent = settings().store_name || '';
    $('cardName').textContent = emp?.name || 'Account non collegato a un dipendente';
    $('cardMeta').textContent = emp ? `${emp.dept} • Settimana ${currentWeekKey.split('-W')[1]} (${fmtDay(getWeekDates(currentWeekKey)[0])})` : '';
    const week = emp ? effectiveWeek(currentWeekKey, emp.id) : [];
    $('cardDays').innerHTML = `<div class="flex justify-between no-print" data-html2canvas-ignore><button onclick="changeWeek(-1)" class="btn">‹ Precedente</button><button onclick="changeWeek(1)" class="btn">Successiva ›</button></div>` +
        week.map((code, i) => { const m = getShiftMeta(code); return `<div class="flex justify-between gap-2 p-2.5 rounded-xl bg-white border text-xs"><b>${DAYS[i]}</b><span class="font-semibold">${esc(m.time)}</span><b class="text-todis-green">${fmtH(m.hours)}</b></div>`; }).join('');
    $('cardTotal').textContent = fmtH(hoursOf(week));
    $('bankBody').innerHTML = myEmployees().map(e => {
        const b = monthBank(e.id, month);
        return `<tr><td class="py-2 font-bold">${esc(e.name)}</td><td class="text-right px-2">${fmtH(b.worked)}</td><td class="text-right px-2">${fmtH(b.target)}</td>
            <td class="text-right px-2">${isBoss() ? `<input type="number" step="0.5" value="${b.adj}" onchange="setBankAdj('${e.id}','${month}',this.value)" class="w-20 px-2 py-1 border rounded text-right text-xs">` : fmtH(b.adj)}</td>
            <td class="text-right font-bold ${b.diff >= 0 ? 'text-emerald-700' : 'text-rose-700'}">${signed(b.diff)}</td></tr>`;
    }).join('');
    $('myPay').textContent = !isBoss() && emp ? `La tua paga oraria: ${fmtEur(priv(emp.id).hourly_rate)}` : '';
}
function setBankAdj(empId, month, val) {
    const bank_adjustments = { ...priv(empId).bank_adjustments, [month]: Number(val || 0) };
    write(sb.from('employee_private').update({ bank_adjustments }).eq('employee_id', empId));
    logAudit('BANK_ADJ', `${empById(empId).name} ${month}: ${val}h`);
}
function buildWhatsAppMessage(emp) {
    const week = effectiveWeek(currentWeekKey, emp.id);
    const lines = week.map((c, i) => `${DAYS[i]}: ${getShiftMeta(c).time}`).join('\n');
    const total = hoursOf(week);
    const bank = $('waIncludeBank').checked ? `\nSaldo sett. vs contratto: ${signed(total - priv(emp.id).contract_hours)}` : '';
    return `${settings().store_name} — Turni ${currentWeekKey}\n${emp.name}\n\n${lines}\n\nTotale: ${fmtH(total)}${bank}`;
}
const waUrl = e => `https://wa.me/${(priv(e.id).phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(buildWhatsAppMessage(e))}`;
function sendCurrentEmployeeWhatsApp() {
    const emp = selectedEmployee();
    if (emp) window.open(waUrl(emp), '_blank', 'noopener');
}
function openWhatsAppQueue() {
    for (const emp of db.employees) {
        if (!confirm(`Aprire WhatsApp per ${emp.name}?`)) break;
        window.open(waUrl(emp), '_blank', 'noopener');
    }
}
async function savePNG(el, name) {
    if (!window.html2canvas) return toast('Serve la connessione per creare il PNG', 'error');
    const hidden = el.classList.contains('hidden') || getComputedStyle(el).display === 'none';
    const old = el.getAttribute('style');
    if (hidden) el.setAttribute('style', 'display:block;width:1100px');
    const canvas = await html2canvas(el, { scale: 2 });
    if (hidden) old ? el.setAttribute('style', old) : el.removeAttribute('style');
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = name;
    a.click();
}
const downloadCardPNG = () => savePNG($('employeeCard'), `turni_${currentWeekKey}.png`);
const downloadGroupPNG = () => savePNG($('gridCaptureArea'), `griglia_${currentWeekKey}.png`);

/* ---------- ferie ---------- */
function shiftLeaveMonth(delta) {
    leaveMonthDate = new Date(leaveMonthDate.getFullYear(), leaveMonthDate.getMonth() + delta, 1);
    renderLeave();
}
const usedLeave = (empId, year) => db.leave_days.filter(l => l.employee_id === empId && l.code === 'F' && l.status === 'approvata' && l.day.startsWith(year)).length;
function renderLeave() {
    const year = String(new Date().getFullYear());
    if (!isBoss() && me.employee_id) $('leaveCount').textContent = `Ferie ${year}: ${usedLeave(me.employee_id, year)} usate su ${priv(me.employee_id).annual_leave_days}`;
    $('reqTitle').textContent = isBoss() ? 'Richieste da approvare' : 'Le mie richieste e ferie';
    const mine = isBoss()
        ? db.leave_days.filter(l => l.status === 'richiesta')
        : db.leave_days.filter(l => l.employee_id === me.employee_id && l.day >= `${year}-01-01`);
    $('leaveRequests').innerHTML = mine.map(l => `<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-gray-50 border text-xs">
        <div><b>${esc(empById(l.employee_id)?.name)}</b> • ${fmtDay(l.day)} • ${l.code === 'F' ? 'Ferie' : 'Malattia'} <span class="${l.status === 'approvata' ? 'text-emerald-700' : 'text-amber-700'} font-bold">${l.status}</span></div>
        <div class="flex gap-1">${isBoss() ? `<button onclick="decideLeave('${l.employee_id}','${l.day}',true)" class="btn btn-g">Approva</button><button onclick="decideLeave('${l.employee_id}','${l.day}',false)" class="btn btn-r">Rifiuta</button>`
            : l.status === 'richiesta' ? `<button onclick="decideLeave('${l.employee_id}','${l.day}',false)" class="btn btn-r">Annulla</button>` : ''}</div></div>`).join('')
        || '<p class="text-xs text-gray-400">Nessuna.</p>';
    if (!isBoss()) return;

    const y = leaveMonthDate.getFullYear(), m = leaveMonthDate.getMonth();
    $('leaveMonthLabel').textContent = leaveMonthDate.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    const nums = Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => i + 1);
    const overlaps = new Set();
    const rows = db.employees.map(emp => `<tr class="border-b"><td class="p-2 font-bold sticky left-0 bg-white whitespace-nowrap">${esc(emp.name)} <span class="text-gray-400">(${usedLeave(emp.id, String(y))}/${priv(emp.id).annual_leave_days})</span></td>` +
        nums.map(n => {
            const date = localISO(new Date(y, m, n));
            const l = leaveOn(emp.id, date);
            const together = db.employees.filter(o => o.dept === emp.dept && leaveOn(o.id, date)).length;
            const clash = l && together >= 2;
            if (clash) overlaps.add(`${emp.dept} giorno ${n}`);
            const cls = !l ? 'text-gray-300' : clash ? 'bg-amber-200 font-extrabold' : l.status === 'richiesta' ? 'border-2 border-amber-500 font-bold' : l.code === 'F' ? 'bg-purple-100 text-purple-800 font-bold' : 'bg-rose-100 text-rose-800 font-bold';
            return `<td class="p-0.5 text-center"><button onclick="cycleLeave('${emp.id}','${date}')" class="w-6 h-6 rounded ${cls}">${l ? l.code : '·'}</button></td>`;
        }).join('') + '</tr>').join('');
    $('leaveTable').innerHTML = `<thead><tr class="bg-gray-50 border-b"><th class="p-2 text-left sticky left-0 bg-gray-50">Dipendente</th>${nums.map(n => `<th class="p-1.5">${n}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;
    $('leaveOverlapSummary').textContent = overlaps.size ? `Sovrapposizioni: ${[...overlaps].join(', ')}` : 'Nessuna sovrapposizione';
}
function cycleLeave(empId, date) {
    const cur = leaveOn(empId, date);
    const next = !cur ? 'F' : cur.status === 'richiesta' ? cur.code : cur.code === 'F' ? 'ML' : null;
    db.leave_days = db.leave_days.filter(l => l !== cur);
    const row = next && { employee_id: empId, day: date, code: next, status: 'approvata' };
    if (row) db.leave_days.push(row);
    write(row ? sb.from('leave_days').upsert(row) : sb.from('leave_days').delete().match({ employee_id: empId, day: date }));
    logAudit('LEAVE', `${empById(empId).name} ${fmtDay(date)}: ${next || 'rimossa'}`);
    renderLeave();
}
function decideLeave(empId, day, ok) {
    const match = { employee_id: empId, day };
    write(ok ? sb.from('leave_days').update({ status: 'approvata' }).match(match) : sb.from('leave_days').delete().match(match));
    if (isBoss()) logAudit('LEAVE', `${empById(empId).name} ${fmtDay(day)}: ${ok ? 'approvata' : 'rifiutata'}`);
}
async function requestLeave(ev) {
    ev.preventDefault();
    if (!me.employee_id) return toast('Il tuo account non è collegato a un dipendente', 'error');
    const from = $('reqFrom').value, to = $('reqTo').value;
    if (to < from) return toast('La data finale è prima di quella iniziale', 'error');
    const rows = [];
    for (let d = new Date(from + 'T12:00:00'); localISO(d) <= to && rows.length < 60; d.setDate(d.getDate() + 1)) {
        if (!leaveOn(me.employee_id, localISO(d))) rows.push({ employee_id: me.employee_id, day: localISO(d), code: 'F', status: 'richiesta' });
    }
    if (!rows.length) return toast('Hai già richiesto quei giorni', 'error');
    if (await write(sb.from('leave_days').insert(rows))) { ev.target.reset(); toast('Richiesta inviata', 'success'); }
}

/* ---------- staff e accessi ---------- */
function renderEmployees() {
    $('empBody').innerHTML = db.employees.map(e => {
        const p = priv(e.id);
        return `<div class="card p-4 space-y-1 text-sm"><div class="font-extrabold">${esc(e.name)}</div><div class="text-xs text-gray-500">${esc(e.dept)} • ${esc(p.phone) || 'nessun telefono'}</div>
            <div class="text-xs">Contratto <b>${fmtH(p.contract_hours)}</b> • Paga <b>${fmtEur(p.hourly_rate)}/h</b> • Ferie <b>${p.annual_leave_days} gg</b></div>
            <div class="flex gap-2 pt-2"><button onclick="openEmpModal('${e.id}')" class="btn btn-g">Modifica</button><button onclick="removeEmployee('${e.id}')" class="btn btn-r">Rimuovi</button></div></div>`;
    }).join('') || '<p class="text-sm text-gray-500">Nessun dipendente.</p>';

    $('accessList').innerHTML = [...db.profiles].sort((a, b) => (b.role === 'attesa') - (a.role === 'attesa')).map(p => `
        <div class="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border ${p.role === 'attesa' ? 'bg-amber-50 border-amber-300' : 'bg-gray-50'}">
            <div class="min-w-0 flex-1 text-xs"><b>${esc(p.full_name) || '(senza nome)'}</b><div class="text-gray-500 truncate">${esc(p.email)}</div></div>
            <select id="role-${p.id}" class="in !w-auto">${[['attesa', 'In attesa'], ['dipendente', 'Dipendente'], ['capo', 'Capo']].map(([v, l]) => `<option value="${v}" ${p.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <select id="link-${p.id}" class="in !w-auto"><option value="">— nessun nome —</option>${db.employees.map(e => `<option value="${e.id}" ${p.employee_id === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
            <button onclick="saveAccess('${p.id}')" class="btn btn-g">Salva</button></div>`).join('');
}
async function saveAccess(id) {
    const role = $(`role-${id}`).value, employee_id = $(`link-${id}`).value || null;
    if (role === 'dipendente' && !employee_id) return toast('Scegli il nome del dipendente', 'error');
    if (id === userId && role !== 'capo' && !confirm('Stai togliendo a te stesso il ruolo di capo. Continuare?')) return;
    if (await write(sb.from('profiles').update({ role, employee_id }).eq('id', id))) {
        logAudit('ACCESS', `${db.profiles.find(p => p.id === id)?.email}: ${role}`);
        toast('Accesso aggiornato', 'success');
    }
}
function openEmpModal(id = null) {
    editingEmpId = id;
    const e = id ? empById(id) : { name: '', dept: 'Cassa' };
    const p = id ? priv(id) : { contract_hours: 40, hourly_rate: '', phone: '39', annual_leave_days: 26 };
    $('empModalTitle').textContent = id ? `Modifica ${e.name}` : 'Nuovo dipendente';
    $('empName').value = e.name; $('empDept').value = e.dept; $('empHours').value = p.contract_hours;
    $('empRate').value = p.hourly_rate; $('empPhone').value = p.phone; $('empLeave').value = p.annual_leave_days;
    openModal('empModal');
}
async function saveEmployee(ev) {
    ev.preventDefault();
    const id = editingEmpId || newId('e');
    const base = { id, name: $('empName').value.trim(), dept: $('empDept').value.trim() };
    const extra = {
        employee_id: id, contract_hours: Number($('empHours').value), hourly_rate: Number($('empRate').value),
        phone: $('empPhone').value.trim(), annual_leave_days: Number($('empLeave').value)
    };
    closeModal('empModal');
    if (await write(sb.from('employees').upsert(base), sb.from('employee_private').upsert(extra))) {
        logAudit(editingEmpId ? 'EDIT_EMP' : 'ADD_EMP', base.name);
        toast('Dipendente salvato', 'success');
    }
}
async function removeEmployee(id) {
    const name = empById(id).name;
    if (!confirm(`Rimuovere ${name}? Si cancellano anche i suoi turni e le sue ferie.`)) return;
    undoStack = [];
    if (await write(sb.from('employees').delete().eq('id', id))) logAudit('REMOVE_EMP', name);
}

/* ---------- cassa ---------- */
function updateClosingPreview() {
    const n = id => Number($(id).value || 0);
    const gross = n('closeCash') + n('closePos') + n('closeVouchers');
    $('closeGross').textContent = fmtEur(gross);
    const diff = gross - n('closeExpected');
    $('closeDiff').textContent = $('closeExpected').value === '' ? 'Diff: -' : `Diff: ${diff >= 0 ? '+' : ''}${fmtEur(diff)}`;
}
async function saveDailyClosing(ev) {
    ev.preventDefault();
    const n = id => Number($(id).value || 0);
    const row = {
        id: newId('cl'), date: $('closeDate').value, cash: n('closeCash'), pos: n('closePos'), vouchers: n('closeVouchers'),
        expected: $('closeExpected').value === '' ? null : n('closeExpected'), note: $('closeNote').value.trim()
    };
    const gross = row.cash + row.pos + row.vouchers;
    const queries = [sb.from('cash_closings').insert(row)];
    if ($('closeRegisterIncome').checked && gross > 0) {
        queries.push(sb.from('cash_tx').insert({ id: newId('tx'), type: 'income', date: row.date, amount: gross, note: `Chiusura cassa ${row.note}`.trim() }));
    }
    if (await write(...queries)) {
        logAudit('CLOSE_CASH', `${row.date}: ${fmtEur(gross)}`);
        ev.target.reset();
        $('closeDate').value = localISO();
        updateClosingPreview();
        toast('Chiusura cassa salvata', 'success');
    }
}
async function addCashTx(ev) {
    ev.preventDefault();
    const row = { id: newId('tx'), type: $('txType').value, date: $('txDate').value, amount: Number($('txAmount').value || 0), note: $('txNote').value.trim() };
    if (await write(sb.from('cash_tx').insert(row))) { logAudit('CASH_TX', `${row.type} ${fmtEur(row.amount)}`); ev.target.reset(); $('txDate').value = localISO(); }
}
async function deleteTx(id) {
    const tx = db.cash_tx.find(t => t.id === id);
    const msg = tx.type === 'fixed' ? 'Eliminare questa uscita fissa? Sparirà da tutti i mesi.' : 'Eliminare il movimento?';
    if (confirm(msg) && await write(sb.from('cash_tx').delete().eq('id', id))) logAudit('CASH_DELETE', `${tx.type} ${fmtEur(tx.amount)}`);
}
function saveStaffTarget() {
    write(sb.from('settings').update({ staff_target_min: Number($('targetMin').value || 10), staff_target_max: Number($('targetMax').value || 12) }).eq('id', 1));
}
/* costo staff del mese: media dei giorni con turni inseriti, estesa a tutto il mese */
function staffCost(month) {
    let cost = 0;
    const days = new Set();
    for (const row of db.schedules) {
        getWeekDates(row.week_key).forEach((date, i) => {
            if (!date.startsWith(month) || !row.days[i]) return;
            days.add(date);
            const code = leaveOn(row.employee_id, date)?.status === 'approvata' ? leaveOn(row.employee_id, date).code : row.days[i];
            // le assenze sono pagate quanto il turno previsto
            cost += getShiftMeta(code === 'F' || code === 'ML' ? row.days[i] : code).hours * priv(row.employee_id).hourly_rate;
        });
    }
    const [y, m] = month.split('-').map(Number);
    return days.size ? cost / days.size * new Date(y, m, 0).getDate() : 0;
}
function renderCashView() {
    if (!$('cashMonth').value) $('cashMonth').value = localISO().slice(0, 7);
    const month = $('cashMonth').value;
    $('targetMin').value = settings().staff_target_min;
    $('targetMax').value = settings().staff_target_max;
    if (!$('closeDate').value) $('closeDate').value = localISO();
    if (!$('txDate').value) $('txDate').value = localISO();

    const txs = db.cash_tx.filter(t => t.type === 'fixed' ? t.date.slice(0, 7) <= month : t.date.startsWith(month)).reverse();
    const total = type => txs.filter(t => t.type === type).reduce((s, t) => s + Number(t.amount), 0);
    const income = total('income'), fixed = total('fixed'), variable = total('variable');
    const staff = staffCost(month);
    const net = income - fixed - variable - staff;
    const ratio = income > 0 ? staff / income * 100 : 0;

    $('cashIncomeKpi').textContent = fmtEur(income);
    $('cashFixedKpi').textContent = fmtEur(fixed);
    $('cashVarStaffKpi').textContent = fmtEur(variable + staff);
    $('staffRatioKpi').textContent = `${ratio.toFixed(1)}%`;
    $('cashNetKpi').textContent = fmtEur(net);
    const [text, cls] = income === 0 ? ['N/D', 'bg-gray-100 text-gray-600']
        : ratio <= settings().staff_target_max ? ['IN TARGET', 'bg-emerald-100 text-emerald-800'] : ['SOPRA SOGLIA', 'bg-rose-100 text-rose-800'];
    $('staffRatioBadge').textContent = text;
    $('staffRatioBadge').className = `text-[10px] font-bold px-1.5 py-0.5 rounded ${cls}`;

    $('closingsList').innerHTML = db.cash_closings.filter(c => c.date.startsWith(month)).reverse().map(c => {
        const gross = Number(c.cash) + Number(c.pos) + Number(c.vouchers);
        const diff = c.expected === null ? null : gross - Number(c.expected);
        return `<div class="p-2.5 rounded-xl bg-gray-50 border text-xs"><div class="flex justify-between font-bold"><span>${fmtDay(c.date)}</span><span>${fmtEur(gross)}</span></div>
            <div class="text-[11px] ${diff < 0 ? 'text-rose-600 font-bold' : 'text-gray-500'}">Diff: ${diff === null ? '-' : fmtEur(diff)} ${c.note ? '• ' + esc(c.note) : ''}</div></div>`;
    }).join('');
    const names = { income: 'Entrata', variable: 'Variabile', fixed: 'Fissa mensile' };
    $('txBody').innerHTML = txs.map(t => `<tr><td class="py-2.5 px-4">${fmtDay(t.date)}</td><td class="py-2.5 px-3 font-bold">${names[t.type]}</td><td class="py-2.5 px-3">${esc(t.note) || '-'}</td>
        <td class="py-2.5 px-3 text-right font-bold ${t.type === 'income' ? 'text-emerald-700' : 'text-rose-700'}">${fmtEur(t.amount)}</td>
        <td class="py-2.5 px-4 text-right"><button onclick="deleteTx('${esc(t.id)}')" class="text-rose-600 text-xs font-bold">Elimina</button></td></tr>`).join('');

    if (!window.Chart) return;
    cashChart?.destroy();
    cashChart = new Chart($('cashChart').getContext('2d'), {
        type: 'bar',
        data: { labels: ['Entrate', 'Fisse', 'Variabili', 'Staff (stima)', 'Saldo'], datasets: [{ data: [income, fixed, variable, staff, net], backgroundColor: ['#059669', '#d97706', '#e11d48', '#4f46e5', '#006837'], borderRadius: 8 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
    });
}

/* ---------- impostazioni e backup ---------- */
function renderSettingsView() {
    $('setStore').value = settings().store_name || '';
    $('shiftTypesList').innerHTML = shiftTypes().map((st, i) => `<div class="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-gray-50 border text-xs">
        <span class="font-extrabold w-8">${esc(st.code)}</span>
        <input value="${esc(st.label)}" onchange="setShiftField(${i},'label',this.value)" class="in !w-28 flex-1">
        <input value="${esc(st.time)}" onchange="setShiftField(${i},'time',this.value)" class="in !w-44">
        <input type="number" step="0.5" min="0" value="${Number(st.hours)}" onchange="setShiftField(${i},'hours',Number(this.value))" class="in !w-20"></div>`).join('');
    $('auditLogList').innerHTML = db.audit_log.map(l => `<div class="p-2.5 rounded-xl bg-gray-50 border"><div class="flex justify-between font-bold"><span>${esc(l.action)}</span><span class="text-gray-400">${new Date(l.ts).toLocaleString('it-IT')}</span></div><div class="text-gray-600">${esc(l.actor)}: ${esc(l.detail)}</div></div>`).join('') || '<p class="text-gray-400">Nessun evento.</p>';
    $('btnImportLocal').classList.toggle('hidden', !localStorage.getItem(OLD_STORAGE_KEY));
}
const saveShiftTypes = types => write(sb.from('settings').update({ shift_types: types }).eq('id', 1));
function setShiftField(i, field, value) {
    const types = structuredClone(shiftTypes());
    types[i][field] = value;
    saveShiftTypes(types);
    logAudit('SHIFT_TYPE', `${types[i].code} ${field}: ${value}`);
}
function addCustomShiftType() {
    const code = prompt('Codice turno (1-4 lettere o numeri, es. N):')?.trim().toUpperCase();
    if (!code) return;
    if (!/^[A-Z0-9]{1,4}$/.test(code) || shiftTypes().some(s => s.code === code)) return toast('Codice non valido o già usato', 'error');
    const label = prompt('Etichetta:', 'Notte') || code;
    const time = prompt('Orario:', '20:00-02:00') || code;
    const hours = Number(prompt('Ore:', '6')) || 0;
    saveShiftTypes([...shiftTypes(), { code, label, time, hours, slot: 'custom' }]);
}
function saveSettings() {
    write(sb.from('settings').update({ store_name: $('setStore').value.trim() || 'Todis #142' }).eq('id', 1)).then(ok => ok && toast('Impostazioni salvate', 'success'));
}
function openHoursModal() {
    for (const c of ['M', 'P', 'S']) { $(`editTime${c}`).value = getShiftMeta(c).time; $(`editHours${c}`).value = getShiftMeta(c).hours; }
    openModal('hoursModal');
}
function saveBaseShiftHours(ev) {
    ev.preventDefault();
    const types = structuredClone(shiftTypes());
    for (const st of types.filter(t => ['M', 'P', 'S'].includes(t.code))) {
        st.time = $(`editTime${st.code}`).value.trim();
        st.hours = Number($(`editHours${st.code}`).value || 0);
    }
    closeHoursModal();
    saveShiftTypes(types).then(ok => ok && toast('Orari aggiornati', 'success'));
    logAudit('UPDATE_HOURS', 'Orari M/P/S');
}
function exportBackupJSON() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 3, ...db }, null, 2)], { type: 'application/json' }));
    a.download = `todis_backup_${localISO()}.json`;
    a.click();
}
/* accetta sia i backup nuovi (version 3) sia quelli della vecchia app */
function backupToRows(data) {
    if (data.version === 3) return data;
    if (!Array.isArray(data.employees)) throw new Error('formato sconosciuto');
    const ids = new Set(data.employees.map(e => e.id));
    const leave = new Map();
    const addLeave = (id, day, code) => ids.has(id) && ['F', 'ML'].includes(code) && leave.set(`${id}|${day}`, { employee_id: id, day, code, status: 'approvata' });
    const schedules = [];
    for (const [week_key, wk] of Object.entries(data.schedules || {})) {
        for (const [id, cells] of Object.entries(wk.cells || {})) {
            if (!ids.has(id)) continue;
            schedules.push({ week_key, employee_id: id, days: cells });
            getWeekDates(week_key).forEach((date, i) => addLeave(id, date, cells[i]));
        }
    }
    for (const [key, code] of Object.entries(data.leaveMap || {})) addLeave(key.slice(0, -11), key.slice(-10), code);
    const s = data.settings || {};
    return {
        employees: data.employees.map(e => ({ id: e.id, name: e.name, dept: e.dept })),
        employee_private: data.employees.map(e => ({ employee_id: e.id, contract_hours: e.contractHours, hourly_rate: e.hourlyRate, phone: e.phone || '', annual_leave_days: e.annualLeaveDays ?? 26, bank_adjustments: e.bankAdjustments || {} })),
        schedules,
        leave_days: [...leave.values()],
        week_locks: Object.entries(data.schedules || {}).filter(([, w]) => w.locked).map(([week_key]) => ({ week_key })),
        templates: Object.entries(data.templates || {}).map(([name, cells]) => ({ name, cells })),
        cash_tx: (data.cash?.transactions || []).map(({ id, type, date, amount, note }) => ({ id, type, date, amount, note: note || '' })),
        cash_closings: (data.cash?.dailyClosings || []).map(({ id, date, cash, pos, vouchers, expected, note }) => ({ id, date, cash, pos, vouchers, expected, note: note || '' })),
        settings: [{ id: 1, store_name: s.storeName || 'Todis #142', staff_target_min: s.staffTargetMinPct ?? 10, staff_target_max: s.staffTargetMaxPct ?? 12, shift_types: s.shiftTypes?.map(({ color, ...t }) => t) || null }]
    };
}
async function importData(data) {
    let rows;
    try { rows = backupToRows(data); } catch { return toast('File non valido', 'error'); }
    if (!confirm(`Importare ${rows.employees?.length || 0} dipendenti con turni e cassa? I dati con lo stesso nome vengono sovrascritti.`)) return;
    const order = ['settings', 'employees', 'employee_private', 'schedules', 'week_locks', 'leave_days', 'templates', 'cash_tx', 'cash_closings'];
    const ok = await write(...order.filter(t => rows[t]?.length).map(t => sb.from(t).upsert(rows[t])));
    if (ok) { logAudit('IMPORT', `${rows.employees?.length || 0} dipendenti`); toast('Dati importati', 'success'); }
}
async function importBackupJSON(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try { await importData(JSON.parse(await file.text())); } catch { toast('File JSON non valido', 'error'); }
}
function importLocalData() { importData(JSON.parse(localStorage.getItem(OLD_STORAGE_KEY))); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn(e));

/**
 * DCHC-Inv — واجهة النظام (تعمل مع Worker + Turso).
 * كل البيانات تُقرأ من الـ API؛ ملفات XML تُحلَّل في متصفح المدير ثم تُرفع على دفعات.
 */
import { Api, parseXmlText, sha256Hex } from './api.js';

const api = new Api(window.DCHC_API_BASE || '');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const n0 = (n) => (n == null ? '' : Number(n).toLocaleString('en-US'));

let ME = null;
const state = { type: 'cash', page: 1, perPage: 25, filters: {}, rows: [], total: 0, pages: 1 };

/* ------------------------------------------------------------- login */

function showLogin(msg, kind = 'error') {
  $('#loginScreen').style.display = 'flex';
  $('#mainApp').style.display = 'none';
  const box = $('#loginMessage');
  box.textContent = msg || '';
  box.className = 'login-message' + (msg ? ' ' + kind : '');
}

function showApp() {
  $('#loginScreen').style.display = 'none';
  $('#mainApp').style.display = 'block';
  const isAdmin = ME.userType === 'admin';
  $('#sidebarName').textContent = ME.username || '-';
  $('#sidebarRole').textContent = ME.kind === 'guest' ? '● زائر' : isAdmin ? '● مدير عام' : '● عميل';
  $('#sidebarAvatar').textContent = (ME.username || 'م').slice(0, 1).toUpperCase();
  $('#adminSection').style.display = isAdmin ? '' : 'none';
  $$('[data-admin]').forEach((a) => (a.style.display = isAdmin ? '' : 'none'));
  route();
}

async function doLogin() {
  const username = $('#loginUsername').value.trim();
  const password = $('#loginPassword').value;
  if (!username || !password) return showLogin('أدخل اسم المستخدم وكلمة المرور');
  try {
    await api.login(username, password);
    ME = await api.me();
    showApp();
  } catch (e) {
    showLogin(e.message === 'invalid credentials' ? 'بيانات الدخول غير صحيحة' : 'تعذر تسجيل الدخول: ' + e.message);
  }
}

async function doGuest() {
  const taxNumber = $('#guestTaxNumber').value.trim();
  const blNumber = $('#guestBlNumber').value.trim();
  if (!taxNumber && !blNumber) return showLogin('أدخل الرقم الضريبي أو رقم البوليصة');
  try {
    await api.guest(taxNumber, blNumber);
    ME = await api.me();
    showApp();
  } catch (e) {
    showLogin(e.message);
  }
}

async function logout() {
  try { await api.logout(); } catch {}
  ME = null;
  showLogin('', 'info');
}

/* ------------------------------------------------------------- router */

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || 'invoices?type=cash';
  const [path, qs] = raw.split('?');
  return { path, params: new URLSearchParams(qs || '') };
}

async function route() {
  if (!ME) return;
  const { path, params } = parseHash();
  $$('#sidebarNav a').forEach((a) => a.classList.remove('active'));
  const view = $('#view');
  view.innerHTML = '<div class="no-data">جارٍ التحميل…</div>';
  try {
    if (path === 'invoices') {
      state.type = params.get('type') || '';
      const nav = state.type === 'cash' ? 'cash' : state.type === 'postponed' ? 'postponed' : 'all';
      $(`#sidebarNav a[data-nav="${nav}"]`)?.classList.add('active');
      $('#pageTitle').textContent = state.type === 'cash' ? 'الفواتير النقدية' : state.type === 'postponed' ? 'الفواتير الآجلة' : 'كل الفواتير';
      renderInvoices();
    } else if (path === 'containers') {
      $('[data-nav="containers"]')?.classList.add('active');
      $('#pageTitle').textContent = 'بحث الحاويات';
      renderContainers();
    } else if (path === 'statement') {
      $('[data-nav="statement"]')?.classList.add('active');
      $('#pageTitle').textContent = 'كشف حساب';
      renderStatement();
    } else if (path === 'reports') {
      $('[data-nav="reports"]')?.classList.add('active');
      $('#pageTitle').textContent = 'التقارير';
      renderReports();
    } else if (path === 'admin/files') {
      $('[data-nav="admin-files"]')?.classList.add('active');
      $('#pageTitle').textContent = 'ملفات البيانات';
      await renderAdminFiles();
    } else if (path === 'admin/users') {
      $('[data-nav="admin-users"]')?.classList.add('active');
      $('#pageTitle').textContent = 'المستخدمون';
      await renderAdminUsers();
    } else {
      location.hash = '#invoices?type=cash';
    }
  } catch (e) {
    view.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
  }
}

/* ------------------------------------------------------------- invoices */

function filterField(id, label, ph, val = '') {
  return `<div class="search-field"><label>${label}</label><input id="${id}" placeholder="${ph}" value="${esc(val)}"></div>`;
}

function renderInvoices() {
  const f = state.filters;
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-search"></i> بحث</h3></div>
    <div class="card-body">
      <div class="search-grid">
        ${filterField('fFinal', 'رقم الفاتورة', 'مثال: C12345', f.final)}
        ${filterField('fDraft', 'الرقم المبدئي', 'الرقم المبدئي', f.draft)}
        ${filterField('fCustomer', 'العميل', 'اسم أو رقم العميل', f.customer)}
        ${filterField('fContract', 'رقم العقد', 'رقم العقد', f.contract)}
        ${filterField('fVessel', 'السفينة', 'اسم السفينة', f.vessel)}
        ${filterField('fBl', 'البوليصة', 'رقم البوليصة', f.bl)}
        ${filterField('fContainer', 'حاوية', 'رقم الحاوية (بحث جزئي)', f.container)}
        ${filterField('fFrom', 'من تاريخ', '', f.from)}
        ${filterField('fTo', 'إلى تاريخ', '', f.to)}
        ${ME.kind === 'user' ? `<div class="search-field"><label>حالة العرض</label>
          <select id="fStatus">
            <option value="">الكل</option>
            <option value="viewed" ${f.status === 'viewed' ? 'selected' : ''}>تمت مشاهدتها</option>
            <option value="not_viewed" ${f.status === 'not_viewed' ? 'selected' : ''}>لم تُشاهد</option>
          </select></div>` : ''}
      </div>
      <div class="search-actions">
        <button class="btn btn-primary" id="searchBtn"><i class="fas fa-search"></i> بحث</button>
        <button class="btn btn-outline" id="clearBtn"><i class="fas fa-times"></i> مسح</button>
        <button class="btn btn-outline" id="exportBtn"><i class="fas fa-file-export"></i> تصدير CSV</button>
      </div>
      <small class="form-text">التواريخ بصيغة YYYY-MM-DD. البحث بالحاويات: قيمة واحدة = بحث جزئي، عدة قيم مفصولة بفاصلة = مطابقة تامة.</small>
    </div>
  </div>
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-file-invoice"></i> النتائج</h3><span class="card-badge" id="resultCount">-</span></div>
    <div class="card-body">
      <div class="table-responsive"><table class="data-table" id="invTable">
        <thead><tr>
          <th>رقم الفاتورة</th><th>التاريخ</th><th>العميل</th><th>العقد</th><th>السفينة</th><th>البوليصة</th>
          <th>الإجمالي</th><th>الضرائب</th><th>المتبقي</th><th></th>
        </tr></thead>
        <tbody><tr><td colspan="10" class="no-data">جارٍ التحميل…</td></tr></tbody>
      </table></div>
      <div class="pagination" id="pager"></div>
    </div>
  </div>`;

  $('#searchBtn').onclick = () => {
    state.filters = {
      final: $('#fFinal').value.trim(), draft: $('#fDraft').value.trim(), customer: $('#fCustomer').value.trim(),
      contract: $('#fContract').value.trim(), vessel: $('#fVessel').value.trim(), bl: $('#fBl').value.trim(),
      container: $('#fContainer').value.trim(), from: $('#fFrom').value.trim(), to: $('#fTo').value.trim(),
      status: $('#fStatus') ? $('#fStatus').value : '',
    };
    state.page = 1;
    loadInvoices();
  };
  $('#clearBtn').onclick = () => { state.filters = {}; state.page = 1; renderInvoices(); };
  $('#exportBtn').onclick = exportCsv;
  $('#invTable').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open]');
    if (btn) openInvoice(btn.dataset.open);
  });
  loadInvoices();
}

async function loadInvoices() {
  const f = state.filters;
  const params = {
    type: state.type, page: state.page, perPage: state.perPage,
    final: f.final, draft: f.draft, customer: f.customer, contract: f.contract, vessel: f.vessel,
    bl: f.bl, container: f.container, from: f.from, to: f.to, status: f.status,
  };
  const res = await api.invoices(params);
  state.rows = res.rows;
  state.total = res.total;
  state.pages = res.pages;
  const tb = $('#invTable tbody');
  if (!res.rows.length) {
    tb.innerHTML = '<tr><td colspan="10" class="no-data">لا توجد فواتير مطابقة</td></tr>';
  } else {
    tb.innerHTML = res.rows.map((r) => `
      <tr>
        <td><strong>${esc(r.finalNumber)}</strong>${r.draftNumber ? `<div class="form-text">${esc(r.draftNumber)}</div>` : ''}</td>
        <td>${esc(r.finalizedDate || '')}</td>
        <td>${esc(r.payeeCustomer || '')}</td>
        <td>${esc(r.contractCustomer || '')}</td>
        <td>${esc(r.vessel || '')}</td>
        <td>${esc(r.blNumber || '')}</td>
        <td class="currency-amount">${fmt(r.total)} ${esc(r.currency || '')}</td>
        <td class="currency-amount">${fmt(r.taxes)}</td>
        <td class="currency-amount">${fmt(r.owed)}</td>
        <td><button class="btn btn-sm btn-outline" data-open="${esc(r.finalNumber)}"><i class="fas fa-eye"></i></button></td>
      </tr>`).join('');
  }
  $('#resultCount').textContent = `${n0(res.total)} فاتورة`;
  $('#pageSubtitle').textContent = `إجمالي ${n0(res.total)} فاتورة`;
  renderPager();
}

function renderPager() {
  const p = $('#pager');
  if (!p) return;
  const cur = state.page, pages = state.pages;
  if (pages <= 1) { p.innerHTML = ''; return; }
  const btn = (n, label = n, cls = '') => `<button class="pagination-btn ${cls}" data-page="${n}">${label}</button>`;
  const parts = [];
  parts.push(btn(cur - 1, '<i class="fas fa-chevron-right"></i>', cur <= 1 ? 'disabled' : ''));
  const start = Math.max(1, cur - 2), end = Math.min(pages, start + 4);
  if (start > 1) parts.push(btn(1));
  for (let i = start; i <= end; i++) parts.push(btn(i, i, i === cur ? 'active' : ''));
  if (end < pages) parts.push(btn(pages));
  parts.push(btn(cur + 1, '<i class="fas fa-chevron-left"></i>', cur >= pages ? 'disabled' : ''));
  p.innerHTML = parts.join('');
  p.onclick = (e) => {
    const b = e.target.closest('[data-page]');
    if (!b || b.classList.contains('disabled')) return;
    const n = Number(b.dataset.page);
    if (n >= 1 && n <= pages) { state.page = n; loadInvoices(); }
  };
}

function exportCsv() {
  const head = ['رقم الفاتورة', 'المبدئي', 'التاريخ', 'العميل', 'العقد', 'السفينة', 'البوليصة', 'العملة', 'الإجمالي', 'الضرائب', 'المتبقي'];
  const lines = [head.join(',')];
  for (const r of state.rows) {
    lines.push([r.finalNumber, r.draftNumber, r.finalizedDate, r.payeeCustomer, r.contractCustomer, r.vessel, r.blNumber, r.currency, r.total, r.taxes, r.owed]
      .map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `invoices_${state.type || 'all'}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ------------------------------------------------------------- invoice detail */

async function openInvoice(finalNumber) {
  openModal(`الفاتورة ${finalNumber}`, '<div class="no-data">جارٍ التحميل…</div>');
  try {
    const d = await api.invoice(finalNumber);
    const inv = d.invoice || {};
    if (ME.kind === 'user') api.markViewed([`${inv.final_number}|${inv.draft_number || ''}`]).catch(() => {});
    const info = [
      ['رقم الفاتورة', inv.final_number], ['الرقم المبدئي', inv.draft_number], ['تاريخ الاعتماد', inv.finalized_date],
      ['الحالة', inv.status], ['النوع', inv.invoice_type], ['العملة', inv.currency],
      ['العميل (payee)', inv.payee_customer], ['عميل العقد', inv.contract_customer],
      ['السفينة', inv.vessel], ['البوليصة', inv.bl_number], ['المنشأة', inv.facility_name],
      ['تاريخ الإنشاء', inv.created],
    ].filter(([, v]) => v != null && v !== '');
    const chargesRows = (d.charges || []).map((c) => `
      <tr>
        <td>${c.lineNo}</td><td>${esc(c.container || '')}</td><td>${esc(c.description || '')}</td>
        <td>${esc(c.eventFrom || '')}</td><td>${esc(c.eventTo || '')}</td><td>${esc(c.tariff || '')}</td>
        <td class="currency-amount">${fmt(c.rateBilled)}</td><td>${c.quantityBilled ?? ''}</td>
        <td class="currency-amount">${fmt(c.amount)}</td>
      </tr>`).join('');
    const params = (d.parameters || []).map((p) => `<div class="info-row"><span>${esc(p.label || p.metafieldId)}</span><strong>${esc(p.value || '')}</strong></div>`).join('');
    $('#modalBody').innerHTML = `
      <div class="invoice-info-grid">
        ${info.map(([k, v]) => `<div class="info-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}
      </div>
      <div class="summary-box">
        <div class="summary-row"><span>إجمالي الرسوم</span><strong>${fmt(inv.total_charges)}</strong></div>
        <div class="summary-row"><span>الضرائب</span><strong>${fmt(inv.total_taxes)}</strong></div>
        <div class="summary-row"><span>المدفوع</span><strong>${fmt(inv.total_paid)}</strong></div>
        <div class="summary-row total-amount"><span>الإجمالي</span><strong>${fmt(inv.total_total)} ${esc(inv.currency || '')}</strong></div>
        <div class="summary-row"><span>المتبقي</span><strong>${fmt(inv.total_owed)}</strong></div>
      </div>
      <h4 class="section-title">الرسوم (${(d.charges || []).length})</h4>
      <div class="table-responsive"><table class="data-table charges-table">
        <thead><tr><th>#</th><th>الحاوية</th><th>الوصف</th><th>من</th><th>إلى</th><th>التعريفة</th><th>السعر</th><th>الكمية</th><th>المبلغ</th></tr></thead>
        <tbody>${chargesRows || '<tr><td colspan="9" class="no-data">لا توجد رسوم</td></tr>'}</tbody>
      </table></div>
      ${params ? `<h4 class="section-title">بيانات إضافية</h4><div class="info-box">${params}</div>` : ''}`;
    $('#modalActions').innerHTML = '';
  } catch (e) {
    $('#modalBody').innerHTML = `<div class="no-data">تعذر تحميل الفاتورة: ${esc(e.message)}</div>`;
  }
}

/* ------------------------------------------------------------- containers */

function renderContainers() {
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-box"></i> بحث بالحاوية</h3></div>
    <div class="card-body">
      <div class="search-grid">
        <div class="search-field"><label>رقم الحاوية</label><input id="cOne" placeholder="مثال: MSCU1234567"></div>
      </div>
      <div class="search-actions"><button class="btn btn-primary" id="cSearch"><i class="fas fa-search"></i> بحث</button></div>
      <div id="cResult"></div>
    </div>
  </div>
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-list"></i> مطابقة قائمة حاويات</h3></div>
    <div class="card-body">
      <div class="form-group">
        <label>الصق قائمة الحاويات (كل حاوية في سطر أو مفصولة بفاصلة)</label>
        <textarea id="cList" rows="6" placeholder="MSCU1234567&#10;TGHU7654321"></textarea>
      </div>
      <div class="search-actions"><button class="btn btn-primary" id="cLookup"><i class="fas fa-check-double"></i> مطابقة</button></div>
      <div id="cLookupResult"></div>
    </div>
  </div>`;

  $('#cSearch').onclick = async () => {
    const v = $('#cOne').value.trim();
    if (!v) return;
    const box = $('#cResult');
    box.innerHTML = '<div class="no-data">جارٍ البحث…</div>';
    try {
      const r = await api.containers(v);
      if (!r.rows.length) return (box.innerHTML = '<div class="no-data">لا توجد فواتير لهذه الحاوية</div>');
      box.innerHTML = `<h4 class="section-title">${esc(r.container)} — ${r.count} فاتورة</h4>
        <div class="table-responsive"><table class="data-table">
        <thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>العميل</th><th>السفينة</th><th>الإجمالي</th><th></th></tr></thead>
        <tbody>${r.rows.map((x) => `<tr><td>${esc(x[0])}</td><td>${esc(x[1] || '')}</td><td>${esc(x[2] || '')}</td><td>${esc(x[3] || '')}</td><td class="currency-amount">${fmt(x[4])}</td><td><button class="btn btn-sm btn-outline" data-open="${esc(x[0])}"><i class="fas fa-eye"></i></button></td></tr>`).join('')}</tbody>
        </table></div>`;
      box.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openInvoice(b.dataset.open)));
    } catch (e) {
      box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
    }
  };

  $('#cLookup').onclick = async () => {
    const list = $('#cList').value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!list.length) return;
    const box = $('#cLookupResult');
    box.innerHTML = '<div class="no-data">جارٍ المطابقة…</div>';
    try {
      const r = await api.containerLookup(list);
      box.innerHTML = `<div class="stats-grid">
          <div class="stat-card"><div class="stat-value">${n0(r.requested)}</div><div class="stat-label">مطلوبة</div></div>
          <div class="stat-card"><div class="stat-value">${n0(r.found)}</div><div class="stat-label">موجودة</div></div>
          <div class="stat-card"><div class="stat-value">${n0(r.missing.length)}</div><div class="stat-label">غير موجودة</div></div>
        </div>
        ${r.missing.length ? `<h4 class="section-title">غير موجودة (${r.missing.length})</h4><div class="info-box">${r.missing.map(esc).join('، ')}</div>` : ''}
        ${r.invoices.length ? `<h4 class="section-title">فواتير الحاويات الموجودة</h4>
          <div class="table-responsive"><table class="data-table"><thead><tr><th>الحاوية</th><th>الفاتورة</th><th></th></tr></thead>
          <tbody>${r.invoices.slice(0, 500).map((x) => `<tr><td>${esc(x.container)}</td><td>${esc(x.finalNumber)}</td><td><button class="btn btn-sm btn-outline" data-open="${esc(x.finalNumber)}"><i class="fas fa-eye"></i></button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
      box.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openInvoice(b.dataset.open)));
    } catch (e) {
      box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
    }
  };
}

/* ------------------------------------------------------------- statement */

function renderStatement() {
  const account = ME.kind === 'guest' ? '' : ME.contractCustomerId || '';
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-file-invoice-dollar"></i> كشف حساب</h3></div>
    <div class="card-body">
      <div class="search-grid">
        <div class="search-field"><label>الحساب (الرقم الضريبي / رقم العميل)</label><input id="stAccount" value="${esc(account)}"></div>
        <div class="search-field"><label>من تاريخ</label><input id="stFrom"></div>
        <div class="search-field"><label>إلى تاريخ</label><input id="stTo"></div>
      </div>
      <div class="search-actions"><button class="btn btn-primary" id="stBtn"><i class="fas fa-search"></i> عرض</button></div>
      <div id="stResult"></div>
    </div>
  </div>`;
  $('#stBtn').onclick = async () => {
    const box = $('#stResult');
    const accountVal = $('#stAccount').value.trim();
    if (!accountVal) return (box.innerHTML = '<div class="no-data">أدخل الحساب</div>');
    box.innerHTML = '<div class="no-data">جارٍ التحميل…</div>';
    try {
      const r = await api.statement(accountVal, $('#stFrom').value.trim(), $('#stTo').value.trim());
      box.innerHTML = `
        <div class="table-responsive"><table class="data-table">
        <thead><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th><th>مدين</th><th>دائن</th><th>العملة</th></tr></thead>
        <tbody>${r.rows.map((x) => `<tr><td>${esc(x.date || '')}</td><td>${esc(x.ref)}</td><td>${esc(x.desc)}</td><td class="currency-amount">${fmt(x.debit)}</td><td class="currency-amount">${fmt(x.credit)}</td><td>${esc(x.currency)}</td></tr>`).join('') || '<tr><td colspan="6" class="no-data">لا توجد حركات</td></tr>'}</tbody>
        </table></div>
        <div class="summary-box"><div class="summary-row total-amount"><span>الرصيد</span><strong>${fmt(r.balance)}</strong></div></div>`;
    } catch (e) {
      box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
    }
  };
}

/* ------------------------------------------------------------- reports */

function renderReports() {
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-chart-line"></i> تقرير</h3></div>
    <div class="card-body">
      <div class="search-grid">
        <div class="search-field"><label>نوع التقرير</label>
          <select id="rpType">
            <option value="daily">يومي</option>
            <option value="monthly">شهري</option>
            <option value="customer">حسب العميل</option>
            <option value="vessel">حسب السفينة</option>
          </select></div>
        <div class="search-field"><label>من تاريخ</label><input id="rpFrom"></div>
        <div class="search-field"><label>إلى تاريخ</label><input id="rpTo"></div>
      </div>
      <div class="search-actions"><button class="btn btn-primary" id="rpBtn"><i class="fas fa-play"></i> تشغيل</button></div>
      <div id="rpResult"></div>
    </div>
  </div>`;
  $('#rpBtn').onclick = async () => {
    const box = $('#rpResult');
    box.innerHTML = '<div class="no-data">جارٍ التحميل…</div>';
    try {
      const r = await api.reports($('#rpType').value, $('#rpFrom').value.trim(), $('#rpTo').value.trim());
      const label = { daily: 'اليوم', monthly: 'الشهر', customer: 'العميل', vessel: 'السفينة' }[r.type];
      box.innerHTML = `<div class="table-responsive"><table class="data-table">
        <thead><tr><th>${label}</th><th>عدد الفواتير</th><th>الإجمالي</th><th>الضرائب</th></tr></thead>
        <tbody>${r.rows.map((x) => `<tr><td>${esc(x.key || '')}</td><td>${n0(x.count)}</td><td class="currency-amount">${fmt(x.total)}</td><td class="currency-amount">${fmt(x.taxes)}</td></tr>`).join('') || '<tr><td colspan="4" class="no-data">لا توجد بيانات</td></tr>'}</tbody>
        </table></div>`;
    } catch (e) {
      box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
    }
  };
}

/* ------------------------------------------------------------- admin: data files */

async function renderAdminFiles() {
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-upload"></i> رفع ملفات البيانات (XML)</h3></div>
    <div class="card-body">
      <div class="form-group">
        <label>اختر ملفات datatxt_Q*.txt</label>
        <input type="file" id="fileInput" multiple accept=".txt,.xml,text/plain">
        <small class="form-text">يُحلَّل الملف داخل المتصفح ثم يُرفع على دفعات إلى الخادم. الملف المرفوع سابقًا (نفس البصمة) يُتجاهل تلقائيًا.</small>
      </div>
      <div class="search-actions">
        <button class="btn btn-primary" id="uploadBtn"><i class="fas fa-cloud-upload-alt"></i> تحليل ورفع</button>
        <label class="form-text" style="display:flex;align-items:center;gap:6px;margin:0;">
          <input type="checkbox" id="dryRun"> فحص فقط بدون رفع
        </label>
      </div>
      <div id="uploadLog"></div>
    </div>
  </div>
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-database"></i> الملفات المحمّلة</h3><button class="btn btn-sm btn-outline" id="refreshFiles"><i class="fas fa-sync"></i> تحديث</button></div>
    <div class="card-body"><div id="filesBox"><div class="no-data">جارٍ التحميل…</div></div></div>
  </div>`;

  $('#refreshFiles').onclick = loadFiles;
  $('#uploadBtn').onclick = doUpload;
  await loadFiles();
}

async function loadFiles() {
  const box = $('#filesBox');
  try {
    const r = await api.files();
    if (!r.rows.length) return (box.innerHTML = '<div class="no-data">لا توجد ملفات محمّلة بعد</div>');
    const totInv = r.rows.reduce((s, x) => s + (x.invoices || 0), 0);
    box.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-value">${n0(r.rows.length)}</div><div class="stat-label">ملف</div></div>
        <div class="stat-card"><div class="stat-value">${n0(totInv)}</div><div class="stat-label">فاتورة</div></div>
        <div class="stat-card"><div class="stat-value">${n0(r.rows.reduce((s, x) => s + (x.charges || 0), 0))}</div><div class="stat-label">بند رسوم</div></div>
      </div>
      <div class="table-responsive"><table class="data-table">
      <thead><tr><th>الملف</th><th>من</th><th>إلى</th><th>فواتير</th><th>رسوم</th><th>تاريخ التحميل</th><th>البصمة</th><th></th></tr></thead>
      <tbody>${r.rows.map((x) => `<tr>
        <td><strong>${esc(x.name)}</strong></td><td>${esc(x.firstDate || '')}</td><td>${esc(x.lastDate || '')}</td>
        <td>${n0(x.invoices)}</td><td>${n0(x.charges)}</td><td>${esc((x.loadedAt || '').slice(0, 19).replace('T', ' '))}</td>
        <td><code title="${esc(x.sha || '')}">${esc((x.sha || '').slice(0, 10))}</code></td>
        <td><button class="btn btn-sm btn-outline" data-del="${esc(x.name)}"><i class="fas fa-trash"></i></button></td>
      </tr>`).join('')}</tbody></table></div>`;
    box.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => deleteFile(b.dataset.del)));
  } catch (e) {
    box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
  }
}

async function deleteFile(name) {
  if (!confirm(`حذف الملف ${name} وكل فواتيره؟ لا يمكن التراجع.`)) return;
  try {
    const r = await api.call(`/api/admin/files/${encodeURIComponent(name)}`, { method: 'DELETE' });
    log(`تم حذف ${name} (${n0(r.removedInvoices)} فاتورة)`, 'success');
    await loadFiles();
  } catch (e) {
    log(`فشل حذف ${name}: ${e.message}`, 'error');
  }
}

function log(msg, kind = 'info') {
  const box = $('#uploadLog');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'login-message ' + kind;
  div.textContent = msg;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function doUpload() {
  const input = $('#fileInput');
  const files = [...(input.files || [])];
  if (!files.length) return log('اختر ملفًا أولًا', 'error');
  const dry = $('#dryRun').checked;
  $('#uploadBtn').disabled = true;
  try {
    for (const f of files) {
      const started = Date.now();
      log(`— ${f.name}: قراءة (${(f.size / 1048576).toFixed(1)} MB)…`);
      const text = await f.text();
      const bytes = new TextEncoder().encode(text);
      const sha = await sha256Hex(bytes);
      const parsed = parseXmlText(text, f.name);
      const charges = parsed.invoices.reduce((s, i) => s + i.charges.length, 0);
      const taxes = parsed.invoices.reduce((s, i) => s + i.charges.reduce((m, c) => m + c.taxes.length, 0), 0);
      log(`${f.name}: ${n0(parsed.invoices.length)} فاتورة، ${n0(charges)} بند، ${n0(taxes)} ضريبة، ${parsed.firstDate || '-'} .. ${parsed.lastDate || '-'} (${((Date.now() - started) / 1000).toFixed(1)}ث)`);
      if (dry) continue;
      if (!parsed.invoices.length) { log(`${f.name}: لا توجد فواتير، تم التخطي`, 'error'); continue; }
      const meta = { name: f.name, sha, firstDate: parsed.firstDate, lastDate: parsed.lastDate, invoices: parsed.invoices.length, charges };
      const progress = document.createElement('div');
      progress.className = 'progress-bar-container';
      progress.innerHTML = '<div class="progress-bar" style="width:0%"></div>';
      $('#uploadLog').appendChild(progress);
      const bar = progress.firstElementChild;
      const res = await api.importFile(meta, parsed.invoices, {
        chunkSize: 25,
        onProgress: ({ done, total, invoices }) => {
          bar.style.width = Math.round((done / total) * 100) + '%';
          progress.title = `${done}/${total} — ${invoices} فاتورة`;
        },
      });
      if (res.skipped) log(`${f.name}: موجود مسبقًا بنفس البصمة (${res.file}) — تم التخطي`, 'info');
      else log(`${f.name}: تم الرفع (${res.chunks} دفعة) في ${((Date.now() - started) / 1000).toFixed(1)}ث`, 'success');
    }
    await loadFiles();
  } catch (e) {
    log('فشل الرفع: ' + e.message, 'error');
  } finally {
    $('#uploadBtn').disabled = false;
  }
}

/* ------------------------------------------------------------- admin: users */

async function renderAdminUsers() {
  $('#view').innerHTML = `
  <div class="card">
    <div class="card-header"><h3><i class="fas fa-users"></i> المستخدمون</h3>
      <button class="btn btn-primary btn-sm" id="newUser"><i class="fas fa-plus"></i> مستخدم جديد</button></div>
    <div class="card-body"><div id="usersBox"><div class="no-data">جارٍ التحميل…</div></div></div>
  </div>`;
  $('#newUser').onclick = () => userForm(null);
  await loadUsers();
}

async function loadUsers() {
  const box = $('#usersBox');
  try {
    const r = await api.users();
    box.innerHTML = `<div class="table-responsive"><table class="data-table users-table">
      <thead><tr><th>المستخدم</th><th>البريد</th><th>النوع</th><th>الحالة</th><th>الرقم الضريبي</th><th>عميل العقد</th><th>آخر دخول</th><th></th></tr></thead>
      <tbody>${r.rows.map((u) => `<tr>
        <td><strong>${esc(u.username)}</strong></td><td>${esc(u.email || '')}</td>
        <td><span class="status-badge">${u.userType === 'admin' ? 'مدير' : 'عميل'}</span></td>
        <td>${u.status === 'active' ? 'نشط' : esc(u.status)}</td>
        <td>${esc(u.taxNumber || '')}</td><td>${esc(u.contractCustomerId || '')}</td>
        <td>${esc((u.lastLogin || '').slice(0, 10))}</td>
        <td>
          <button class="btn btn-sm btn-outline" data-edit="${esc(u.id)}"><i class="fas fa-pen"></i></button>
          <button class="btn btn-sm btn-outline" data-udel="${esc(u.id)}"><i class="fas fa-trash"></i></button>
        </td></tr>`).join('')}</tbody></table></div>`;
    const byId = new Map(r.rows.map((u) => [u.id, u]));
    box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => userForm(byId.get(b.dataset.edit))));
    box.querySelectorAll('[data-udel]').forEach((b) => (b.onclick = () => deleteUser(byId.get(b.dataset.udel))));
  } catch (e) {
    box.innerHTML = `<div class="no-data">خطأ: ${esc(e.message)}</div>`;
  }
}

function userForm(u) {
  const isNew = !u;
  const v = (k, d = '') => esc(u && u[k] != null ? u[k] : d);
  openModal(isNew ? 'مستخدم جديد' : `تعديل: ${u.username}`, `
    <div class="search-grid">
      <div class="search-field"><label>اسم المستخدم *</label><input id="uName" value="${v('username')}"></div>
      <div class="search-field"><label>البريد الإلكتروني</label><input id="uEmail" value="${v('email')}"></div>
      <div class="search-field"><label>كلمة المرور ${isNew ? '*' : '(اتركها فارغة للإبقاء)'}</label><input id="uPass" type="password" autocomplete="new-password"></div>
      <div class="search-field"><label>النوع</label><select id="uType">
        <option value="customer" ${u && u.userType === 'customer' ? 'selected' : ''}>عميل</option>
        <option value="admin" ${u && u.userType === 'admin' ? 'selected' : ''}>مدير</option></select></div>
      <div class="search-field"><label>الحالة</label><select id="uStatus">
        <option value="active" ${!u || u.status === 'active' ? 'selected' : ''}>نشط</option>
        <option value="disabled" ${u && u.status === 'disabled' ? 'selected' : ''}>موقوف</option></select></div>
      <div class="search-field"><label>الرقم الضريبي</label><input id="uTax" value="${v('taxNumber')}"></div>
      <div class="search-field"><label>عميل العقد</label><input id="uContract" value="${v('contractCustomerId')}"></div>
      <div class="search-field"><label>عملاء إضافيون (مفصولون بفاصلة)</label><input id="uCustIds" value="${esc(((u && u.customerIds) || []).join(', '))}"></div>
      <div class="search-field"><label>بريد إضافي (مفصول بفاصلة)</label><input id="uAddEmails" value="${esc(((u && u.additionalEmails) || []).join(', '))}"></div>
    </div>`, [
    { label: 'حفظ', cls: 'btn-primary', onClick: async () => {
      const body = {
        id: u ? u.id : undefined,
        username: $('#uName').value.trim(),
        email: $('#uEmail').value.trim() || null,
        password: $('#uPass').value || undefined,
        userType: $('#uType').value,
        status: $('#uStatus').value,
        taxNumber: $('#uTax').value.trim() || null,
        contractCustomerId: $('#uContract').value.trim() || null,
        customerIds: $('#uCustIds').value.split(',').map((s) => s.trim()).filter(Boolean),
        additionalEmails: $('#uAddEmails').value.split(',').map((s) => s.trim()).filter(Boolean),
      };
      if (!body.username) return alert('اسم المستخدم مطلوب');
      if (isNew && !body.password) return alert('كلمة المرور مطلوبة لمستخدم جديد');
      try {
        await api.saveUser(body);
        closeModal();
        await loadUsers();
      } catch (e) { alert('فشل الحفظ: ' + e.message); }
    } },
  ]);
}

async function deleteUser(u) {
  if (!u) return;
  if (!confirm(`حذف المستخدم ${u.username}؟`)) return;
  try {
    await api.deleteUser(u.id);
    await loadUsers();
  } catch (e) { alert('فشل الحذف: ' + e.message); }
}

/* ------------------------------------------------------------- modal */

function openModal(title, bodyHtml, actions = []) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHtml;
  const box = $('#modalActions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.cls || 'btn-outline');
    b.textContent = a.label;
    b.onclick = a.onClick;
    box.appendChild(b);
  }
  $('#modal').classList.add('show');
}

function closeModal() { $('#modal').classList.remove('show'); }

/* ------------------------------------------------------------- boot */

$('#loginBtn').onclick = doLogin;
$('#guestBtn').onclick = doGuest;
$('#loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
$('#logoutBtn').onclick = logout;
$('#modalClose').onclick = closeModal;
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
$('#menuToggle').onclick = () => $('#sidebar').classList.toggle('open');
$('#themeToggle').onclick = () => {
  const dark = document.body.classList.toggle('dark-mode');
  document.body.classList.toggle('light-mode', !dark);
};
$$('[data-login-tab]').forEach((b) => (b.onclick = () => {
  $$('[data-login-tab]').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  $('#loginForm').classList.toggle('active', b.dataset.loginTab === 'login');
  $('#guestForm').classList.toggle('active', b.dataset.loginTab === 'guest');
}));
window.addEventListener('hashchange', route);

(async function boot() {
  try {
    ME = await api.me();
    showApp();
  } catch {
    showLogin('', 'info');
  }
})();

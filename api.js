/**
 * DCHC-Inv — browser-side XML parser and import client.
 *
 * Parses a Navis N4 ARGO export (datatxt_Q*.txt) in the admin's browser and
 * pushes it to the Worker in small batches. Mirrors tools/convert.py exactly:
 * same columns, same normalisation, same tax handling.
 *
 * Works in the browser and in Node (for tests) — no DOM APIs.
 */

const DEC = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function xmlDecode(s) {
  if (!s || s.indexOf('&') === -1) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return DEC[ent] ?? m;
  });
}

const ATTR_RE = /([a-zA-Z][a-zA-Z0-9_-]*)="([^"]*)"/g;
function attrs(str) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(str)) !== null) out[m[1]] = xmlDecode(m[2]);
  return out;
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const d10 = (v) => (v && v.length >= 10 ? v.slice(0, 10) : v ?? null);
export const normContainer = (v) => (v ? String(v).toUpperCase().replace(/[^A-Z0-9]/g, '') || null : null);

const TAX_RATE_RE = /<tax-rate\s+([^>]*?)\/?>/g;
const TAX_RE = /<tax\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/tax>)/g;
const CHARGE_RE = /<charge\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/charge>)/g;
const PARAM_RE = /<parameter\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/parameter>)/g;

function parseCharges(inner) {
  const charges = [];
  let m;
  CHARGE_RE.lastIndex = 0;
  while ((m = CHARGE_RE.exec(inner)) !== null) {
    const c = attrs(m[1]);
    const body = m[2] || '';
    const taxes = [];
    // invoice-level <tax> elements are duplicates of charge-level tax: only take ones inside this charge
    TAX_RE.lastIndex = 0;
    let t;
    while ((t = TAX_RE.exec(body)) !== null) {
      const rec = attrs(t[1]);
      const trBody = t[2] || '';
      let rate = null, taxId = null, eff = null;
      TAX_RATE_RE.lastIndex = 0;
      const tr = TAX_RATE_RE.exec(trBody);
      if (tr) {
        const a = attrs(tr[1]);
        rate = num(a.rate);
        taxId = a['tax-id'] ?? null;
        eff = a['effective-date'] ?? null;
      }
      taxes.push({
        amount: num(rec.amount),
        taxId,
        rate,
        effectiveDate: eff,
        created: rec.created ?? null,
        creator: rec.creator ?? null,
      });
    }
    const qb = num(c['quantity-billed']);
    charges.push({
      lineNo: charges.length + 1,
      eventType: c['event-type-id'] ?? null,
      containerRaw: c['entity-id'] ?? null,
      containerNorm: normContainer(c['entity-id']),
      description: c.description ?? null,
      eventFrom: c['event-performed-from'] ?? null,
      eventTo: c['event-performed-to'] ?? null,
      tariff: c['tariff-id'] ?? null,
      rateBilled: num(c['rate-billed']),
      quantityBilled: qb === null ? 1 : qb,
      amount: num(c.amount),
      exchRate: num(c['exchange-rate']),
      isFlatRate: c['is-flat-rate'] ?? null,
      flatRateAmount: num(c['flat-rate-amount']),
      quantity: num(c.quantity),
      quantityUnit: c['quantity-unit'] ?? null,
      storageDays: Math.max(1, Math.round(qb || 1)),
      extractGkey: c['extract-gkey'] ?? null,
      created: c.created ?? null,
      creator: c.creator ?? null,
      changed: c.changed ?? null,
      changer: c.changer ?? null,
      notes: c.notes ?? null,
      paidThruDay: c['paid-thru-day'] ?? null,
      prevPaidThruDay: c['prev-paid-thru-day'] ?? null,
      rateMin: num(c['rate-min-amount']),
      rateMax: num(c['rate-max-amount']),
      qtyDivisor: num(c['qty-divisor']),
      taxes,
    });
  }
  return charges;
}

/** Parse the whole XML text into invoice objects (schema-shaped). */
export function parseXmlText(text, sourceName = '') {
  const invoices = [];
  const dates = [];
  // top-level invoice elements only (a <invoice> never nests inside another)
  const INV_RE = /<invoice\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/invoice>)/g;
  let m;
  while ((m = INV_RE.exec(text)) !== null) {
    const a = attrs(m[1]);
    const fn = a['final-number'];
    if (!fn) continue;
    const inner = m[2] || '';
    const charges = parseCharges(inner);
    const params = [];
    PARAM_RE.lastIndex = 0;
    let p;
    while ((p = PARAM_RE.exec(inner)) !== null) {
      const pa = attrs(p[1]);
      params.push({ metafieldId: pa['metafield-id'] ?? null, label: pa['reportable-field'] ?? null, value: pa.value ?? null });
    }
    const containers = [...new Set(charges.map((c) => c.containerNorm).filter(Boolean))];
    const finalized = d10(a['finalized-date']);
    if (finalized) dates.push(finalized);
    invoices.push({
      finalNumber: fn,
      draftNumber: a['draft-number'] ?? null,
      finalizedDate: finalized,
      status: a.status ?? null,
      isMerged: a['is-merged'] ?? null,
      invoiceType: a['invoice-type-id'] ?? null,
      currency: a.currency ?? null,
      payeeCustomer: a['payee-customer-id'] ?? null,
      payeeNorm: (a['payee-customer-id'] || '').toLowerCase(),
      payeeRole: a['payee-customer-role'] ?? null,
      contractCustomer: a['contract-customer-id'] ?? null,
      contractNorm: (a['contract-customer-id'] || '').toLowerCase(),
      contractRole: a['contract-customer-role'] ?? null,
      totalCharges: num(a['total-charges']),
      totalDiscounts: num(a['total-discounts']),
      totalTaxes: num(a['total-taxes']),
      totalTotal: num(a['total-total']),
      totalCredits: num(a['total-credits']),
      totalCreditTaxes: num(a['total-credit-taxes']),
      totalPaid: num(a['total-paid']),
      totalOwed: num(a['total-owed']),
      vessel: a['key-word1'] ?? null,
      blNumber: a['key-word2'] ?? null,
      lineOperator: a['key-word3'] ?? null,
      facilityId: a['facility-id'] ?? null,
      facilityName: a['facility-name'] ?? null,
      exRate: num(a['flex-string-06']),
      flexS02: a['flex-string-02'] ?? null, flexS03: a['flex-string-03'] ?? null,
      flexS04: a['flex-string-04'] ?? null, flexS05: a['flex-string-05'] ?? null,
      flexS07: a['flex-string-07'] ?? null, flexS08: a['flex-string-08'] ?? null,
      flexS09: a['flex-string-09'] ?? null, flexS10: a['flex-string-10'] ?? null,
      flexD01: a['flex-date-01'] ?? null, flexD02: a['flex-date-02'] ?? null, flexD03: a['flex-date-03'] ?? null,
      flexLong03: a['flex-long-03'] ?? null,
      created: a.created ?? null,
      changed: a.changed ?? null,
      isPostponed: /^p/i.test(fn) ? 1 : 0,
      isCash: /^c/i.test(fn) ? 1 : 0,
      sourceFile: sourceName,
      charges,
      parameters: params,
      containers,
    });
  }
  dates.sort();
  return { invoices, firstDate: dates[0] || null, lastDate: dates[dates.length - 1] || null };
}

export async function sha256Hex(bytes) {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer ?? bytes;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ API */

export class Api {
  constructor(base = '') {
    this.base = base;
    this.cookie = null; // only used outside the browser; browsers send the cookie themselves
  }

  async call(path, { method = 'GET', body, raw = false } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (this.cookie) headers.Cookie = this.cookie;
    const res = await fetch(this.base + path, {
      method,
      credentials: 'include',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const data = raw ? await res.text() : await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  login(username, password) { return this.call('/api/login', { method: 'POST', body: { username, password } }); }
  guest(taxNumber, blNumber) { return this.call('/api/guest', { method: 'POST', body: { taxNumber, blNumber } }); }
  me() { return this.call('/api/me'); }
  logout() { return this.call('/api/logout'); }
  invoices(params) {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined));
    return this.call(`/api/invoices?${q}`);
  }
  invoice(finalNumber) { return this.call(`/api/invoices/${encodeURIComponent(finalNumber)}`); }
  containers(number) { return this.call(`/api/containers/${encodeURIComponent(number)}`); }
  containerLookup(list) { return this.call('/api/containers/lookup', { method: 'POST', body: { list } }); }
  reports(type, from, to) { return this.call(`/api/reports?type=${type}&from=${from || ''}&to=${to || ''}`); }
  statement(account, from, to) {
    const q = new URLSearchParams({ account, from: from || '', to: to || '' });
    return this.call(`/api/statement?${q}`);
  }
  markViewed(keys) { return this.call('/api/viewed', { method: 'POST', body: { keys } }); }

  // admin
  files() { return this.call('/api/admin/files'); }
  users() { return this.call('/api/admin/users'); }
  saveUser(user) { return this.call('/api/admin/users', { method: 'POST', body: user }); }
  deleteUser(id) { return this.call(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  /**
   * Upload one parsed file in batches. Calls onProgress({done, total, invoices}).
   * Returns the server's summary.
   */
  async importFile(meta, invoices, { chunkSize = 25, onProgress, signal } = {}) {
    const chunks = Math.ceil(invoices.length / chunkSize);
    let done = 0;
    for (let i = 0; i < invoices.length; i += chunkSize) {
      if (signal?.aborted) throw new Error('cancelled');
      const slice = invoices.slice(i, i + chunkSize);
      const res = await this.call('/api/admin/import', {
        method: 'POST',
        body: { file: meta, chunk: { index: done, total: chunks }, invoices: slice, last: i + chunkSize >= invoices.length },
      });
      done++;
      onProgress?.({ done, total: chunks, invoices: Math.min(i + chunkSize, invoices.length), server: res });
    }
    return { chunks: done, invoices: invoices.length };
  }
}

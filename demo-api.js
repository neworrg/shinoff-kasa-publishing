// Демо-бэкенд для статичного хостинга (GitHub Pages): те же /api/*-ответы, что у сервера,
// но состояние хранится в localStorage браузера. Нужен только для показа.
(() => {
  const KEY = 'kasa_demo_state_v2';
  const POINTS = [{ id: 1, name: 'Гетьмана Мазепи' }, { id: 2, name: 'Немирівське шосе' }];
  const SEED_CASHIERS = [
    { id: 1, name: 'Власник', pin: '1111', role: 'owner', point_id: 1, active: 1 },
    { id: 2, name: 'Касир Мазепи', pin: '2222', role: 'cashier', point_id: 1, active: 1 },
    { id: 3, name: 'Касир Немирів', pin: '3333', role: 'cashier', point_id: 2, active: 1 }
  ];

  const origFetch = window.fetch.bind(window);
  const json = (code, body) => new Response(JSON.stringify(body), {
    status: code, headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
  const nowIso = () => new Date().toISOString();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

  let state = null;

  async function loadCatalogSeed() {
    const r = await origFetch('data/catalog.json');
    const data = await r.json();
    const groups = [], products = [];
    let pid = 1;
    data.groups.forEach((g, gi) => {
      const gid = gi + 1;
      groups.push({ id: gid, name: g.name });
      g.items.forEach((it, ii) => {
        products.push({ id: pid++, group_id: gid, name: it.name, descr: it.desc || '', price: it.price, active: 1, sort: ii });
      });
    });
    return { groups, products };
  }

  async function init() {
    if (state) return state;
    const raw = localStorage.getItem(KEY);
    if (raw) { try { state = JSON.parse(raw); return state; } catch {} }
    const { groups, products } = await loadCatalogSeed();
    state = { groups, products, cashiers: SEED_CASHIERS, shifts: [], receipts: [], session: null, seq: 1 };
    save();
    return state;
  }
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  const current = () => {
    if (!state.session) return null;
    const cashier = state.cashiers.find((c) => c.id === state.session.cashierId && c.active);
    if (!cashier) return null;
    const point = POINTS.find((p) => p.id === cashier.point_id);
    return { cashier, point };
  };
  const openShift = (pointId) => state.shifts.find((s) => s.point_id === pointId && s.status === 'open');

  const receiptView = (r) => ({
    uuid: r.uuid, kind: r.kind, payment: r.payment, total: r.total,
    discount_pct: r.discount_pct, fiscal_number: r.fiscal_number, fiscal_code: r.fiscal_code,
    fiscal_date: r.fiscal_date, status: r.status, returned: !!r.returned,
    parent_uuid: r.parent_uuid, created_at: r.created_at, items: r.items
  });

  const fiscal = () => 'ДЕМО-' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

  function zTotals(shiftId) {
    const rs = state.receipts.filter((r) => r.shift_id === shiftId);
    const sum = (kind, pay) => rs.filter((r) => r.kind === kind && r.payment === pay).reduce((s, r) => s + r.total, 0);
    return {
      cash_sales: sum('sale', 'cash'), card_sales: sum('sale', 'card'),
      cash_returns: sum('return', 'cash'), card_returns: sum('return', 'card'),
      count: rs.filter((r) => r.kind === 'sale').length,
      returns: rs.filter((r) => r.kind === 'return').length,
      total: sum('sale', 'cash') + sum('sale', 'card') - sum('return', 'cash') - sum('return', 'card')
    };
  }

  async function handle(method, path, body) {
    await init();
    const [p, qs] = path.split('?');

    if (method === 'POST' && p === '/api/auth/login') {
      const c = state.cashiers.find((x) => x.active && x.pin === String(body.pin || ''));
      if (!c) return json(401, { error: 'Невірний PIN' });
      state.session = { token: 'demo-' + uuid(), cashierId: c.id };
      save();
      const point = POINTS.find((x) => x.id === c.point_id);
      const shift = openShift(c.point_id);
      return json(200, {
        token: state.session.token,
        cashier: { id: c.id, name: c.name, role: c.role }, point, mode: 'mock',
        shift: shift ? { uuid: shift.uuid, opened_at: shift.opened_at } : null
      });
    }

    const u = current();
    if (!u && p !== '/api/catalog') return json(401, { error: 'Потрібно увійти' });

    if (method === 'GET' && p === '/api/whoami')
      return json(200, { cashier: { id: u.cashier.id, name: u.cashier.name, role: u.cashier.role }, point: u.point, mode: 'mock' });

    if (method === 'GET' && p === '/api/catalog') {
      return json(200, {
        groups: state.groups.map((g) => ({
          id: g.id, name: g.name,
          items: state.products.filter((x) => x.active && x.group_id === g.id)
            .sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((x) => ({ id: x.id, name: x.name, descr: x.descr, price: x.price }))
        }))
      });
    }

    if (method === 'GET' && p === '/api/shift/current') {
      const sh = openShift(u.cashier.point_id);
      if (!sh) return json(200, { shift: null });
      const receipts = state.receipts.filter((r) => r.shift_id === sh.id).slice().reverse().map(receiptView);
      return json(200, { shift: { uuid: sh.uuid, id: sh.id, opened_at: sh.opened_at, opening_cash: 0 }, receipts });
    }

    if (method === 'POST' && p === '/api/shift/open') {
      if (openShift(u.cashier.point_id)) return json(409, { error: 'Зміна на цій точці вже відкрита' });
      const sh = { id: state.seq++, uuid: uuid(), point_id: u.cashier.point_id, cashier_id: u.cashier.id, status: 'open', opened_at: nowIso() };
      state.shifts.push(sh); save();
      return json(200, { shift: { uuid: sh.uuid, id: sh.id, opened_at: sh.opened_at, opening_cash: 0 } });
    }

    if (method === 'POST' && p === '/api/shift/close') {
      const sh = openShift(u.cashier.point_id);
      if (!sh) return json(409, { error: 'Немає відкритої зміни' });
      const z = zTotals(sh.id);
      sh.status = 'closed'; sh.closed_at = nowIso(); sh.z_number = 'Z-' + Math.floor(Math.random() * 1e8);
      save();
      return json(200, { ok: true, z: { ...z, fiscal_number: sh.z_number } });
    }

    if (method === 'GET' && p === '/api/report/x') {
      const sh = openShift(u.cashier.point_id);
      if (!sh) return json(409, { error: 'Немає відкритої зміни' });
      return json(200, { shift: { uuid: sh.uuid, opened_at: sh.opened_at }, ...zTotals(sh.id) });
    }

    if (method === 'POST' && p === '/api/receipts') {
      const sh = openShift(u.cashier.point_id);
      if (!sh) return json(409, { error: 'Спочатку відкрийте зміну' });
      const rows = Array.isArray(body.items) ? body.items : [];
      if (!rows.length) return json(400, { error: 'Кошик порожній' });
      const items = []; let subtotal = 0;
      for (const r of rows) {
        const pr = state.products.find((x) => x.id === Number(r.id) && x.active);
        if (!pr) return json(400, { error: 'Невідома позиція' });
        const qty = Math.max(1, Math.min(99, Math.floor(Number(r.qty) || 1)));
        items.push({ id: pr.id, name: pr.name, price: pr.price, qty, sum: pr.price * qty });
        subtotal += pr.price * qty;
      }
      const discount = Math.max(0, Math.min(100, Math.floor(Number(body.discount) || 0)));
      const total = Math.round(subtotal * (1 - discount / 100));
      const rec = {
        uuid: uuid(), shift_id: sh.id, point_id: u.cashier.point_id, cashier_id: u.cashier.id,
        kind: 'sale', parent_uuid: null, payment: body.payment === 'card' ? 'card' : 'cash',
        total, discount_pct: discount, fiscal_number: fiscal(), fiscal_code: fiscal(),
        fiscal_date: nowIso(), status: 'done', returned: 0, created_at: nowIso(), items
      };
      state.receipts.push(rec); save();
      return json(200, { ok: true, receipt: receiptView(rec) });
    }

    if (method === 'GET' && p === '/api/receipts') {
      const sh = openShift(u.cashier.point_id);
      const list = sh ? state.receipts.filter((r) => r.shift_id === sh.id).slice().reverse() : [];
      return json(200, { receipts: list.map(receiptView) });
    }

    if (method === 'POST' && /^\/api\/receipts\/[^/]+\/return$/.test(p)) {
      const id = decodeURIComponent(p.split('/')[3]);
      const orig = state.receipts.find((r) => r.uuid === id && r.kind === 'sale');
      if (!orig) return json(404, { error: 'Чек не знайдено' });
      if (orig.returned) return json(409, { error: 'Цей чек вже повернено' });
      const sh = openShift(u.cashier.point_id);
      if (!sh) return json(409, { error: 'Спочатку відкрийте зміну' });
      const rec = {
        uuid: uuid(), shift_id: sh.id, point_id: u.cashier.point_id, cashier_id: u.cashier.id,
        kind: 'return', parent_uuid: orig.uuid, payment: orig.payment, total: orig.total,
        discount_pct: orig.discount_pct, fiscal_number: fiscal(), fiscal_code: fiscal(),
        fiscal_date: nowIso(), status: 'done', returned: 0, created_at: nowIso(), items: orig.items
      };
      state.receipts.push(rec); orig.returned = 1; save();
      return json(200, { ok: true, receipt: receiptView(rec) });
    }

    if (p.startsWith('/api/admin/') && (!u || u.cashier.role !== 'owner'))
      return json(403, { error: 'Тільки власник' });

    if (method === 'GET' && p === '/api/admin/products')
      return json(200, { groups: state.groups, products: state.products });

    if (method === 'POST' && p === '/api/admin/products') {
      const b = body || {};
      const price = Math.round(Number(b.price));
      if (!String(b.name || '').trim()) return json(400, { error: 'Вкажіть назву' });
      if (!Number.isFinite(price) || price < 0) return json(400, { error: 'Некоректна ціна' });
      if (b.id) {
        const pr = state.products.find((x) => x.id === Number(b.id));
        if (!pr) return json(404, { error: 'Не знайдено' });
        pr.name = b.name; pr.descr = b.descr || ''; pr.price = price; pr.active = b.active === 0 ? 0 : 1;
        save(); return json(200, { ok: true, id: pr.id });
      }
      const pr = { id: state.seq++, group_id: Number(b.group_id) || 1, name: b.name, descr: b.descr || '', price, active: 1, sort: 99 };
      state.products.push(pr); save();
      return json(200, { ok: true, id: pr.id });
    }

    if (method === 'GET' && p === '/api/admin/cashiers')
      return json(200, {
        cashiers: state.cashiers.map((c) => ({ id: c.id, name: c.name, role: c.role, point_id: c.point_id, active: c.active, point: (POINTS.find((x) => x.id === c.point_id) || {}).name })),
        points: POINTS
      });

    if (method === 'POST' && p === '/api/admin/cashiers') {
      const b = body || {};
      if (!String(b.name || '').trim()) return json(400, { error: 'Вкажіть імʼя' });
      if (b.id) {
        const c = state.cashiers.find((x) => x.id === Number(b.id));
        if (!c) return json(404, { error: 'Не знайдено' });
        c.name = b.name; c.point_id = Number(b.point_id) || c.point_id;
        if (b.pin) c.pin = String(b.pin);
        save(); return json(200, { ok: true, id: c.id });
      }
      if (!/^\d{4,8}$/.test(String(b.pin || ''))) return json(400, { error: 'PIN — 4–8 цифр' });
      const c = { id: state.seq++, name: b.name, pin: String(b.pin), role: b.role === 'owner' ? 'owner' : 'cashier', point_id: Number(b.point_id) || 1, active: 1 };
      state.cashiers.push(c); save();
      return json(200, { ok: true, id: c.id });
    }

    return json(404, { error: 'not found' });
  }

  window.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!url.startsWith('/api/')) return origFetch(input, opts);
    let body = {};
    try { body = opts.body ? JSON.parse(opts.body) : {}; } catch {}
    return handle((opts.method || 'GET').toUpperCase(), url, body);
  };
})();

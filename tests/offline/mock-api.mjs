import assert from 'node:assert/strict';

let count = 0;
// Every request is intercepted before any network access or accounting action.
globalThis.fetch = async input => {
  const request = input instanceof Request ? input : new Request(input);
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://my.sevdesk.de');
  assert.ok(url.pathname.startsWith('/api/v1/'));
  assert.equal(request.headers.get('Authorization'), 'synthetic-token');
  const bodyText = await request.text();
  const data = { method: request.method, path: url.pathname.slice('/api/v1'.length), query: Object.fromEntries(url.searchParams), body: bodyText ? JSON.parse(bodyText) : null, count: ++count };
  if (url.pathname.endsWith('/Contact/999')) {
    return Response.json({ message: 'Synthetic provider error' }, { status: 400 });
  }
  // Transaction lists: 7 synthetic transactions with mixed status, honouring limit/offset.
  if (request.method === 'GET' && url.pathname === '/api/v1/CheckAccountTransaction') {
    const all = ['100', '300', '400', '100', '200', '100', '400'].map((status, i) => ({
      id: String(i + 1), status, amount: i % 2 ? '25' : '-10',
      ...(i === 6 ? { targetTransaction: { id: '5', objectName: 'CheckAccountTransaction' } } : {}),
    }));
    if (url.searchParams.has('onlyCredit') || url.searchParams.has('onlyDebit')) throw new Error('credit/debit must be filtered locally');
    const off = Number(url.searchParams.get('offset') ?? 0), lim = Number(url.searchParams.get('limit') ?? 100);
    data.objects = all.slice(off, off + lim);
  }
  // Single transaction lookup: id 5 is open, 6 is private, 7 is booked, 8 is enshrined-open.
  const tx = /^\/api\/v1\/CheckAccountTransaction\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && tx) {
    const st = { '5': '100', '6': '300', '7': '400', '8': '100' }[tx[1]] ?? '100';
    data.objects = [{ id: tx[1], status: st, checkAccount: { id: '77', objectName: 'CheckAccount' }, enshrined: tx[1] === '8' ? '2026-01-01T00:00:00+01:00' : null }];
  }
  // Transaction logs: transaction 3 (booked) is linked to voucher 9 and invoice 4.
  if (request.method === 'GET' && url.pathname === '/api/v1/CheckAccountTransactionLog') {
    const txId = url.searchParams.get('checkAccountTransaction[id]');
    data.objects = txId === '3' ? [
      { id: 'l1', object: { id: '9', objectName: 'Voucher' }, amount: '-11.90' },
      { id: 'l2', object: { id: '4', objectName: 'Invoice' }, amount: '50' },
    ] : [];
  }
  // Invoice list: invoices 1 and 3 belong to contact 10 (Kunde GmbH), invoice 2 to contact 11 (Bäckerei Schulz).
  if (request.method === 'GET' && url.pathname === '/api/v1/Invoice') {
    const all = [
      { id: '1', invoiceNumber: 'RE-1', invoiceDate: '2026-01-05T00:00:00+01:00', status: '1000', sumGross: '20', contact: { id: '10', objectName: 'Contact', name: 'Kunde GmbH' }, contactPerson: { id: '5', objectName: 'SevUser' } },
      { id: '2', invoiceNumber: 'RE-2', invoiceDate: '2026-02-01T00:00:00+01:00', status: '200', sumGross: '5', timeToPay: '14', contact: { id: '11', objectName: 'Contact', name: 'Bäckerei Schulz' } },
      { id: '3', invoiceNumber: 'RE-3', invoiceDate: '2026-03-01T00:00:00+01:00', status: '200', sumGross: '30', timeToPay: '36500', contact: { id: '10', objectName: 'Contact', name: 'Kunde GmbH' } },
    ];
    const cid = url.searchParams.get('contact[id]');
    const filtered = all.filter(x => !cid || x.contact.id === cid);
    const off = Number(url.searchParams.get('offset') ?? 0), lim = Number(url.searchParams.get('limit') ?? 100);
    data.objects = filtered.slice(off, off + lim);
  }
  // Invoice positions: filterable by invoice[id] and part[id].
  if (request.method === 'GET' && url.pathname === '/api/v1/InvoicePos') {
    const pos = (id, inv, nr, name, part, text = null) => ({ id, positionNumber: String(nr), name, text, quantity: '2', priceNet: '5', taxRate: '19', sumNetAccounting: '10', invoice: { id: inv, objectName: 'Invoice' }, part: part ? { id: part, objectName: 'Part' } : null });
    const all = [
      pos('51', '1', 1, 'Kaffee Crema', '100'), pos('52', '1', 2, 'Milch', '101'),
      pos('53', '2', 1, 'Kakao', '102'),
      pos('57', '7', 1, 'Entwurfsposten', null), pos('58', '7', 3, 'Zweiter Posten', '101'),
      pos('55', '3', 2, 'Wartung', null, 'Entkalkung'), pos('54', '3', 1, 'Espresso', '100', 'Kaffee Bohnen 1kg'),
    ];
    const invId = url.searchParams.get('invoice[id]'), partId = url.searchParams.get('part[id]');
    const filtered = all.filter(p => (!invId || p.invoice.id === invId) && (!partId || p.part?.id === partId));
    const off = Number(url.searchParams.get('offset') ?? 0), lim = Number(url.searchParams.get('limit') ?? 100);
    data.objects = filtered.slice(off, off + lim);
  }
  // Generic list helper: equality filters on query params, then limit/offset.
  const page = (all, filters) => {
    const filtered = all.filter(x => Object.entries(filters).every(([param, get]) => !url.searchParams.has(param) || String(get(x)) === url.searchParams.get(param)));
    const off = Number(url.searchParams.get('offset') ?? 0), lim = Number(url.searchParams.get('limit') ?? 100);
    return filtered.slice(off, off + lim);
  };
  if (request.method === 'GET' && url.pathname === '/api/v1/Order') {
    data.objects = page([
      { id: '21', orderNumber: 'AN-1001', orderDate: '2026-04-01T00:00:00+02:00', orderType: 'AN', status: '200', sumNet: '100', sumGross: '119', header: 'Angebot Kaffeeautomat', contact: { id: '10', name: 'Kunde GmbH' } },
      { id: '22', orderNumber: 'AB-1002', orderDate: '2026-04-05T00:00:00+02:00', orderType: 'AB', status: '500', sumNet: '50', sumGross: '59.5', header: 'Auftrag', contact: { id: '11', name: 'Bäckerei Schulz' } },
    ], { orderType: x => x.orderType, 'contact[id]': x => x.contact.id });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/OrderPos') {
    data.objects = page([
      { id: '61', positionNumber: '1', name: 'Kaffeeautomat X1', quantity: '1', priceNet: '100', order: { id: '21' }, part: { id: '200' } },
      { id: '62', positionNumber: '1', name: 'Wartungsvertrag', quantity: '1', priceNet: '50', order: { id: '22' }, part: null },
    ], { 'order[id]': x => x.order.id });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/CreditNote') {
    data.objects = page([
      { id: '31', creditNoteNumber: 'GU-1', creditNoteDate: '2026-05-01T00:00:00+02:00', status: '200', sumNet: '10', sumGross: '11.9', contact: { id: '10', name: 'Kunde GmbH' } },
    ], { 'contact[id]': x => x.contact.id });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/CreditNotePos') {
    data.objects = page([{ id: '71', positionNumber: '1', name: 'Gutschrift Kaffee', quantity: '1', priceNet: '10', creditNote: { id: '31' } }], { 'creditNote[id]': x => x.creditNote.id });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/Voucher') {
    data.objects = page([
      { id: '41', voucherDate: '2026-06-01T00:00:00+02:00', description: 'RE 4711', supplierName: 'Großhandel Meier', status: '100', creditDebit: 'C', sumNet: '200', sumGross: '238', supplier: { id: '12', name: 'Großhandel Meier' } },
      { id: '42', voucherDate: '2026-06-02T00:00:00+02:00', description: 'Tankquittung', supplierName: 'Tankstelle', status: '1000', creditDebit: 'C', sumNet: '50', sumGross: '59.5' },
    ], { creditDebit: x => x.creditDebit });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/VoucherPos') {
    data.objects = page([
      { id: '81', voucher: { id: '41' }, comment: 'Kaffeebohnen', sumNet: '200', taxRate: '7' },
      { id: '82', voucher: { id: '42' }, comment: 'Diesel', sumNet: '50', taxRate: '19' },
    ], { 'voucher[id]': x => x.voucher.id });
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/Contact') {
    data.objects = page([
      { id: '10', name: 'Kunde GmbH', customerNumber: '1000', category: { id: '3' } },
      { id: '11', name: 'Bäckerei Schulz', customerNumber: '1001', category: { id: '3' } },
      { id: '12', name: 'Großhandel Meier', customerNumber: '2000', category: { id: '4' } },
      { id: '13', name: null, surename: 'Anna', familyname: 'Schulz', customerNumber: '1002', category: { id: '3' }, parent: { id: '11' } },
    ], { customerNumber: x => x.customerNumber, 'category[id]': x => x.category.id });
  }
  const inv = /^\/api\/v1\/Invoice\/(\d+)$/.exec(url.pathname);
  // Invoice 7 is an editable draft, invoice 8 an enshrined draft, all others are paid.
  if (request.method === 'GET' && inv) data.objects = [{ id: inv[1], objectName: 'Invoice', invoiceNumber: 'RE-' + inv[1], invoiceDate: '2026-12-01', sumGross: '50',
    status: inv[1] === '7' || inv[1] === '8' ? '100' : '1000', enshrined: inv[1] === '8' ? '2026-12-02' : null, addressName: 'Kunde GmbH',
    contact: { id: '10', objectName: 'Contact' }, contactPerson: { id: '5', objectName: 'SevUser' }, taxRule: { id: '1', objectName: 'TaxRule' },
    invoiceType: 'RE', currency: 'EUR', create: '2026-12-01', sevClient: { id: '99', objectName: 'SevClient' } }];
  // Single order: 21 is sent (editable), 23 is invoiced (not editable). Single credit note 31 is a draft.
  const ord = /^\/api\/v1\/Order\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && ord) data.objects = [{ id: ord[1], objectName: 'Order', orderNumber: 'AN-' + ord[1], status: ord[1] === '23' ? '1000' : '200', contact: { id: '10', objectName: 'Contact' } }];
  const cn = /^\/api\/v1\/CreditNote\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && cn) data.objects = [{ id: cn[1], objectName: 'CreditNote', creditNoteNumber: 'GU-' + cn[1], status: '100', contact: { id: '10', objectName: 'Contact' }, bookingCategory: 'PROVISION' }];
  const part = /^\/api\/v1\/Part\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && part) data.objects = [{ id: part[1], name: 'Kaffee Crema 1kg', priceNet: '12.5', taxRate: '7', unity: { id: '1', objectName: 'Unity' } }];
  // Voucher lookups carry creditDebit: voucher 2 is a revenue voucher (D), all others are expenses (C).
  const voucher = /^\/api\/v1\/Voucher\/(\d+)$/.exec(url.pathname);
  // Voucher 3 is paid (not editable), all others are open.
  if (request.method === 'GET' && voucher) data.objects = [{ id: voucher[1], objectName: 'Voucher', creditDebit: voucher[1] === '2' ? 'D' : 'C', supplierName: 'Lieferant ' + voucher[1], sumGross: '11.90',
    status: voucher[1] === '3' ? '1000' : '100', voucherDate: '2026-06-01', taxRule: { id: '9', objectName: 'TaxRule' }, voucherType: 'VOU' }];
  return Response.json(data);
};

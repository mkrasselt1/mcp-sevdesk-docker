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
    const all = ['100', '300', '400', '100', '200', '100', '400'].map((status, i) => ({ id: String(i + 1), status }));
    const off = Number(url.searchParams.get('offset') ?? 0), lim = Number(url.searchParams.get('limit') ?? 100);
    data.objects = all.slice(off, off + lim);
  }
  // Single transaction lookup: id 5 is open, 6 is private, 7 is booked, 8 is enshrined-open.
  const tx = /^\/api\/v1\/CheckAccountTransaction\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && tx) {
    const st = { '5': '100', '6': '300', '7': '400', '8': '100' }[tx[1]] ?? '100';
    data.objects = [{ id: tx[1], status: st, enshrined: tx[1] === '8' ? '2026-01-01T00:00:00+01:00' : null }];
  }
  // Voucher lookups carry creditDebit: voucher 2 is a revenue voucher (D), all others are expenses (C).
  const voucher = /^\/api\/v1\/Voucher\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && voucher) data.objects = [{ id: voucher[1], creditDebit: voucher[1] === '2' ? 'D' : 'C' }];
  return Response.json(data);
};

import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function connect(t, extraEnv = { EMAIL_ALLOW_BCC: 'true', EMAIL_ALLOW_ANY_RECIPIENT: 'true' }) {
  const client = new Client({ name: 'offline-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', './tests/offline/mock-api.mjs', 'dist/index.js'],
    env: { PATH: process.env.PATH, SEVDESK_API_TOKEN: 'synthetic-token', ...extraEnv }, stderr: 'pipe' });
  t.after(() => client.close());
  await client.connect(transport);
  return client;
}

const booking = { amount: 10, date: '1700000000', type: 'N', checkAccountId: 1 };
const cases = [
  ['list_contacts', { name: 'Fixture', limit: 5 }, 'GET', '/Contact'],
  ['get_contact', { contactId: 1 }, 'GET', '/Contact/1'],
  ['create_contact', { name: 'Fixture', categoryId: 3 }, 'POST', '/Contact'],
  ['update_contact', { contactId: 1, name: 'Updated' }, 'PUT', '/Contact/1'],
  ['delete_contact', { contactId: 1 }, 'DELETE', '/Contact/1'],
  ['list_invoices', { status: '200' }, 'GET', '/Invoice'],
  ['get_invoice', { invoiceId: 1 }, 'GET', '/Invoice/1'],
  ['search_invoices', { contactId: 10 }, null, null],
  ['get_invoice_positions', { invoiceId: 1 }, null, null],
  ['search_orders', {}, null, null],
  ['search_credit_notes', {}, null, null],
  ['search_vouchers', {}, null, null],
  ['search_contacts', {}, null, null],
  ['get_order_positions', { orderId: 21 }, null, null],
  ['get_credit_note_positions', { creditNoteId: 31 }, null, null],
  ['get_invoice_pdf', { invoiceId: 1 }, 'GET', '/Invoice/1/getPdf'],
  ['send_invoice_by_email', { invoiceId: 1, toEmail: 'fixture@example.invalid', subject: 'Fixture', text: 'Body', bccEmail: 'bcc@example.invalid' }, 'POST', '/Invoice/1/sendViaEmail'],
  ['mark_invoice_as_sent', { invoiceId: 1, sendType: 'VM' }, 'PUT', '/Invoice/1/sendBy'],
  ['book_invoice', { invoiceId: 1, ...booking }, 'PUT', '/Invoice/1/bookAmount'],
  ['cancel_invoice', { invoiceId: 1 }, 'POST', '/Invoice/1/cancelInvoice'],
  ['list_vouchers', { status: '100', creditDebit: 'D' }, 'GET', '/Voucher'],
  ['get_voucher', { voucherId: 1 }, 'GET', '/Voucher/1'],
  ['book_voucher', { voucherId: 1, ...booking }, 'PUT', '/Voucher/1/bookAmount'],
  ['get_voucher_positions', { voucherId: 1 }, 'GET', '/VoucherPos'],
  ['upload_voucher_file', { voucherId: 1, fileName: 'fixture.pdf', base64Content: 'Zml4dHVyZQ==' }, 'POST', '/Voucher/Factory/uploadTempFile'],
  ['list_check_accounts', {}, 'GET', '/CheckAccount'],
  ['get_check_account', { checkAccountId: 1 }, 'GET', '/CheckAccount/1'],
  ['get_check_account_balance', { checkAccountId: 1, date: '1700000000' }, 'GET', '/CheckAccount/1/getBalanceAtDate'],
  ['list_transactions', { checkAccountId: 1 }, 'GET', '/CheckAccountTransaction'],
  ['get_transaction', { transactionId: 1 }, 'GET', '/CheckAccountTransaction/1'],
  ['set_transaction_private', { transactionId: 5 }, 'PUT', '/CheckAccountTransaction/5'],
  ['create_transaction', { checkAccountId: 1, amount: 10, valueDate: '2026-01-01' }, 'POST', '/CheckAccountTransaction'],
  ['list_parts', {}, 'GET', '/Part'],
  ['get_part', { partId: 1 }, 'GET', '/Part/1'],
  ['create_part', { name: 'Fixture', priceGross: 12.5 }, 'POST', '/Part'],
  ['update_part', { partId: 1, stock: 0, stockEnabled: false, priceNet: 0 }, 'PUT', '/Part/1'],
  ['get_part_stock', { partId: 1 }, 'GET', '/Part/1/getStock'],
  ['list_tags', {}, 'GET', '/Tag'],
  ['get_tag', { tagId: 1 }, 'GET', '/Tag/1'],
  ['create_tag', { name: 'Fixture', objectId: 1, objectName: 'Invoice' }, 'POST', '/Tag/Factory/create'],
  ['update_tag', { tagId: 1, name: 'Updated' }, 'PUT', '/Tag/1'],
  ['delete_tag', { tagId: 1 }, 'DELETE', '/Tag/1'],
  ['list_tag_relations', {}, 'GET', '/TagRelation'],
];

test('all 43 tools preserve discovery and authenticated HTTP dispatch after the Zod update', async t => {
  const client = await connect(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), cases.map(x => x[0]).sort());
  const schema = name => tools.find(x => x.name === name).inputSchema;
  assert.deepEqual(schema('list_invoices').properties.status.enum, ['100', '200', '1000']);
  assert.deepEqual(schema('create_tag').properties.objectName.enum, ['Invoice', 'Voucher', 'Order', 'CreditNote']);
  assert.deepEqual(schema('book_invoice').properties.type.enum, ['FULL_PAYMENT', 'N', 'CB', 'CF', 'O', 'OF', 'MTC']);
  assert.deepEqual(schema('get_contact').required, ['contactId']);
  assert.equal(schema('list_contacts').required, undefined);
  for (const [name, args, method, path] of cases) {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, name + ': ' + JSON.stringify(response));
    const result = JSON.parse(response.content[0].text);
    if (method === null) continue; // returns a summary instead of the echoed request; covered below
    assert.equal(result.method, method, name);
    assert.equal(result.path, path, name);
    if (name === 'create_contact') assert.deepEqual(result.body.category, { id: 3, objectName: 'Category' });
    if (name === 'book_invoice' || name === 'book_voucher') {
      // voucher 1 is an expense voucher (C) -> outgoing payment is booked negative
      assert.equal(result.body.amount, name === 'book_voucher' ? -10 : 10);
      assert.deepEqual(result.body.checkAccount, { id: 1, objectName: 'CheckAccount' });
    }
    if (name === 'send_invoice_by_email') assert.equal(result.body.bccEmail, args.bccEmail);
    if (name === 'mark_invoice_as_sent') assert.deepEqual(result.body, { sendType: 'VM', sendDraft: false });
    if (name === 'upload_voucher_file') assert.deepEqual(result.body, { content: args.base64Content, filename: 'fixture.pdf', base64: true, creditDebit: 'C' });
    if (name === 'update_part') assert.deepEqual(result.body, { stock: 0, stockEnabled: false, priceNet: '0' });
    if (name === 'create_part') assert.equal(result.body.priceGross, '12.5');
  }
});

test('invalid inputs and enum values fail before HTTP with structured parameter errors', async t => {
  const client = await connect(t);
  for (const [name, args] of [
    ['get_contact', { contactId: 'wrong' }],
    ['create_contact', {}],
    ['list_invoices', { status: 'invalid' }],
    ['create_tag', { name: 'Fixture', objectId: 1, objectName: 'Invalid' }],
    ['book_invoice', { invoiceId: 1, ...booking, amount: 'wrong' }],
  ]) {
    await assert.rejects(client.callTool({ name, arguments: args }), error => {
      assert.equal(error.code, -32602);
      assert.match(error.message, /Invalid parameters/);
      return true;
    });
  }
  await assert.rejects(client.callTool({ name: 'unknown_tool', arguments: {} }), /Unknown tool/);
  const response = await client.callTool({ name: 'get_contact', arguments: { contactId: 1 } });
  assert.equal(JSON.parse(response.content[0].text).count, 1);
});

test('provider errors retain the error response without leaking the synthetic token', async t => {
  const client = await connect(t);
  const response = await client.callTool({ name: 'get_contact', arguments: { contactId: 999 } });
  assert.equal(response.isError, true);
  assert.match(response.content[0].text, /Synthetic provider error/);
  assert.ok(!JSON.stringify(response).includes('synthetic-token'));
});

test('scope restriction hides and blocks tools outside the granted scopes', async t => {
  const client = await connect(t, { SEVDESK_SCOPES: 'sevdesk:read' });
  const { tools } = await client.listTools();
  assert.ok(tools.length > 0);
  assert.ok(tools.every(x => x.annotations.readOnlyHint === true));
  assert.ok(!tools.some(x => x.name === 'delete_contact'));
  await assert.rejects(client.callTool({ name: 'delete_contact', arguments: { contactId: 1 } }), /requires scope sevdesk:delete/);
});

test('email guardrails: BCC off by default, recipient allowlist, invalid addresses', async t => {
  const client = await connect(t, { EMAIL_ALLOWED_RECIPIENTS: '@example.invalid' });
  const base = { invoiceId: 1, subject: 'S', text: 'T' };
  let r = await client.callTool({ name: 'send_invoice_by_email', arguments: { ...base, toEmail: 'a@example.invalid', bccEmail: 'x@example.invalid' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /BCC/);
  r = await client.callTool({ name: 'send_invoice_by_email', arguments: { ...base, toEmail: 'evil@attacker.test' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /EMAIL_ALLOWED_RECIPIENTS/);
  r = await client.callTool({ name: 'send_invoice_by_email', arguments: { ...base, toEmail: 'a@example.invalid' } });
  assert.ok(!r.isError);
  r = await client.callTool({ name: 'send_invoice_by_email', arguments: { ...base, toEmail: 'a@example.invalid', additionalAttachments: '5,6' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /EMAIL_ALLOW_ATTACHMENTS/);
  await assert.rejects(client.callTool({ name: 'send_invoice_by_email', arguments: { ...base, toEmail: 'not-an-email' } }), /Invalid parameters/);
});

test('get_invoice_pdf does not mark invoices as sent by default; amounts and ids are bounded', async t => {
  const client = await connect(t);
  const r = await client.callTool({ name: 'get_invoice_pdf', arguments: { invoiceId: 1, preventSendBy: false } });
  assert.equal(JSON.parse(r.content[0].text).query.preventSendBy, 'true');
  for (const [name, args] of [
    ['book_invoice', { invoiceId: 1, ...booking, amount: -5 }],
    ['get_contact', { contactId: -1 }],
    ['get_contact', { contactId: 1.5 }],
    ['list_contacts', { limit: 100000 }],
  ]) {
    await assert.rejects(client.callTool({ name, arguments: args }), /Invalid parameters/, name);
  }
});

test('e-mail sending fails closed without an allowlist', async t => {
  const client = await connect(t, {});
  const r = await client.callTool({ name: 'send_invoice_by_email', arguments: { invoiceId: 1, subject: 'S', text: 'T', toEmail: 'a@example.invalid' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /EMAIL_ALLOWED_RECIPIENTS/);
});

test('book_voucher derives the sign from the voucher type', async t => {
  const client = await connect(t);
  const book = async (voucherId, amount) => JSON.parse((await client.callTool({ name: 'book_voucher',
    arguments: { voucherId, amount, date: '2026-12-07', type: 'FULL_PAYMENT', checkAccountId: 1 } })).content[0].text);
  const expense = await book(1, 119);
  assert.equal(expense.path, '/Voucher/1/bookAmount');
  assert.equal(expense.body.amount, -119);
  assert.equal(expense.body.type, 'FULL_PAYMENT');
  assert.equal((await book(2, 50)).body.amount, 50);
  await assert.rejects(client.callTool({ name: 'book_voucher', arguments: { voucherId: 1, amount: -5, date: '2026-12-07', type: 'N', checkAccountId: 1 } }), /Invalid parameters/);
});

test('list_transactions filters by status client-side, since sevdesk ignores isBooked=false', async t => {
  const client = await connect(t);
  const list = async args => JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, ...args } })).content[0].text);
  const open = await list({ status: 'open' });
  assert.deepEqual(open.objects.map(x => x.id), ['1', '4', '6']);
  assert.equal(open.nextOffset, undefined);
  assert.deepEqual((await list({ isBooked: false })).objects.map(x => x.id), ['1', '4', '6']);
  assert.deepEqual((await list({ status: 'notBooked' })).objects.map(x => x.id), ['1', '2', '4', '5', '6']);
  const page = await list({ status: 'open', limit: 2 });
  assert.deepEqual(page.objects.map(x => x.id), ['1', '4']);
  assert.equal(page.nextOffset, 4);
  assert.deepEqual((await list({ status: 'open', offset: page.nextOffset })).objects.map(x => x.id), ['6']);
  const booked = await list({ status: 'booked' });
  assert.equal(booked.objects.every(x => x.status === '400'), true);
});

test('set_transaction_private only changes open <-> private', async t => {
  const client = await connect(t);
  const call = args => client.callTool({ name: 'set_transaction_private', arguments: args });
  const ok = JSON.parse((await call({ transactionId: 5 })).content[0].text);
  assert.deepEqual([ok.method, ok.body], ['PUT', { status: 300 }]);
  const undo = JSON.parse((await call({ transactionId: 6, private: false })).content[0].text);
  assert.deepEqual(undo.body, { status: 100 });
  for (const [args, re] of [[{ transactionId: 7 }, /booked/], [{ transactionId: 6 }, /private/], [{ transactionId: 5, private: false }, /open/], [{ transactionId: 8 }, /enshrined/]]) {
    const r = await call(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.content[0].text, re);
  }
});

test('transactions include the vouchers/invoices they are booked on', async t => {
  const client = await connect(t);
  const res = JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, status: 'booked' } })).content[0].text);
  const tx3 = res.objects.find(x => x.id === '3');
  assert.deepEqual(tx3.assignments.map(a => [a.type, a.id, a.amount]), [['Voucher', '9', '-11.90'], ['Invoice', '4', '50']]);
  assert.equal(tx3.assignments[0].supplierName, 'Lieferant 9');
  assert.equal(tx3.assignments[1].invoiceNumber, 'RE-4');
  assert.deepEqual(res.objects.find(x => x.id === '7').assignments,
    [{ type: 'Transfer', direction: 'to', transactionId: '5', checkAccountId: '77' }]);
  const debit = JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, onlyDebit: true, includeAssignments: false } })).content[0].text);
  assert.deepEqual(debit.objects.map(x => x.id), ['1', '3', '5', '7']);
  const credit = JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, onlyCredit: true, status: 'open', includeAssignments: false } })).content[0].text);
  assert.deepEqual(credit.objects.map(x => x.id), ['4', '6']);
  const open = JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, status: 'open' } })).content[0].text);
  assert.ok(open.objects.every(x => Array.isArray(x.assignments) && x.assignments.length === 0));
  const none = JSON.parse((await client.callTool({ name: 'list_transactions', arguments: { checkAccountId: 1, status: 'booked', includeAssignments: false } })).content[0].text);
  assert.equal(none.objects[0].assignments, undefined);
});

test('search_invoices filters by customer and article and returns line items', async t => {
  const client = await connect(t);
  const search = async args => JSON.parse((await client.callTool({ name: 'search_invoices', arguments: args })).content[0].text);
  // by customer id, newest first, with positions sorted by position number
  const byContact = await search({ contactId: 10 });
  assert.deepEqual(byContact.results.map(x => x.number), ['RE-3', 'RE-1']);
  assert.deepEqual(byContact.results[0].positions.map(p => p.name), ['Espresso', 'Wartung']);
  assert.equal(byContact.results[0].customer, 'Kunde GmbH');
  // by customer name (case-insensitive, partial)
  assert.deepEqual((await search({ customerName: 'bäckerei' })).results.map(x => x.id), ['2']);
  // by article id
  const byPart = await search({ partId: 100 });
  assert.deepEqual(byPart.results.map(x => x.id), ['3', '1']);
  assert.equal(byPart.results[1].positions.find(p => p.name === 'Kaffee Crema').matches, true);
  assert.equal(byPart.results[1].positions.find(p => p.name === 'Milch').matches, undefined);
  // by article text: matches name and position text
  const byText = await search({ articleText: 'kaffee' });
  assert.deepEqual(byText.results.map(x => x.id), ['3', '1']);
  assert.deepEqual((await search({ articleText: 'kakao', customerName: 'kunde' })).results, []);
  assert.deepEqual(byText.totals.matchingPositions, { count: 2, quantity: 4, sumNet: 20 });
  // amount, status list, number, overdue, sorting, paging
  assert.deepEqual((await search({ minAmount: 10, maxAmount: 25 })).results.map(x => x.id), ['1']);
  assert.deepEqual((await search({ status: ['200'], sortBy: 'amount', sortOrder: 'asc' })).results.map(x => x.id), ['2', '3']);
  assert.deepEqual((await search({ number: 're-2' })).results.map(x => x.id), ['2']);
  const overdue = await search({ onlyOverdue: true });
  assert.deepEqual(overdue.results.map(x => [x.id, x.overdue, x.dueDate]), [['2', true, '2026-02-14']]);
  const p1 = await search({ limit: 2, includePositions: false });
  assert.deepEqual([p1.results.map(x => x.id), p1.nextOffset, p1.totals.sumGross], [['3', '2'], 2, 55]);
  assert.deepEqual((await search({ limit: 2, offset: 2, includePositions: false })).results.map(x => x.id), ['1']);
  // without positions, with limit
  const slim = await search({ includePositions: false, limit: 1 });
  assert.deepEqual([slim.matched, slim.returned, slim.results[0].positions], [3, 1, undefined]);
  // date range accepts YYYY-MM-DD and is sent as Unix timestamps
  assert.equal((await search({ startDate: '2026-01-01', endDate: '2026-12-31' })).matched, 3);
  await assert.rejects(client.callTool({ name: 'search_invoices', arguments: { startDate: '01.01.2026' } }), /Invalid parameters/);
});

test('get_invoice_positions and get_invoice(includePositions) return the line items', async t => {
  const client = await connect(t);
  const pos = JSON.parse((await client.callTool({ name: 'get_invoice_positions', arguments: { invoiceId: 3 } })).content[0].text);
  assert.equal(pos.count, 2);
  assert.deepEqual(pos.positions.map(p => [p.positionNumber, p.name, p.partId]), [['1', 'Espresso', '100'], ['2', 'Wartung', undefined]]);
  const inv = JSON.parse((await client.callTool({ name: 'get_invoice', arguments: { invoiceId: 1, includePositions: true } })).content[0].text);
  assert.equal(inv.objects[0].invoiceNumber, 'RE-1');
  assert.deepEqual(inv.positions.map(p => p.name), ['Kaffee Crema', 'Milch']);
  const plain = JSON.parse((await client.callTool({ name: 'get_invoice', arguments: { invoiceId: 1 } })).content[0].text);
  assert.equal(plain.positions, undefined);
});

test('list_invoices passes the customer filter to sevdesk', async t => {
  const client = await connect(t);
  const r = JSON.parse((await client.callTool({ name: 'list_invoices', arguments: { contactId: 10 } })).content[0].text);
  assert.deepEqual([r.query['contact[id]'], r.query['contact[objectName]']], ['10', 'Contact']);
});

test('search_orders, search_credit_notes, search_vouchers and search_contacts', async t => {
  const client = await connect(t);
  const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  const quotes = await call('search_orders', { orderType: 'AN' });
  assert.deepEqual(quotes.results.map(x => [x.number, x.orderType, x.customer]), [['AN-1001', 'AN', 'Kunde GmbH']]);
  assert.deepEqual(quotes.results[0].positions.map(p => p.name), ['Kaffeeautomat X1']);
  assert.deepEqual((await call('search_orders', { partId: 200 })).results.map(x => x.id), ['21']);
  assert.deepEqual((await call('search_orders', { text: 'kaffeeautomat' })).results.map(x => x.id), ['21']);
  assert.deepEqual((await call('search_orders', { status: '500' })).results.map(x => x.id), ['22']);
  assert.deepEqual((await call('search_credit_notes', { articleText: 'kaffee' })).results.map(x => x.number), ['GU-1']);
  const v = await call('search_vouchers', { customerName: 'meier' });
  assert.deepEqual(v.results.map(x => [x.id, x.supplier]), [['41', 'Großhandel Meier']]);
  assert.deepEqual(v.results[0].positions.map(p => p.comment), ['Kaffeebohnen']);
  assert.deepEqual((await call('search_vouchers', { articleText: 'diesel' })).results.map(x => x.id), ['42']);
  assert.deepEqual((await call('search_vouchers', { text: '4711' })).results.map(x => x.id), ['41']);
  assert.equal((await call('search_vouchers', { minAmount: 100, amountType: 'net' })).totals.sumNet, 200);
  const schulz = await call('search_contacts', { query: 'schulz' });
  assert.deepEqual(schulz.results.map(x => x.name), ['Anna Schulz', 'Bäckerei Schulz']);
  assert.deepEqual((await call('search_contacts', { category: 'supplier' })).results.map(x => x.id), ['12']);
  assert.deepEqual((await call('search_contacts', { query: 'schulz', organisationsOnly: true })).results.map(x => x.id), ['11']);
  assert.deepEqual((await call('get_order_positions', { orderId: 22 })).positions.map(p => p.name), ['Wartungsvertrag']);
  assert.equal((await call('get_credit_note_positions', { creditNoteId: 31 })).count, 1);
});

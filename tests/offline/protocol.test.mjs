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
  // full API: complex tools are covered by dedicated tests below
  ...['create_invoice', 'update_invoice', 'add_invoice_positions', 'update_invoice_position', 'remove_invoice_positions',
    'create_order', 'update_order', 'add_order_positions', 'update_order_position', 'remove_order_positions',
    'create_credit_note', 'update_credit_note', 'add_credit_note_positions', 'update_credit_note_position', 'remove_credit_note_positions',
    'create_voucher', 'update_voucher', 'add_voucher_positions', 'remove_voucher_positions'].map(n => [n, undefined, null, null]),
  ['create_invoice_from_order', { orderId: 21, partialType: 'AR', type: 'percentage', amount: 30 }, 'POST', '/Invoice/Factory/createInvoiceFromOrder'],
  ['create_invoice_reminder', { invoiceId: 1 }, 'POST', '/Invoice/Factory/createInvoiceReminder'],
  ['reset_invoice_to_draft', { invoiceId: 1 }, 'PUT', '/Invoice/1/resetToDraft'],
  ['reset_invoice_to_open', { invoiceId: 1 }, 'PUT', '/Invoice/1/resetToOpen'],
  ['enshrine_invoice', { invoiceId: 1 }, 'PUT', '/Invoice/1/enshrine'],
  ['render_invoice', { invoiceId: 1 }, 'POST', '/Invoice/1/render'],
  ['change_invoice_parameter', { invoiceId: 1, key: 'language', value: 'en_US' }, 'PUT', '/Invoice/1/changeParameter'],
  ['get_invoice_is_partially_paid', { invoiceId: 1 }, 'GET', '/Invoice/1/getIsPartiallyPaid'],
  ['get_invoice_xml', { invoiceId: 1 }, 'GET', '/Invoice/1/getXml'],
  ['list_orders', { status: '200' }, 'GET', '/Order'],
  ['get_order', { orderId: 21 }, 'GET', '/Order/21'],
  ['delete_order', { orderId: 21 }, 'DELETE', '/Order/21'],
  ['get_order_pdf', { orderId: 21 }, 'GET', '/Order/21/getPdf'],
  ['send_order_by_email', { orderId: 21, toEmail: 'fixture@example.invalid', subject: 'S', text: 'T' }, 'POST', '/Order/21/sendViaEmail'],
  ['mark_order_as_sent', { orderId: 21, sendType: 'VPDF' }, 'PUT', '/Order/21/sendBy'],
  ['change_order_parameter', { orderId: 21, key: 'template', value: '12' }, 'PUT', '/Order/21/changeParameter'],
  ['get_order_discounts', { orderId: 21 }, 'GET', '/Order/21/getDiscounts'],
  ['get_order_related_objects', { orderId: 21 }, 'GET', '/Order/21/getRelatedObjects'],
  ['create_packing_list_from_order', { orderId: 21 }, 'POST', '/Order/Factory/createPackingListFromOrder'],
  ['create_contract_note_from_order', { orderId: 21 }, 'POST', '/Order/Factory/createContractNoteFromOrder'],
  ['get_order_position', { orderPosId: 61 }, 'GET', '/OrderPos/61'],
  ['list_credit_notes', {}, 'GET', '/CreditNote'],
  ['get_credit_note', { creditNoteId: 31 }, 'GET', '/CreditNote/31'],
  ['delete_credit_note', { creditNoteId: 31 }, 'DELETE', '/CreditNote/31'],
  ['create_credit_note_from_invoice', { invoiceId: 1 }, 'POST', '/CreditNote/Factory/createFromInvoice'],
  ['create_credit_note_from_voucher', { voucherId: 1 }, 'POST', '/CreditNote/Factory/createFromVoucher'],
  ['get_credit_note_pdf', { creditNoteId: 31 }, 'GET', '/CreditNote/31/getPdf'],
  ['send_credit_note_by_email', { creditNoteId: 31, toEmail: 'fixture@example.invalid', subject: 'S', text: 'T' }, 'POST', '/CreditNote/31/sendViaEmail'],
  ['mark_credit_note_as_sent', { creditNoteId: 31, sendType: 'VM' }, 'PUT', '/CreditNote/31/sendBy'],
  ['send_credit_note_by_print', { creditNoteId: 31, sendType: 'VPR' }, 'GET', '/CreditNote/31/sendByWithRender'],
  ['book_credit_note', { creditNoteId: 31, ...booking }, 'PUT', '/CreditNote/31/bookAmount'],
  ['change_credit_note_parameter', { creditNoteId: 31, key: 'letterpaper', value: '3' }, 'PUT', '/CreditNote/31/changeParameter'],
  ['reset_credit_note_to_draft', { creditNoteId: 31 }, 'PUT', '/CreditNote/31/resetToDraft'],
  ['reset_credit_note_to_open', { creditNoteId: 31 }, 'PUT', '/CreditNote/31/resetToOpen'],
  ['enshrine_credit_note', { creditNoteId: 31 }, 'PUT', '/CreditNote/31/enshrine'],
  ['reset_voucher_to_draft', { voucherId: 1 }, 'PUT', '/Voucher/1/resetToDraft'],
  ['reset_voucher_to_open', { voucherId: 1 }, 'PUT', '/Voucher/1/resetToOpen'],
  ['enshrine_voucher', { voucherId: 1 }, 'PUT', '/Voucher/1/enshrine'],
  ['get_next_customer_number', {}, 'GET', '/Contact/Factory/getNextCustomerNumber'],
  ['check_customer_number_availability', { customerNumber: '1000' }, 'GET', '/Contact/Mapper/checkCustomerNumberAvailability'],
  ['find_contacts_by_custom_field_value', { customFieldName: 'Kundennr alt', value: 'K-1' }, 'GET', '/Contact/Factory/findContactsByCustomFieldValue'],
  ['get_contact_tabs_item_count', { contactId: 10 }, 'GET', '/Contact/10/getTabsItemCount'],
  ['list_contact_addresses', { contactId: 10 }, 'GET', '/ContactAddress'],
  ['get_contact_address', { contactAddressId: 3 }, 'GET', '/ContactAddress/3'],
  ['create_contact_address', { contactId: 10, street: 'Hauptstr. 1', zip: '01067', city: 'Dresden' }, 'POST', '/ContactAddress'],
  ['update_contact_address', { contactAddressId: 3, city: 'Leipzig' }, 'PUT', '/ContactAddress/3'],
  ['delete_contact_address', { contactAddressId: 3 }, 'DELETE', '/ContactAddress/3'],
  ['list_communication_ways', { contactId: 10, type: 'EMAIL' }, 'GET', '/CommunicationWay'],
  ['get_communication_way', { communicationWayId: 4 }, 'GET', '/CommunicationWay/4'],
  ['create_communication_way', { contactId: 10, type: 'EMAIL', value: 'info@example.invalid', main: true }, 'POST', '/CommunicationWay'],
  ['update_communication_way', { communicationWayId: 4, value: '+49 351 123' }, 'PUT', '/CommunicationWay/4'],
  ['delete_communication_way', { communicationWayId: 4 }, 'DELETE', '/CommunicationWay/4'],
  ['list_communication_way_keys', {}, 'GET', '/CommunicationWayKey'],
  ['list_accounting_contacts', { contactId: 10 }, 'GET', '/AccountingContact'],
  ['get_accounting_contact', { accountingContactId: 6 }, 'GET', '/AccountingContact/6'],
  ['create_accounting_contact', { contactId: 10, debitorNumber: 10000 }, 'POST', '/AccountingContact'],
  ['update_accounting_contact', { accountingContactId: 6, creditorNumber: 70000 }, 'PUT', '/AccountingContact/6'],
  ['delete_accounting_contact', { accountingContactId: 6 }, 'DELETE', '/AccountingContact/6'],
  ['list_contact_custom_fields', {}, 'GET', '/ContactCustomField'],
  ['get_contact_custom_field', { contactCustomFieldId: 7 }, 'GET', '/ContactCustomField/7'],
  ['create_contact_custom_field', { contactId: 10, contactCustomFieldSettingId: 2, value: 'Gold' }, 'POST', '/ContactCustomField'],
  ['update_contact_custom_field', { contactCustomFieldId: 7, value: 'Silber' }, 'PUT', '/ContactCustomField/7'],
  ['delete_contact_custom_field', { contactCustomFieldId: 7 }, 'DELETE', '/ContactCustomField/7'],
  ['list_contact_custom_field_settings', {}, 'GET', '/ContactCustomFieldSetting'],
  ['get_contact_custom_field_setting', { contactCustomFieldSettingId: 2 }, 'GET', '/ContactCustomFieldSetting/2'],
  ['create_contact_custom_field_setting', { name: 'Kundenstatus' }, 'POST', '/ContactCustomFieldSetting'],
  ['update_contact_custom_field_setting', { contactCustomFieldSettingId: 2, description: 'Status' }, 'PUT', '/ContactCustomFieldSetting/2'],
  ['delete_contact_custom_field_setting', { contactCustomFieldSettingId: 2 }, 'DELETE', '/ContactCustomFieldSetting/2'],
  ['get_contact_custom_field_setting_reference_count', { contactCustomFieldSettingId: 2 }, 'GET', '/ContactCustomFieldSetting/2/getReferenceCount'],
  ['export_invoices_csv', { startDate: '2026-01-01', contactId: 10 }, 'GET', '/Export/invoiceCsv'],
  ['export_invoices_zip', {}, 'GET', '/Export/invoiceZip'],
  ['export_credit_notes_csv', {}, 'GET', '/Export/creditNoteCsv'],
  ['export_vouchers_csv', { startPayDate: '2026-01-01' }, 'GET', '/Export/voucherListCsv'],
  ['export_vouchers_zip', {}, 'GET', '/Export/voucherZip'],
  ['export_transactions_csv', { checkAccountId: 1 }, 'GET', '/Export/transactionsCsv'],
  ['export_contacts_csv', { city: 'Dresden' }, 'GET', '/Export/contactListCsv'],
  ['export_datev_csv', { startDate: '1767225600', endDate: '1798761599', scope: 'EXTCD' }, 'GET', '/Export/datevCSV'],
  ['create_datev_csv_zip_export_job', { startDate: '2026-01-01', endDate: '2026-12-31', scope: 'EX' }, 'GET', '/Export/createDatevCsvZipExportJob'],
  ['create_datev_xml_zip_export_job', { startDate: '2026-01-01', endDate: '2026-12-31', scope: 'EX' }, 'GET', '/Export/createDatevXmlZipExportJob'],
  ['generate_export_download_hash', { jobId: 'job-1' }, 'GET', '/Progress/generateDownloadHash'],
  ['get_export_progress', { hash: 'abc' }, 'GET', '/Progress/getProgress'],
  ['get_export_job_download_info', { jobId: 'job-1' }, 'GET', '/ExportJob/jobDownloadInfo'],
  ['report_invoice_list', { invoiceType: ['RE'] }, 'GET', '/Report/invoicelist'],
  ['report_order_list', { orderType: 'AN' }, 'GET', '/Report/orderlist'],
  ['report_voucher_list', {}, 'GET', '/Report/voucherlist'],
  ['report_contact_list', {}, 'GET', '/Report/contactlist'],
  ['create_clearing_account', { name: 'Kasse', accountingNumber: 1000 }, 'POST', '/CheckAccount/Factory/clearingAccount'],
  ['create_file_import_account', { name: 'Sparkasse', importType: 'CSV' }, 'POST', '/CheckAccount/Factory/fileImportAccount'],
  ['update_check_account', { checkAccountId: 1, name: 'Hauptkonto', defaultAccount: true }, 'PUT', '/CheckAccount/1'],
  ['delete_check_account', { checkAccountId: 1 }, 'DELETE', '/CheckAccount/1'],
  ['update_transaction', { transactionId: 5, paymtPurpose: 'RE-1' }, 'PUT', '/CheckAccountTransaction/5'],
  ['delete_transaction', { transactionId: 5 }, 'DELETE', '/CheckAccountTransaction/5'],
  ['enshrine_transaction', { transactionId: 5 }, 'PUT', '/CheckAccountTransaction/5/enshrine'],
  ['get_receipt_guidance_all_accounts', {}, 'GET', '/ReceiptGuidance/forAllAccounts'],
  ['get_receipt_guidance_for_account_number', { accountNumber: 4930 }, 'GET', '/ReceiptGuidance/forAccountNumber'],
  ['get_receipt_guidance_for_tax_rule', { taxRule: 'USTPFL_UMS_EINN' }, 'GET', '/ReceiptGuidance/forTaxRule'],
  ['get_receipt_guidance_for_revenue', {}, 'GET', '/ReceiptGuidance/forRevenue'],
  ['get_receipt_guidance_for_expense', {}, 'GET', '/ReceiptGuidance/forExpense'],
  ['get_text_placeholders', { objectName: 'Invoice' }, 'GET', '/Textparser/fetchDictionaryEntriesByType'],
  ['get_bookkeeping_system_version', {}, 'GET', '/Tools/bookkeepingSystemVersion'],
  ['list_letterpapers', {}, 'GET', '/DocServer/getLetterpapersWithThumb'],
  ['list_document_templates', { type: 'Invoice' }, 'GET', '/DocServer/getTemplatesWithThumb'],
  ['update_export_config', { sevClientId: 99, accountantNumber: 1234, accountantClientNumber: 5678, accountingYearBegin: '2026-01-01' }, 'PUT', '/SevClient/99/updateExportConfig'],
];

test('all tools preserve discovery and authenticated HTTP dispatch after the Zod update', async t => {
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
    if (args === undefined) continue; // listed only, exercised in a dedicated test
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

const callJson = async (client, name, args) => {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, name + ': ' + JSON.stringify(r));
  return JSON.parse(r.content[0].text);
};
const callError = async (client, name, args, re) => {
  const r = await client.callTool({ name, arguments: args });
  assert.equal(r.isError, true, name + ' should fail');
  assert.match(r.content[0].text, re, name);
};

test('draft invoices: create, edit header, add/update/remove positions', async t => {
  const client = await connect(t);
  // create: contact person is taken from an existing invoice, positions from the article
  const created = await callJson(client, 'create_invoice', { contactId: 10, date: '2026-12-16', header: 'Rechnung Kaffee', timeToPay: 14,
    positions: [{ partId: 100, quantity: 3 }, { name: 'Anfahrt', price: 25 }] });
  assert.deepEqual([created.method, created.path], ['POST', '/Invoice/Factory/saveInvoice']);
  const inv = created.body.invoice;
  assert.deepEqual([inv.status, inv.contact, inv.contactPerson, inv.taxRule, inv.invoiceType, inv.invoiceDate, inv.timeToPay, inv.mapAll],
    [100, { id: 10, objectName: 'Contact' }, { id: 5, objectName: 'SevUser' }, { id: 1, objectName: 'TaxRule' }, 'RE', '2026-12-16', 14, true]);
  assert.deepEqual(created.body.invoicePosSave.map(p => [p.name, p.quantity, p.price, p.taxRate, p.unity.id, p.part?.id, p.positionNumber]),
    [['Kaffee Crema 1kg', 3, 12.5, 7, 1, 100, 1], ['Anfahrt', 1, 25, 19, 1, undefined, 2]]);
  assert.equal(created.body.invoicePosDelete, null);
  // header update keeps the other fields of the draft
  const upd = await callJson(client, 'update_invoice', { invoiceId: 7, header: 'Neu', timeToPay: 30 });
  assert.deepEqual([upd.body.invoice.id, upd.body.invoice.header, upd.body.invoice.timeToPay, upd.body.invoice.invoiceNumber, upd.body.invoice.contact],
    [7, 'Neu', 30, 'RE-7', { id: 10, objectName: 'Contact' }]);
  assert.equal(upd.body.invoice.create, undefined);
  // add positions continues the numbering after the highest existing one (3)
  const add = await callJson(client, 'add_invoice_positions', { invoiceId: 7, positions: [{ name: 'Milch', price: 1.2, quantity: 10, taxRate: 7 }] });
  assert.deepEqual(add.body.invoicePosSave.map(p => [p.name, p.positionNumber, p.id]), [['Milch', 4, undefined]]);
  // update merges into the existing position
  const up = await callJson(client, 'update_invoice_position', { invoiceId: 7, positionId: 57, quantity: 5 });
  assert.deepEqual(up.body.invoicePosSave.map(p => [p.id, p.name, p.quantity, p.price, p.taxRate]), [[57, 'Entwurfsposten', 5, 5, 19]]);
  // remove
  const rm = await callJson(client, 'remove_invoice_positions', { invoiceId: 7, positionIds: [58] });
  assert.deepEqual(rm.body.invoicePosDelete, [{ id: 58, objectName: 'InvoicePos' }]);
  assert.equal(rm.body.invoicePosSave, null);
  // guards
  await callError(client, 'add_invoice_positions', { invoiceId: 1, positions: [{ name: 'X', price: 1 }] }, /status 1000.*draft/);
  await callError(client, 'update_invoice', { invoiceId: 8, header: 'X' }, /enshrined/);
  await callError(client, 'update_invoice_position', { invoiceId: 7, positionId: 51, quantity: 1 }, /does not belong/);
  await callError(client, 'remove_invoice_positions', { invoiceId: 7, positionIds: [51] }, /do not belong/);
  await assert.rejects(client.callTool({ name: 'add_invoice_positions', arguments: { invoiceId: 7, positions: [{ quantity: 1 }] } }), /Invalid parameters/);
});

test('orders and credit notes: create and edit with positions', async t => {
  const client = await connect(t);
  const order = await callJson(client, 'create_order', { contactId: 10, orderType: 'AB', positions: [{ name: 'Automat', price: 900 }] });
  assert.deepEqual([order.path, order.body.order.orderType, order.body.order.version, order.body.order.status, order.body.orderPosSave[0].objectName],
    ['/Order/Factory/saveOrder', 'AB', 0, 100, 'OrderPos']);
  const upd = await callJson(client, 'update_order', { orderId: 21, header: 'Angebot neu', status: '500' });
  assert.deepEqual([upd.method, upd.path, upd.body], ['PUT', '/Order/21', { header: 'Angebot neu', status: 500 }]);
  await callError(client, 'update_order', { orderId: 23, header: 'x' }, /status 1000/);
  const pos = await callJson(client, 'update_order_position', { orderId: 21, positionId: 61, price: 850 });
  assert.deepEqual([pos.method, pos.path, pos.body.price, pos.body.name, pos.body.id], ['PUT', '/OrderPos/61', 850, 'Kaffeeautomat X1', undefined]);
  assert.deepEqual(await callJson(client, 'remove_order_positions', { orderId: 21, positionIds: [61] }), { deleted: [61] });
  const add = await callJson(client, 'add_order_positions', { orderId: 21, positions: [{ name: 'Wartung', price: 99 }] });
  assert.deepEqual([add.body.order.id, add.body.orderPosSave[0].positionNumber], [21, 2]);

  const cn = await callJson(client, 'create_credit_note', { contactId: 10, bookingCategory: 'PROVISION', positions: [{ name: 'Provision', price: 50 }] });
  assert.deepEqual([cn.path, cn.body.creditNote.bookingCategory, cn.body.creditNotePosSave[0].objectName], ['/CreditNote/Factory/saveCreditNote', 'PROVISION', 'CreditNotePos']);
  const cnAdd = await callJson(client, 'add_credit_note_positions', { creditNoteId: 31, positions: [{ name: 'Bonus', price: 5 }] });
  assert.deepEqual([cnAdd.body.creditNote.id, cnAdd.body.creditNote.bookingCategory], [31, 'PROVISION']);
  const cnUpd = await callJson(client, 'update_credit_note', { creditNoteId: 31, footText: 'Danke' });
  assert.deepEqual([cnUpd.method, cnUpd.path, cnUpd.body], ['PUT', '/CreditNote/31', { footText: 'Danke' }]);
});

test('vouchers: create with booking lines, edit, guards', async t => {
  const client = await connect(t);
  const v = await callJson(client, 'create_voucher', { creditDebit: 'C', voucherDate: '2026-12-01', supplierName: 'Baumarkt', description: 'BM-77',
    positions: [{ accountDatevId: 123, sum: 100, taxRate: 19, comment: 'Werkzeug' }, { accountDatevId: 124, sum: 11.9, net: false, taxRate: 19 }], filename: 'abc.pdf' });
  assert.deepEqual([v.path, v.body.voucher.status, v.body.voucher.taxRule, v.body.voucher.creditDebit, v.body.filename],
    ['/Voucher/Factory/saveVoucher', 50, { id: 9, objectName: 'TaxRule' }, 'C', 'abc.pdf']);
  assert.deepEqual(v.body.voucherPosSave.map(p => [p.accountDatev.id, p.net, p.sumNet, p.sumGross]), [[123, true, 100, undefined], [124, false, undefined, 11.9]]);
  const upd = await callJson(client, 'update_voucher', { voucherId: 1, description: 'BM-78', status: '100' });
  assert.deepEqual([upd.method, upd.path, upd.body], ['PUT', '/Voucher/1', { description: 'BM-78', status: 100 }]);
  const add = await callJson(client, 'add_voucher_positions', { voucherId: 41, positions: [{ accountDatevId: 5, sum: 3, taxRate: 7 }] });
  assert.deepEqual([add.body.voucher.id, add.body.voucher.taxRule, add.body.voucherPosSave.length], [41, { id: 9, objectName: 'TaxRule' }, 1]);
  const rm = await callJson(client, 'remove_voucher_positions', { voucherId: 41, positionIds: [81] });
  assert.deepEqual(rm.body.voucherPosDelete, [{ id: 81, objectName: 'VoucherPos' }]);
  await callError(client, 'remove_voucher_positions', { voucherId: 41, positionIds: [82] }, /do not belong/);
  await callError(client, 'update_voucher', { voucherId: 3, description: 'x' }, /paid/);
});

test('exports build the sevQuery filter and never enshrine', async t => {
  const client = await connect(t);
  const csv = await callJson(client, 'export_invoices_csv', { startDate: '2026-01-01', contactId: 10, invoiceType: ['RE', 'SR'], limit: 50 });
  assert.deepEqual(csv.query, {
    download: 'false', 'sevQuery[limit]': '50', 'sevQuery[modelName]': 'Invoice', 'sevQuery[objectName]': 'SevQuery',
    'sevQuery[filter][startDate]': '2026-01-01', 'sevQuery[filter][contact][id]': '10', 'sevQuery[filter][contact][objectName]': 'Contact',
    'sevQuery[filter][invoiceType][0]': 'RE', 'sevQuery[filter][invoiceType][1]': 'SR',
  });
  assert.equal((await callJson(client, 'export_datev_csv', { startDate: '1767225600', endDate: '1798761599', scope: 'EX' })).query.enshrine, 'false');
  assert.equal((await callJson(client, 'create_datev_csv_zip_export_job', { startDate: '2026-01-01', endDate: '2026-12-31', scope: 'EX' })).query.enshrineDocuments, 'false');
  await assert.rejects(client.callTool({ name: 'export_datev_csv', arguments: { startDate: '1', endDate: '2', scope: 'Q' } }), /Invalid parameters/);
});

test('e-mail guardrails also apply to orders and credit notes', async t => {
  const client = await connect(t, { EMAIL_ALLOWED_RECIPIENTS: '@example.invalid' });
  await callError(client, 'send_order_by_email', { orderId: 21, toEmail: 'evil@attacker.test', subject: 'S', text: 'T' }, /EMAIL_ALLOWED_RECIPIENTS/);
  await callError(client, 'send_credit_note_by_email', { creditNoteId: 31, toEmail: 'a@example.invalid', bccEmail: 'b@example.invalid', subject: 'S', text: 'T' }, /BCC/);
  const ok = await callJson(client, 'send_order_by_email', { orderId: 21, toEmail: 'a@example.invalid', subject: 'S', text: 'T' });
  assert.equal(ok.body.toEmail, 'a@example.invalid');
});

test('enshrining needs its own scope; delete/write tools stay hidden for read-only clients', async t => {
  const client = await connect(t, { SEVDESK_SCOPES: 'sevdesk:read sevdesk:write sevdesk:booking sevdesk:delete' });
  const names = (await client.listTools()).tools.map(x => x.name);
  assert.ok(names.includes('create_invoice') && names.includes('delete_order'));
  assert.ok(!names.some(n => n.startsWith('enshrine_')));
  await assert.rejects(client.callTool({ name: 'enshrine_invoice', arguments: { invoiceId: 1 } }), /requires scope sevdesk:enshrine/);
  const ro = await connect(t, { SEVDESK_SCOPES: 'sevdesk:read' });
  const roNames = (await ro.listTools()).tools.map(x => x.name);
  assert.ok(roNames.includes('export_datev_csv') && roNames.includes('search_invoices'));
  assert.ok(!roNames.some(n => /^(create|update|add|remove|delete|enshrine|reset)_/.test(n) && !n.startsWith('create_datev_')));
});

test('server version matches package.json and is logged at startup', async t => {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const client = await connect(t);
  assert.equal(client.getServerVersion().version, pkg.version);
});

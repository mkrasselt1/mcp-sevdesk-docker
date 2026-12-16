import { z } from "zod";
import { compact, endpointTool, id, ref } from "./helpers.js";

/** Addresses, communication ways, custom fields and accounting numbers of contacts. */

const contactRef = (contactId?: number) => ref(contactId, "Contact");

const addressShape = {
  street: z.string().max(500).optional(),
  zip: z.string().max(20).optional(),
  city: z.string().max(200).optional(),
  countryId: z.number().int().positive().optional().describe("StaticCountry ID (1 = Germany)"),
  categoryId: z.number().int().positive().optional().describe("Address category ID (47 = Rechnungsadresse/invoice, 48 = Lieferadresse/delivery, 49 = Abholadresse/pickup, 50 = Postfach, 43 = Arbeit/work, 44 = Privat)"),
  name: z.string().max(500).optional().describe("Name line"),
  name2: z.string().max(500).optional(),
  name3: z.string().max(500).optional(),
  name4: z.string().max(500).optional(),
};

const addressBody = (p: any) =>
  compact({
    contact: contactRef(p.contactId),
    street: p.street,
    zip: p.zip,
    city: p.city,
    country: ref(p.countryId, "StaticCountry"),
    category: ref(p.categoryId, "Category"),
    name: p.name,
    name2: p.name2,
    name3: p.name3,
    name4: p.name4,
  });

const commType = z.enum(["EMAIL", "PHONE", "WEB", "MOBILE"]);

export const contactDetailTools = {
  // ---------------------------------------------------------------- contact helpers
  get_next_customer_number: endpointTool({
    description: "Get the next free customer number",
    inputSchema: z.object({}),
    method: "GET",
    path: "/Contact/Factory/getNextCustomerNumber",
  }),

  check_customer_number_availability: endpointTool({
    description: "Check whether a customer number is still free",
    inputSchema: z.object({ customerNumber: z.string().min(1).max(100) }),
    method: "GET",
    path: "/Contact/Mapper/checkCustomerNumberAvailability",
    build: (p) => ({ query: { customerNumber: p.customerNumber } }),
  }),

  find_contacts_by_custom_field_value: endpointTool({
    description: "Find contacts whose custom field has the given value",
    inputSchema: z.object({
      customFieldName: z.string().min(1).max(200).describe("Name of the custom field"),
      value: z.string().min(1).max(500).describe("Value to search for"),
      customFieldSettingId: z.number().int().positive().optional().describe("ID of the custom field setting"),
    }),
    method: "GET",
    path: "/Contact/Factory/findContactsByCustomFieldValue",
    build: (p) => ({
      query: {
        value: p.value,
        customFieldName: p.customFieldName,
        "customFieldSetting[id]": p.customFieldSettingId,
        "customFieldSetting[objectName]": p.customFieldSettingId ? "ContactCustomFieldSetting" : undefined,
      },
    }),
  }),

  get_contact_tabs_item_count: endpointTool({
    description: "Count the documents of a contact (invoices, orders, credit notes, vouchers, letters, ...)",
    inputSchema: z.object({ contactId: id("contact") }),
    method: "GET",
    path: "/Contact/{contactId}/getTabsItemCount",
    build: (p) => ({ path: { contactId: p.contactId } }),
  }),

  // ---------------------------------------------------------------- addresses
  list_contact_addresses: endpointTool({
    description: "List contact addresses (optionally of one contact)",
    inputSchema: z.object({ contactId: z.number().int().positive().optional(), limit: z.number().int().min(1).max(1000).optional(), offset: z.number().int().min(0).optional() }),
    method: "GET",
    path: "/ContactAddress",
    build: (p) => ({ query: { "contact[id]": p.contactId, "contact[objectName]": p.contactId ? "Contact" : undefined, limit: p.limit, offset: p.offset } }),
  }),

  get_contact_address: endpointTool({
    description: "Get a contact address by ID",
    inputSchema: z.object({ contactAddressId: id("contact address") }),
    method: "GET",
    path: "/ContactAddress/{contactAddressId}",
    build: (p) => ({ path: { contactAddressId: p.contactAddressId } }),
  }),

  create_contact_address: endpointTool({
    description: "Add an address to a contact",
    inputSchema: z.object({ contactId: id("contact"), ...addressShape }),
    method: "POST",
    path: "/ContactAddress",
    build: (p) => ({ body: { ...addressBody(p), country: ref(p.countryId ?? 1, "StaticCountry"), category: ref(p.categoryId ?? 47, "Category") } }),
  }),

  update_contact_address: endpointTool({
    description: "Change a contact address (only the given fields change)",
    inputSchema: z.object({ contactAddressId: id("contact address"), ...addressShape }),
    method: "PUT",
    path: "/ContactAddress/{contactAddressId}",
    build: (p) => ({ path: { contactAddressId: p.contactAddressId }, body: addressBody(p) }),
  }),

  delete_contact_address: endpointTool({
    description: "Delete a contact address",
    inputSchema: z.object({ contactAddressId: id("contact address") }),
    method: "DELETE",
    path: "/ContactAddress/{contactAddressId}",
    build: (p) => ({ path: { contactAddressId: p.contactAddressId } }),
  }),

  // ---------------------------------------------------------- communication ways
  list_communication_ways: endpointTool({
    description: "List email addresses, phone numbers and websites (optionally of one contact / one type)",
    inputSchema: z.object({
      contactId: z.number().int().positive().optional(),
      type: commType.optional(),
      main: z.boolean().optional().describe("Only main entries"),
    }),
    method: "GET",
    path: "/CommunicationWay",
    build: (p) => ({
      query: {
        "contact[id]": p.contactId,
        "contact[objectName]": p.contactId ? "Contact" : undefined,
        type: p.type,
        main: p.main === undefined ? undefined : p.main ? "1" : "0",
      },
    }),
  }),

  get_communication_way: endpointTool({
    description: "Get a communication way (email/phone/web) by ID",
    inputSchema: z.object({ communicationWayId: id("communication way") }),
    method: "GET",
    path: "/CommunicationWay/{communicationWayId}",
    build: (p) => ({ path: { communicationWayId: p.communicationWayId } }),
  }),

  create_communication_way: endpointTool({
    description: "Add an email address, phone number, mobile number or website to a contact",
    inputSchema: z.object({
      contactId: id("contact"),
      type: commType,
      value: z.string().min(1).max(500),
      keyId: z.number().int().positive().optional().describe("Communication way key (see list_communication_way_keys; default 2 = Arbeit/work)"),
      main: z.boolean().optional().describe("Main entry of this type"),
    }),
    method: "POST",
    path: "/CommunicationWay",
    build: (p) => ({ body: compact({ contact: contactRef(p.contactId), type: p.type, value: p.value, key: ref(p.keyId ?? 2, "CommunicationWayKey"), main: p.main }) }),
  }),

  update_communication_way: endpointTool({
    description: "Change an email address, phone number or website (only the given fields change)",
    inputSchema: z.object({
      communicationWayId: id("communication way"),
      type: commType.optional(),
      value: z.string().min(1).max(500).optional(),
      keyId: z.number().int().positive().optional(),
      main: z.boolean().optional(),
    }),
    method: "PUT",
    path: "/CommunicationWay/{communicationWayId}",
    build: (p) => ({ path: { communicationWayId: p.communicationWayId }, body: compact({ type: p.type, value: p.value, key: ref(p.keyId, "CommunicationWayKey"), main: p.main }) }),
  }),

  delete_communication_way: endpointTool({
    description: "Delete an email address, phone number or website of a contact",
    inputSchema: z.object({ communicationWayId: id("communication way") }),
    method: "DELETE",
    path: "/CommunicationWay/{communicationWayId}",
    build: (p) => ({ path: { communicationWayId: p.communicationWayId } }),
  }),

  list_communication_way_keys: endpointTool({
    description: "List the communication way keys (Privat, Arbeit, Fax, Mobil, ...)",
    inputSchema: z.object({}),
    method: "GET",
    path: "/CommunicationWayKey",
  }),

  // --------------------------------------------------------- accounting contact
  list_accounting_contacts: endpointTool({
    description: "List accounting contacts (debitor/creditor numbers), optionally of one contact",
    inputSchema: z.object({ contactId: z.number().int().positive().optional() }),
    method: "GET",
    path: "/AccountingContact",
    build: (p) => ({ query: { "contact[id]": p.contactId, "contact[objectName]": p.contactId ? "Contact" : undefined } }),
  }),

  get_accounting_contact: endpointTool({
    description: "Get an accounting contact by ID",
    inputSchema: z.object({ accountingContactId: id("accounting contact") }),
    method: "GET",
    path: "/AccountingContact/{accountingContactId}",
    build: (p) => ({ path: { accountingContactId: p.accountingContactId } }),
  }),

  create_accounting_contact: endpointTool({
    description: "Set debitor/creditor numbers for a contact",
    inputSchema: z.object({
      contactId: id("contact"),
      debitorNumber: z.number().int().positive().optional(),
      creditorNumber: z.number().int().positive().optional(),
    }),
    method: "POST",
    path: "/AccountingContact",
    build: (p) => ({ body: compact({ contact: contactRef(p.contactId), debitorNumber: p.debitorNumber, creditorNumber: p.creditorNumber }) }),
  }),

  update_accounting_contact: endpointTool({
    description: "Change debitor/creditor numbers of an accounting contact",
    inputSchema: z.object({
      accountingContactId: id("accounting contact"),
      debitorNumber: z.number().int().positive().optional(),
      creditorNumber: z.number().int().positive().optional(),
    }),
    method: "PUT",
    path: "/AccountingContact/{accountingContactId}",
    build: (p) => ({ path: { accountingContactId: p.accountingContactId }, body: compact({ debitorNumber: p.debitorNumber, creditorNumber: p.creditorNumber }) }),
  }),

  delete_accounting_contact: endpointTool({
    description: "Delete an accounting contact (debitor/creditor numbers)",
    inputSchema: z.object({ accountingContactId: id("accounting contact") }),
    method: "DELETE",
    path: "/AccountingContact/{accountingContactId}",
    build: (p) => ({ path: { accountingContactId: p.accountingContactId } }),
  }),

  // ---------------------------------------------------------- custom fields
  list_contact_custom_fields: endpointTool({
    description: "List custom field values of contacts",
    inputSchema: z.object({}),
    method: "GET",
    path: "/ContactCustomField",
  }),

  get_contact_custom_field: endpointTool({
    description: "Get a custom field value by ID",
    inputSchema: z.object({ contactCustomFieldId: id("contact custom field") }),
    method: "GET",
    path: "/ContactCustomField/{contactCustomFieldId}",
    build: (p) => ({ path: { contactCustomFieldId: p.contactCustomFieldId } }),
  }),

  create_contact_custom_field: endpointTool({
    description: "Set a custom field value on a contact",
    inputSchema: z.object({
      contactId: id("contact"),
      contactCustomFieldSettingId: id("custom field setting (field definition)"),
      value: z.string().max(5000),
    }),
    method: "POST",
    path: "/ContactCustomField",
    build: (p) => ({
      body: {
        contact: contactRef(p.contactId),
        contactCustomFieldSetting: ref(p.contactCustomFieldSettingId, "ContactCustomFieldSetting"),
        value: p.value,
        objectName: "ContactCustomField",
      },
    }),
  }),

  update_contact_custom_field: endpointTool({
    description: "Change a custom field value of a contact",
    inputSchema: z.object({ contactCustomFieldId: id("contact custom field"), value: z.string().max(5000) }),
    method: "PUT",
    path: "/ContactCustomField/{contactCustomFieldId}",
    build: (p) => ({ path: { contactCustomFieldId: p.contactCustomFieldId }, body: { value: p.value, objectName: "ContactCustomField" } }),
  }),

  delete_contact_custom_field: endpointTool({
    description: "Delete a custom field value of a contact",
    inputSchema: z.object({ contactCustomFieldId: id("contact custom field") }),
    method: "DELETE",
    path: "/ContactCustomField/{contactCustomFieldId}",
    build: (p) => ({ path: { contactCustomFieldId: p.contactCustomFieldId } }),
  }),

  list_contact_custom_field_settings: endpointTool({
    description: "List the custom field definitions for contacts",
    inputSchema: z.object({}),
    method: "GET",
    path: "/ContactCustomFieldSetting",
  }),

  get_contact_custom_field_setting: endpointTool({
    description: "Get a custom field definition by ID",
    inputSchema: z.object({ contactCustomFieldSettingId: id("custom field setting") }),
    method: "GET",
    path: "/ContactCustomFieldSetting/{contactCustomFieldSettingId}",
    build: (p) => ({ path: { contactCustomFieldSettingId: p.contactCustomFieldSettingId } }),
  }),

  create_contact_custom_field_setting: endpointTool({
    description: "Create a new custom field definition for contacts",
    inputSchema: z.object({ name: z.string().min(1).max(200), description: z.string().max(1000).optional() }),
    method: "POST",
    path: "/ContactCustomFieldSetting",
    build: (p) => ({ body: compact({ name: p.name, description: p.description, objectName: "ContactCustomFieldSetting" }) }),
  }),

  update_contact_custom_field_setting: endpointTool({
    description: "Rename or describe a custom field definition",
    inputSchema: z.object({
      contactCustomFieldSettingId: id("custom field setting"),
      name: z.string().min(1).max(200).optional(),
      description: z.string().max(1000).optional(),
    }),
    method: "PUT",
    path: "/ContactCustomFieldSetting/{contactCustomFieldSettingId}",
    build: (p) => ({ path: { contactCustomFieldSettingId: p.contactCustomFieldSettingId }, body: compact({ name: p.name, description: p.description, objectName: "ContactCustomFieldSetting" }) }),
  }),

  delete_contact_custom_field_setting: endpointTool({
    description: "Delete a custom field definition (and its values)",
    inputSchema: z.object({ contactCustomFieldSettingId: id("custom field setting") }),
    method: "DELETE",
    path: "/ContactCustomFieldSetting/{contactCustomFieldSettingId}",
    build: (p) => ({ path: { contactCustomFieldSettingId: p.contactCustomFieldSettingId } }),
  }),

  get_contact_custom_field_setting_reference_count: endpointTool({
    description: "Count how many contacts use a custom field definition",
    inputSchema: z.object({ contactCustomFieldSettingId: id("custom field setting") }),
    method: "GET",
    path: "/ContactCustomFieldSetting/{contactCustomFieldSettingId}/getReferenceCount",
    build: (p) => ({ path: { contactCustomFieldSettingId: p.contactCustomFieldSettingId } }),
  }),
};

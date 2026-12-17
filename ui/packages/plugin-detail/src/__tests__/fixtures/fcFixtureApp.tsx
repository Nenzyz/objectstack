/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * ADR-0168 acceptance fixture: a generic deal-shaped app (customer, person,
 * deal, stage, touch, stage log) and two readers, shared by every slice's tests.
 * Nothing here names a vendor or a product.
 *
 *  - `alice` edits and reads everything.
 *  - `bob` reads deals and customers but has NO read on `fc_fixture_person`
 *    and `fc_fixture_touch`.
 */
import * as React from 'react';
import { PermissionProvider } from '@object-ui/permissions';

export const FC_DEAL = 'fc_fixture_deal';

export const fcCustomerSchema = {
  name: 'fc_fixture_customer',
  label: 'Customer',
  nameField: 'name',
  imageField: 'logo',
  fields: {
    name: { type: 'text', label: 'Name' },
    web: { type: 'url', label: 'Web site' },
    industry: {
      type: 'select',
      label: 'Industry',
      options: [{ value: 'saas', label: 'Software' }, { value: 'retail', label: 'Retail' }],
    },
    employees: { type: 'number', label: 'Employees' },
    logo: { type: 'image', label: 'Logo' },
  },
};

export const fcPersonSchema = {
  name: 'fc_fixture_person',
  label: 'Person',
  nameField: 'name',
  imageField: 'photo',
  fields: {
    name: { type: 'text', label: 'Name' },
    job_title: { type: 'text', label: 'Job title' },
    phone: { type: 'phone', label: 'Phone' },
    photo: { type: 'avatar', label: 'Photo' },
    customer: { type: 'lookup', label: 'Customer', reference: 'fc_fixture_customer' },
  },
};

export const fcDealSchema = {
  name: FC_DEAL,
  label: 'Deal',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    customer: { type: 'lookup', label: 'Customer', reference: 'fc_fixture_customer' },
    // ADR-0168 D8 (AC-C6): the contact is offered only from the deal's customer,
    // and picking one fills the customer back.
    contact: {
      type: 'lookup',
      label: 'Contact',
      reference: 'fc_fixture_person',
      lookupFilters: [{ field: 'customer', operator: 'eq', value: { $record: 'customer' } }],
      lookupAutofill: [{ target: 'customer', source: 'customer' }],
    },
    stage: { type: 'lookup', label: 'Stage', reference: 'fc_fixture_stage' },
    status: {
      type: 'select',
      label: 'Status',
      options: [{ value: 'open', label: 'Open' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }],
    },
    // ADR-0168 D8 (AC-C3, AC-C5): the object's own rules, which a page `requiredWhen`
    // must agree with, and which inline edit honours.
    lost_reason: { type: 'text', label: 'Lost reason', requiredWhen: "record.status == 'lost'" },
    amount: { type: 'currency', label: 'Amount', currency: 'USD', readonlyWhen: "record.status == 'won'" },
    created_at: { type: 'datetime', label: 'Created' },
    notes: { type: 'textarea', label: 'Notes' },
  },
};

export const fcDealRecord = {
  id: 'D1',
  name: 'Big deal',
  amount: 1200,
  status: 'open',
  customer: { id: 'C1', name: 'Acme', web: 'https://acme.test', industry: 'saas', employees: 40 },
  contact: { id: 'P1', name: 'Pat Doe', job_title: 'Buyer', phone: '+15550100' },
  stage: { id: 'S1', name: 'Negotiation', code: 'negotiation' },
  lost_reason: null,
  notes: null,
};

/** Reader `alice`: no permission provider at all (everything allowed). */
export const asAlice = (node: React.ReactElement): React.ReactElement => node;

/** Reader `bob`: reads deals and customers; no read on person or touch. */
export const asBob = (node: React.ReactElement): React.ReactElement => (
  <PermissionProvider
    roles={[]}
    userRoles={['viewer']}
    permissions={[
      { object: FC_DEAL, roles: { viewer: { actions: ['read'] } } },
      { object: 'fc_fixture_customer', roles: { viewer: { actions: ['read'] } } },
      { object: 'fc_fixture_person', roles: { viewer: { actions: ['create'] } } },
      { object: 'fc_fixture_touch', roles: { viewer: { actions: ['create'] } } },
    ] as never}
  >
    {node}
  </PermissionProvider>
);

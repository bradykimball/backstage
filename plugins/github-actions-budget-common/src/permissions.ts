/*
 * Copyright 2026 The Backstage Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createPermission } from '@backstage/plugin-permission-common';
import { RESOURCE_TYPE_CATALOG_ENTITY } from '@backstage/plugin-catalog-common/alpha';

/**
 * Permission to set, change or remove the GitHub Actions budget of a catalog
 * entity (a team Group, or a single Component).
 *
 * This is a resource permission on the catalog entity, so a permission policy
 * can return a conditional decision such as
 * `catalogConditions.isEntityOwner(...)`.
 *
 * @public
 */
export const actionsBudgetUpdatePermission = createPermission({
  name: 'github-actions-budget.budget.update',
  attributes: { action: 'update' },
  resourceType: RESOURCE_TYPE_CATALOG_ENTITY,
});

/**
 * Permission to read the organization-wide chargeback report, which lists the
 * spend of every budgeted entity.
 *
 * @public
 */
export const actionsBudgetChargebackReadPermission = createPermission({
  name: 'github-actions-budget.chargeback.read',
  attributes: { action: 'read' },
});

/**
 * All permissions defined by the GitHub Actions budget plugin.
 *
 * @public
 */
export const actionsBudgetPermissions = [
  actionsBudgetUpdatePermission,
  actionsBudgetChargebackReadPermission,
];

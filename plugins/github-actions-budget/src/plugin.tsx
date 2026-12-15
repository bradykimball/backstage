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

import { Entity } from '@backstage/catalog-model';
import {
  ApiBlueprint,
  createFrontendPlugin,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';
import { EntityContentBlueprint } from '@backstage/plugin-catalog-react/alpha';
import { RiMoneyDollarCircleLine } from '@remixicon/react';
import {
  ActionsBudgetClient,
  actionsBudgetApiRef,
} from './api/ActionsBudgetApi';
import { chargebackRouteRef } from './routes';

/** The annotation that links a catalog entity to its GitHub repository. */
const PROJECT_SLUG_ANNOTATION = 'github.com/project-slug';

/**
 * Whether an entity can have an Actions budget: a Group, whose budget covers
 * everything it owns, or anything linked to a GitHub repository.
 *
 * @public
 */
export function isActionsBudgetAvailable(entity: Entity): boolean {
  return (
    entity.kind.toLocaleLowerCase('en-US') === 'group' ||
    Boolean(entity.metadata.annotations?.[PROJECT_SLUG_ANNOTATION])
  );
}

const actionsBudgetApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: actionsBudgetApiRef,
      deps: { discoveryApi: discoveryApiRef, fetchApi: fetchApiRef },
      factory: ({ discoveryApi, fetchApi }) =>
        new ActionsBudgetClient({ discoveryApi, fetchApi }),
    }),
});

const actionsBudgetEntityContent = EntityContentBlueprint.make({
  params: {
    path: '/actions-budget',
    title: 'Actions budget',
    group: 'operation',
    filter: isActionsBudgetAvailable,
    loader: () =>
      import('./components/EntityActionsBudgetContent').then(m => (
        <m.EntityActionsBudgetContent />
      )),
  },
});

const chargebackPage = PageBlueprint.make({
  params: {
    path: '/github-actions-budget',
    routeRef: chargebackRouteRef,
    title: 'Actions chargeback',
    icon: <RiMoneyDollarCircleLine />,
    loader: () =>
      import('./components/ChargebackPage').then(m => <m.ChargebackPage />),
  },
});

/**
 * Lets teams set a monthly GitHub Actions budget on their Group or
 * Component, see their usage against it and its history, and gives finance a
 * monthly chargeback report by project code.
 *
 * @public
 */
export default createFrontendPlugin({
  pluginId: 'github-actions-budget',
  title: 'GitHub Actions budget',
  icon: <RiMoneyDollarCircleLine />,
  info: { packageJson: () => import('../package.json') },
  routes: { chargeback: chargebackRouteRef },
  extensions: [actionsBudgetApi, actionsBudgetEntityContent, chargebackPage],
});

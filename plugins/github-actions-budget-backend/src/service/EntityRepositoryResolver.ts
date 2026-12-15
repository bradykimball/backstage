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

import { AuthService } from '@backstage/backend-plugin-api';
import { CATALOG_FILTER_EXISTS } from '@backstage/catalog-client';
import {
  Entity,
  RELATION_OWNED_BY,
  stringifyEntityRef,
} from '@backstage/catalog-model';
import { CatalogService } from '@backstage/plugin-catalog-node';

/** The annotation that links a catalog entity to its GitHub repository. */
export const PROJECT_SLUG_ANNOTATION = 'github.com/project-slug';

/** Budgets are keyed by lower-cased entity ref, as the catalog compares them. */
export function toBudgetKey(entityRef: string): string {
  return entityRef.toLocaleLowerCase('en-US');
}

function repositoryOf(entity: Entity): string | undefined {
  const slug = entity.metadata.annotations?.[PROJECT_SLUG_ANNOTATION]?.trim();
  return slug ? slug.toLowerCase() : undefined;
}

/**
 * Whether an entity can carry a budget: a Group (whose budget covers the
 * repositories of everything it owns), or any entity linked to a repository.
 */
export function isBudgetableEntity(entity: Entity): boolean {
  return entity.kind.toLowerCase() === 'group' || !!repositoryOf(entity);
}

/**
 * The entity refs whose members own an entity's budget: the Group itself, or
 * the owners of anything else.
 */
export function getBudgetOwnerRefs(entity: Entity): string[] {
  if (entity.kind.toLowerCase() === 'group') {
    return [stringifyEntityRef(entity)];
  }
  return (entity.relations ?? [])
    .filter(r => r.type === RELATION_OWNED_BY)
    .map(r => r.targetRef);
}

/**
 * Works out which repositories' usage counts toward an entity.
 *
 * Lookups use the plugin's own credentials, so that an entity's spend is the
 * same whoever looks at it, even when a permission policy hides some of its
 * components from the viewer.
 */
export class EntityRepositoryResolver {
  constructor(
    private readonly catalog: CatalogService,
    private readonly auth: AuthService,
  ) {}

  /**
   * The repositories (lower-cased `owner/repo`) counted for an entity: its own
   * repository, and for a Group, the repositories of every entity it owns.
   */
  async getRepositories(entity: Entity): Promise<string[]> {
    const repositories = new Set<string>();
    const own = repositoryOf(entity);
    if (own) {
      repositories.add(own);
    }
    if (entity.kind.toLowerCase() === 'group') {
      const { items } = await this.catalog.getEntities(
        {
          filter: {
            'relations.ownedBy': stringifyEntityRef(entity),
            [`metadata.annotations.${PROJECT_SLUG_ANNOTATION}`]:
              CATALOG_FILTER_EXISTS,
          },
          fields: ['kind', 'metadata.annotations'],
        },
        { credentials: await this.auth.getOwnServiceCredentials() },
      );
      for (const item of items) {
        const repository = repositoryOf(item);
        if (repository) {
          repositories.add(repository);
        }
      }
    }
    return [...repositories].sort();
  }

  /** Every repository linked from the catalog. */
  async listAllRepositories(): Promise<string[]> {
    const { items } = await this.catalog.getEntities(
      {
        filter: {
          [`metadata.annotations.${PROJECT_SLUG_ANNOTATION}`]:
            CATALOG_FILTER_EXISTS,
        },
        fields: ['metadata.annotations'],
      },
      { credentials: await this.auth.getOwnServiceCredentials() },
    );
    const repositories = new Set<string>();
    for (const item of items) {
      const repository = repositoryOf(item);
      if (repository) {
        repositories.add(repository);
      }
    }
    return [...repositories].sort();
  }
}

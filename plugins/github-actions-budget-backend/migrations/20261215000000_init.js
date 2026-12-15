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

// @ts-check

/**
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('budgets', table => {
    table.comment('The current GitHub Actions budget of each catalog entity');
    table
      .string('entity_ref')
      .primary()
      .notNullable()
      .comment('The budgeted entity, a Group or a Component');
    table
      .decimal('monthly_budget', 14, 2)
      .notNullable()
      .comment('Monthly limit in the configured currency');
    table
      .text('alert_thresholds')
      .notNullable()
      .comment('JSON array of alert percentages');
    table
      .string('chargeback_code')
      .nullable()
      .comment('The project or cost center the spend is charged back to');
    table.text('notes').nullable();
    table.string('created_by').notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable();
    table.string('updated_by').notNullable();
    table.timestamp('updated_at', { useTz: true }).notNullable();
  });

  await knex.schema.createTable('budget_changes', table => {
    table.comment(
      'Append-only log of budget changes, used for audit and to know which budget applied to a past period',
    );
    table.bigIncrements('id').primary();
    table.string('entity_ref').notNullable().index();
    table.string('action').notNullable().comment('set or delete');
    table.string('changed_by').notNullable();
    table.timestamp('changed_at', { useTz: true }).notNullable().index();
    table.decimal('monthly_budget', 14, 2).nullable();
    table.text('alert_thresholds').nullable();
    table.string('chargeback_code').nullable();
    table.text('notes').nullable();
  });

  await knex.schema.createTable('usage_records', table => {
    table.comment('GitHub Actions usage per day, repository and SKU');
    table.bigIncrements('id').primary();
    table.string('period', 7).notNullable().comment('YYYY-MM');
    table.string('date', 10).notNullable().comment('YYYY-MM-DD');
    table.string('organization').notNullable();
    table
      .string('repository')
      .nullable()
      .comment('Lower-cased owner/repo, or null when not attributed');
    table.string('sku').notNullable();
    table.string('unit_type').notNullable();
    table.double('quantity').notNullable();
    table.double('gross_amount').notNullable();
    table.double('net_amount').notNullable();
    table.index(['period', 'repository'], 'usage_records_period_repo_idx');
  });

  await knex.schema.createTable('ingestions', table => {
    table.comment('When usage for each period was last ingested');
    table.string('period', 7).primary().notNullable();
    table.string('source').notNullable();
    table.integer('record_count').notNullable();
    table.timestamp('ingested_at', { useTz: true }).notNullable();
  });

  await knex.schema.createTable('alerts_sent', table => {
    table.comment('Alert thresholds already notified, per entity and period');
    table.string('entity_ref').notNullable();
    table.string('period', 7).notNullable();
    table.integer('threshold').notNullable();
    table.timestamp('sent_at', { useTz: true }).notNullable();
    table.primary(['entity_ref', 'period', 'threshold']);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('alerts_sent');
  await knex.schema.dropTable('ingestions');
  await knex.schema.dropTable('usage_records');
  await knex.schema.dropTable('budget_changes');
  await knex.schema.dropTable('budgets');
};

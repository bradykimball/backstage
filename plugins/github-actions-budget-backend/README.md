# GitHub Actions budget backend

The backend for the GitHub Actions budget plugin. It lets teams set a monthly
budget and chargeback code for their GitHub Actions spend, collects Actions
usage per repository, and reports spend against budget for each team and for
finance.

It is used with the frontend plugin in
[`plugins/github-actions-budget`](../github-actions-budget/README.md).

## How it works

- A budget belongs to a catalog entity: a `Group`, or any entity with a
  `github.com/project-slug` annotation, such as a `Component`.
- A group's spend is the spend of every repository that is the
  `github.com/project-slug` of an entity the group owns. A component's spend
  is the spend of its own repository.
- Usage is read from the configured source on a schedule, every 6 hours by
  default, and stored in the plugin's database. Each run refreshes the current
  and previous month and fetches any past months it has never read, 12 by
  default.
- Every budget change is recorded with who made it and when. Past months are
  reported against the budget and chargeback code that applied at the end of
  that month.
- When spend crosses one of a budget's alert thresholds (50%, 80% and 100% by
  default), the owners of the entity get a Backstage notification. Each
  threshold notifies once per month, and again if the budget changes.

A month's status is:

| Status        | When                                                          |
| ------------- | ------------------------------------------------------------- |
| On track      | Spend is under 80% of the budget, and so is the forecast.     |
| At risk       | Spend has reached 80% of the budget, or the forecast is over. |
| Over budget   | Spend has reached the budget.                                 |
| No budget set | The entity has no budget.                                     |

The forecast is a straight line from spend so far in the month.

## Installation

Add the package to your backend:

```bash
yarn --cwd packages/backend add @internal/plugin-github-actions-budget-backend
```

```ts title="packages/backend/src/index.ts"
backend.add(import('@internal/plugin-github-actions-budget-backend'));
```

Threshold alerts use the notifications backend. Without it, budgets and
reports still work and no alerts are sent.

## Configuration

Choose where usage comes from with `githubActionsBudget.usageSource`. The full
schema, with every option, is in [`config.d.ts`](./config.d.ts).

### Reading usage from GitHub

The `github` source reads GitHub's
[billing usage report](https://docs.github.com/en/rest/billing/usage) for each
organization you list. It needs an `integrations.github` entry for the host
whose credentials belong to an organization owner or billing manager, or to a
GitHub App with read access to the organization's administration.

```yaml title="app-config.yaml"
integrations:
  github:
    - host: github.com
      apps:
        - $include: github-app-credentials.yaml

githubActionsBudget:
  usageSource: github
  github:
    organizations:
      - my-org
```

Amounts are what GitHub bills, after included minutes and discounts. The
organizations must use GitHub's enhanced billing platform.

### Reading usage from your own usage platform

The `http` source calls an endpoint you provide once per month of usage:

```yaml title="app-config.yaml"
githubActionsBudget:
  usageSource: http
  http:
    url: https://usage.example.com/api/github-actions
    token: ${USAGE_PLATFORM_TOKEN}
```

The plugin calls `GET <url>?period=YYYY-MM`, with the token as
`Authorization: Bearer <token>`, and expects every Actions line item of that
month:

```json
{
  "items": [
    {
      "date": "2026-11-03",
      "organization": "my-org",
      "repository": "my-org/checkout-web",
      "sku": "actions_linux",
      "unitType": "Minutes",
      "quantity": 1250,
      "grossAmount": 7.5,
      "netAmount": 7.5
    }
  ]
}
```

| Field          | Description                                                                |
| -------------- | -------------------------------------------------------------------------- |
| `date`         | The UTC day of the usage, `YYYY-MM-DD`.                                    |
| `organization` | The GitHub organization.                                                   |
| `repository`   | The repository as `owner/repo`. Usage without one counts toward no entity. |
| `sku`          | The runner or storage SKU, such as `actions_linux` or `actions_macos`.     |
| `unitType`     | The unit of `quantity`, such as `Minutes`.                                 |
| `quantity`     | The amount used.                                                           |
| `grossAmount`  | The list-price amount, before discounts.                                   |
| `netAmount`    | The billed amount. Budgets are compared with this amount.                  |

Return the whole month each time: the plugin replaces what it stored for the
month with the response.

### Writing your own usage source

If your platform can't serve that contract, write a backend module that
provides usage through the extension point in
[`@internal/plugin-github-actions-budget-node`](../github-actions-budget-node/README.md).
A source set that way takes precedence over `usageSource`.

### Demo data

`usageSource: mock` generates usage for the repositories in the catalog, so
you can try the plugin without billing access. The UI marks the data as not
real. Don't use it in production.

### Who can change budgets

By default, a user can set a budget for an entity they own: a group they are a
member of, or a component owned by such a group. Members of the groups in
`adminGroups` can change any budget.

```yaml title="app-config.yaml"
githubActionsBudget:
  adminGroups:
    - group:default/finops
  # Set to false to let anyone with the permission change any budget
  requireOwnership: true
  # Prefill the chargeback code from an entity annotation
  chargebackCodeAnnotation: example.com/cost-center
```

## Permissions

The plugin defines two permissions, which you can use in your permission
policy:

| Permission                              | Type                     | Controls                                                           |
| --------------------------------------- | ------------------------ | ------------------------------------------------------------------ |
| `github-actions-budget.budget.update`   | resource, catalog entity | Setting and removing a budget, on top of the ownership rule above. |
| `github-actions-budget.chargeback.read` | basic                    | Viewing and downloading the chargeback report for all teams.       |

Any signed-in user can see the budget and usage of an entity they can see in
the catalog.

## Limitations

- When two entities own the same repository, its spend counts toward both.
- A group's spend includes only entities it owns directly, not those of its
  child groups.
- Budgets are not enforced on GitHub: going over budget alerts the owners but
  doesn't stop workflows.

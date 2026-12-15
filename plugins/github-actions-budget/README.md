# GitHub Actions budget

Lets teams set a monthly budget and chargeback code for their GitHub Actions
spend in Backstage, and see their spend against it.

- An **Actions budget** tab on groups, and on entities with a
  `github.com/project-slug` annotation, shows this month's spend, a forecast,
  the last 12 months against the budget in effect each month, spend by
  repository and by runner type, and the history of budget changes. Owners of
  the entity can set, change or remove the budget there.
- An **Actions chargeback** page lists the spend of every team and component
  with a budget for a month, with its chargeback code, and downloads it as
  CSV for finance.

The plugin needs its backend,
[`plugins/github-actions-budget-backend`](../github-actions-budget-backend/README.md),
which also documents where usage comes from, who can change budgets, and the
permissions it defines.

## Installation

This plugin uses the new frontend system.

```bash
yarn --cwd packages/app add @internal/plugin-github-actions-budget
```

```tsx title="packages/app/src/App.tsx"
import githubActionsBudgetPlugin from '@internal/plugin-github-actions-budget';

const app = createApp({
  features: [
    // ...
    githubActionsBudgetPlugin,
  ],
});
```

This adds the entity tab and the chargeback page, with a navigation item.

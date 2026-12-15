# GitHub Actions budget node library

Lets a backend module supply GitHub Actions usage to the
[GitHub Actions budget backend](../github-actions-budget-backend/README.md)
from a source of your own, instead of the built-in `github` and `http`
sources.

Implement `ActionsUsageProvider` and set it through
`actionsBudgetUsageProviderExtensionPoint`:

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import {
  ActionsUsageProvider,
  actionsBudgetUsageProviderExtensionPoint,
} from '@internal/plugin-github-actions-budget-node';

class UsagePlatformProvider implements ActionsUsageProvider {
  readonly name = 'usage-platform';

  async getUsage({ period }: { period: string }) {
    // Return every Actions usage record of the month, e.g. "2026-11"
    return [];
  }
}

export default createBackendModule({
  pluginId: 'github-actions-budget',
  moduleId: 'usage-platform',
  register(reg) {
    reg.registerInit({
      deps: { usage: actionsBudgetUsageProviderExtensionPoint },
      async init({ usage }) {
        usage.setUsageProvider(new UsagePlatformProvider());
      },
    });
  },
});
```

`getUsage` must return the whole month each time it is called, since the
plugin replaces what it stored for the month with the result. Each record is
one repository's use of one SKU on one day; see `ActionsUsageRecord` for the
fields.

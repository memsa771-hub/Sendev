# Contributing

## Branching model

| Branch | Environment | Rules |
|---|---|---|
| `main` | Production | Protected. Changes arrive only by pull request from `staging`. Every merge is tagged as a release. |
| `staging` | Staging | Protected. Changes arrive by pull request from `dev` and are tested on a development store. |
| `dev` | Development | Integration branch. Feature and fix branches are merged here by pull request. |
| `feature/<short-name>` | — | New functionality, branched from `dev`. |
| `fix/<short-name>` | — | Bug fixes, branched from `dev`. |
| `hotfix/<short-name>` | — | Urgent production fixes, branched from `main`, merged into `main` **and** back into `staging` and `dev`. |

```
feature/* ─▶ dev ─▶ staging ─▶ main ─▶ tag vX.Y.Z
                                  ▲
hotfix/* ─────────────────────────┘ (then merged back into staging and dev)
```

Recommended GitHub settings: protect `main` and `staging` (require a pull request, one approval and passing CI; no force pushes).

## Workflow

1. `git checkout dev && git pull`
2. `git checkout -b feature/cart-reminder-copy`
3. Make the change with tests where it makes sense.
4. Run the checks locally:
   ```bash
   npm run typecheck && npm run lint && npm test && npm run build
   ```
5. Push and open a pull request into `dev`. Fill in the template.
6. After review and green CI, squash-merge.

## Commit messages

Short, imperative subject line that says what changes, for example:

```
Cart recovery: stop reminders when the customer replies STOP
Fix COD auto-cancel when the order was already fulfilled
```

Keep the body for the *why* when it isn't obvious.

## Database changes

- Change `prisma/schema.prisma`, then create a migration:
  ```bash
  npx prisma migrate dev --name <what_changed>
  ```
- Commit the generated folder under `prisma/migrations/`. Never edit a migration that has already been applied in staging or production; add a new one instead.
- Migrations run automatically when the app starts.

## Releases

1. Open a pull request `dev → staging`, deploy staging and test the release on a development store.
2. Open a pull request `staging → main`.
3. After merging, tag the release and update [CHANGELOG.md](CHANGELOG.md):
   ```bash
   git checkout main && git pull
   git tag -a v1.1.0 -m "v1.1.0" && git push origin v1.1.0
   ```
4. Deploy production (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#7-updating)).

Versions follow [Semantic Versioning](https://semver.org): MAJOR for breaking changes, MINOR for new features, PATCH for fixes.

## Code style

- TypeScript everywhere; ESLint and Prettier settings are in the repository.
- Server-only code lives in `*.server.ts` files under `app/lib/<area>/`.
- Merchant-facing text is plain and short; no technical terms in the UI.
- Never commit `.env`, keys, tokens, database dumps or customer data.

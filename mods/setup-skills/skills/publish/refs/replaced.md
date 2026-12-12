## Replaced

Replaced on 2026-10-05, so that no project gets them again:

- GitHub Actions deploys with `CLOUDFLARE_API_TOKEN` in a main-only environment.
- PR previews uploaded to a separate `<name>-preview` Worker with `PREVIEW_CLOUDFLARE_API_TOKEN`.
- `scripts/deploy.mjs`, which copied keys from CI into the Worker and recreated the Stripe webhook
  on every deploy. Runtime keys are now dashboard secrets and the webhook is made once by hand
  (`sell` skill's `keys.md`).

The `sell` skill's `keys.md` and `templates/` moved over on 2026-10-05: shop keys are Worker
secrets set in the dashboard, and its `ci.yml` only verifies.

Also looked at and dropped: Cloudflare's **Deploy to Cloudflare** button (it only copies a
**public** repo, so a private project can't use it) and wrangler's resource auto-provisioning (it
would create the live database on the first deploy, but `d1 migrations apply --remote` needs a
`database_id`, and a preview database still has to exist with its id committed). Revisit either
when that changes.

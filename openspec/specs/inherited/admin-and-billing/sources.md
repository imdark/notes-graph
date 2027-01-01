# admin-and-billing: sources

## Code

- `packages/frontend/admin/src/app.tsx`: the admin panel's routes, the administrator check and the self-hosted redirects.
- `packages/frontend/admin/src/modules/nav/nav.tsx`: the pages the panel offers.
- `packages/frontend/admin/src/modules/setup/create-admin.tsx`: the first administrator form.
- `packages/frontend/admin/src/modules/accounts/components/use-user-management.ts`: the account mutations the accounts page calls.
- `packages/frontend/admin/src/modules/accounts/utils/csv-utils.ts`: `validateEmails`, `validatePassword` and the CSV layout for import and export.
- `packages/frontend/admin/src/modules/accounts/components/export-users-dialog.tsx`: the export of name and email to CSV or the clipboard.
- `packages/frontend/admin/src/modules/settings/use-app-config.ts`: the settings page's unsaved state and per-group save.
- `packages/frontend/admin/src/modules/settings/operations/send-test-email.tsx`: the test email button.
- `packages/frontend/admin/src/modules/queue/index.tsx`: the Queue page.
- `packages/backend/server/src/core/common/admin-guard.ts`: `AdminGuard`: refuses a user without the administrator feature.
- `packages/backend/server/src/core/selfhost/controller.ts`: `POST /api/setup/create-admin-user`.
- `packages/backend/server/src/core/selfhost/setup.ts`: the redirect to `/admin/setup` while the server has no user.
- `packages/backend/server/src/core/user/resolver.ts`: `UserManagementResolver`: the account queries and mutations.
- `packages/backend/server/src/core/features/resolver.ts`: `AdminFeatureManagementResolver`: `updateUserFeatures`, `grantCommercialEntitlement`, `revokeCommercialEntitlement`.
- `packages/backend/server/src/core/entitlement/service.ts`: `upsertAdminGrant`, `revokeAdminGrant`, `assertAdminGrantInput`: the plans an administrator may grant and the self-hosted refusal.
- `packages/backend/server/src/core/config/resolver.ts`: `AppConfigResolver`: `appConfig`, `updateAppConfig`, `validateAppConfig`.
- `packages/backend/server/src/core/config/service.ts`: `ServerService.updateConfig` and `initialized`.
- `packages/backend/server/src/core/workspaces/resolvers/admin.ts`: `AdminWorkspaceResolver`: the cloud-only workspace list, flags, dashboard and shared links.
- `packages/backend/server/src/core/queue-dashboard/index.ts`: the job queue dashboard under `/api/queue` and its 404 for non-administrators.
- `packages/backend/server/src/plugins/payment/resolver.ts`: `prices`, `createCheckoutSession`, cancel, resume, billing period change, customer portal.
- `packages/backend/server/src/plugins/payment/service.ts`: `SubscriptionService`: checkout, cancel, resume, refunds and disputes.
- `packages/backend/server/src/plugins/payment/manager/workspace.ts`: the team plan checkout, which needs a workspace id.
- `packages/backend/server/src/plugins/payment/controller.ts`: `POST /api/stripe/webhook`: signature check, storing and handling an event.
- `packages/backend/server/src/plugins/payment/webhook.ts`: which Stripe events change subscriptions and invoices.
- `packages/backend/server/src/plugins/payment/event.ts`: `PaymentEventHandlers`: what a plan starting or ending does to a workspace.
- `packages/backend/server/src/plugins/payment/cron.ts`: the nightly jobs, with the replay of up to 100 events.
- `packages/backend/server/src/plugins/payment/stripe.ts`: turns the payment feature on from `payment.enabled`.
- `packages/backend/server/src/plugins/payment/revenuecat/controller.ts`: `POST /api/revenuecat/webhook`.
- `packages/backend/server/src/plugins/payment/revenuecat/map.ts`: the product to plan mapping.
- `packages/backend/server/src/plugins/payment/config.ts`: the `payment.*` config keys.
- `packages/backend/server/src/core/mail/config.ts`: the `mailer.*` config keys and `MAILER_*` variables.
- `packages/backend/server/src/core/mail/sender.ts`: `MailSender`: the SMTP transport and the fallback server.
- `packages/backend/server/src/core/mail/mailer.ts`: `Mailer.send` and `trySend`: queueing a mail, the not configured error.
- `packages/backend/server/src/core/mail/job.ts`: `MailJob`: sending, retries, expiry, skipped mails.
- `packages/backend/server/src/core/mail/resolver.ts`: `sendTestEmail`.
- `packages/backend/server/src/mails/index.tsx`: the named mails and their subjects.

## Tests

- `packages/backend/server/src/__tests__/app/selfhost.e2e.ts`: the redirects to and from `/admin/setup`.
- `packages/backend/server/src/__tests__/e2e/user/account.spec.ts`: disabling an account and its effect on sign-in and sign-up.
- `packages/frontend/admin/src/modules/settings/use-app-config.spec.ts`: unsaved state and saving one group.
- `packages/frontend/admin/src/modules/settings/index.spec.tsx`: closed groups and the disabled save.
- `packages/frontend/admin/src/modules/settings/config-input-row.spec.tsx`: a config row's input and its JSON error.
- `packages/backend/server/src/__tests__/e2e/workspace/admin-analytics.spec.ts`: `adminDashboard` and `adminAllSharedLinks`.
- `packages/backend/server/src/core/queue-dashboard/__tests__/security.spec.ts`: 404 for a non-administrator.
- `packages/backend/server/src/core/entitlement/__tests__/service.spec.ts`: an administrator's grant: the team seats, replacing a grant, the wrong plan, the self-hosted refusal.
- `packages/backend/server/src/__tests__/payment/service.spec.ts`: prices, checkout, cancel, resume, billing period, lifetime, team, disputes.
- `packages/backend/server/src/__tests__/e2e/payment/team-plan.spec.ts`: who may cancel, resume or change a team plan.
- `packages/backend/server/src/__tests__/payment/event.spec.ts`: the Stripe webhook's stored events and replay, seats on a plan change.
- `packages/backend/server/src/__tests__/payment/revenuecat.spec.ts`: the RevenueCat webhook and product mapping.
- `packages/backend/server/src/__tests__/e2e/workspace/team.spec.ts`: what happens to members when a team plan ends.
- `packages/backend/server/src/core/mail/__tests__/job.spec.ts`: mail retries, expiry, skipped mails.
- `packages/backend/server/src/__tests__/mails.spec.ts`: rendering the mails and the SMTP name check.

## Related specs

- `inherited/accounts-workspaces-sharing`: sign-in, the administrator's own session, and the invitations and comments that send mail.
- `inherited/blob-storage-and-quota`: what each plan allows, seats, and the read-only state a plan change can cause.
- `platform/feature-flags`: the feature flags page, which is not part of the admin panel.
- `platform/production-operations`: running and watching the production server.

## Requirements with no test

- The admin panel is only for administrators: the panel's redirect and message, and the refusal of admin GraphQL operations.
- A new self-hosted server is set up by creating its first administrator: `POST /api/setup/create-admin-user`.
- An administrator manages accounts: listing, creating, changing, deleting, setting features and the reset link.
- Accounts are imported from and exported to CSV.
- An administrator reads and changes the server configuration: `appConfig`, `updateAppConfig` and `validateAppConfig` on the server.
- An administrator can send a test email.
- A cloud administrator sees workspaces and usage: the workspace list, `adminUpdateWorkspace`, and the not found answer on a self-hosted server.
- An administrator grants a plan without payment: the two mutations and their administrator check, and taking a grant away. The grant itself is tested below the mutations.
- A plan is bought through a checkout link: the call without a sign-in and the self-hosted team default of 10 seats.
- Stripe events are verified, stored once and replayed when they fail: a wrong signature.
- Email is sent through the configured SMTP server.

## Open questions

- The job `nightly.notifyAboutToExpireWorkspaceSubscriptions` has a handler, but the line that queues it each night is commented out, so team workspaces get no expiry warning mails.
- The panel has an AI route and page, but its navigation entry is commented out.
- `grantCommercialEntitlement` and `revokeCommercialEntitlement` have no page in the admin panel; an administrator can only call them directly.
- The RevenueCat webhook handles an event only for a known user id, and outside the production environment only for staff accounts; an event with an anonymous id queues a later refresh by its transaction id. These paths are not specified at this depth.
- A mail parked for retry is keyed by mail name and recipient, so a second failing mail of the same name to the same person replaces the first.
- On a self-hosted server the plan and seat rules come from an activation key, not from Stripe; that path (`createCheckoutSession` for the self-hosted team plan, `generateLicenseKey`) is not specified at this depth.
- The payment module is always loaded; with `payment.enabled` false the mutations still exist and reach a Stripe client built with a placeholder key.

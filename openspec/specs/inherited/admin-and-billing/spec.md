# admin-and-billing Specification

## Purpose

What a server administrator can do in the admin panel (set up a new server, manage accounts, edit the server's configuration, look at workspaces and job queues), how paid plans are bought and kept in step with the payment providers, and how the server sends email. What each plan allows is specified with quotas; who may sign in is specified with accounts.

## Requirements

### Requirement: The admin panel is only for administrators

The admin panel under `/admin` SHALL show its pages only to a signed-in user who has the administrator feature. Anyone else SHALL be sent to `/admin/auth`, and a signed-in user who is not an administrator SHALL see "You are not an admin, please login the admin account." Every admin GraphQL operation SHALL be refused for a user without the feature. The panel SHALL offer Accounts, Queue, About and Settings; a cloud deployment SHALL also offer Dashboard and Workspaces.

#### Scenario: a user who is not an administrator

- **WHEN** a signed-in user without the administrator feature opens `/admin/accounts`
- **THEN** the panel shows the not-an-admin message and goes to `/admin/auth`

#### Scenario: the dashboard on a self-hosted server

- **WHEN** an administrator of a self-hosted server opens the dashboard route
- **THEN** the panel goes to the accounts page

### Requirement: A new self-hosted server is set up by creating its first administrator

While a self-hosted server has no user, a request for one of its pages SHALL be redirected with 302 to `/admin/setup`. `POST /api/setup/create-admin-user` with `email`, `password` and an optional `name` SHALL create the first user with the administrator feature and sign them in; the password SHALL meet `auth.passwordRequirements` (8 to 32 characters by default). Once a user exists the endpoint SHALL refuse with "First user already created" and `/admin/setup` SHALL redirect to `/admin`.

#### Scenario: a server with no user

- **WHEN** `/`, `/workspace`, `/admin` or `/admin/accounts` is requested before any user exists
- **THEN** the answer is 302 with the location `/admin/setup`

#### Scenario: a server with a user

- **WHEN** `/admin/setup` is requested after a user exists
- **THEN** the answer is 302 with the location `/admin`

### Requirement: An administrator manages accounts

An administrator SHALL be able to list and count users with a keyword and feature filter (`users`, `usersCount`), create a user (`createUser`), change a user's name and email (`updateUser`), delete a user other than themselves (`deleteUser`), disable and re-enable a user (`banUser`, `enableUser`), set a user's features (`updateUserFeatures`), and make a password reset link (`createChangePasswordUrl`). A disabled user SHALL NOT be able to sign in or sign up again.

#### Scenario: a disabled account signs in

- **WHEN** a user disabled with `banUser` signs in with the right password
- **THEN** the answer is 400 with a message that starts "Wrong user email or password"

#### Scenario: a feature that cannot be set

- **WHEN** `updateUserFeatures` is called with a feature that is not configurable
- **THEN** the call fails with "User feature <name> is not configurable"

### Requirement: Accounts are imported from and exported to CSV

The accounts page SHALL import users from a CSV file with a name, an email and an optional password per row. Before sending it SHALL mark a row invalid with "Invalid email format", "Duplicate email address" or "Invalid password format" (a password outside the server's length limits). `importUsers` SHALL answer, for each user, the created user or that user's email with an `error`. The page SHALL export the selected users' name and email as a CSV file or to the clipboard.

#### Scenario: the same email twice

- **WHEN** a CSV holds the same email in two rows, in different letter case
- **THEN** both rows are marked "Duplicate email address"

#### Scenario: one bad user in an import

- **WHEN** `importUsers` is called with one user that cannot be created and one that can
- **THEN** the answer holds an error for the first and the created user for the second

### Requirement: An administrator reads and changes the server configuration

`appConfig` SHALL return the whole server configuration to an administrator. `updateAppConfig` SHALL take a list of `{ module, key, value }`, refuse the whole list when any value is invalid, save the values and apply them to the running server. `validateAppConfig` SHALL answer `valid` and an `error` for each value without saving. The settings page SHALL group the keys, keep every group closed at first, save one group at a time, and disable a group's save while it has a validation error.

#### Scenario: saving one group

- **WHEN** two groups have unsaved changes and one is saved
- **THEN** only that group's values are sent and the other group stays unsaved

#### Scenario: a value changed back

- **WHEN** a value is changed and then set back to what it was
- **THEN** the group is no longer shown as changed

### Requirement: An administrator can send a test email

`sendTestEmail` SHALL take an SMTP configuration, check the connection, and send a test email from that configuration's sender to the administrator's own address. It SHALL fail with "Failed to verify your SMTP configuration. Cause: <reason>" when the connection check fails and with "Failed to send test email. Cause: <reason>" when sending fails. The configuration SHALL NOT need to be saved first.

#### Scenario: a wrong SMTP host

- **WHEN** `sendTestEmail` is called with a host that does not answer
- **THEN** the call fails with a message that starts "Failed to verify your SMTP configuration."

### Requirement: A cloud administrator sees workspaces and usage

On a cloud deployment `adminWorkspaces` and `adminWorkspace` SHALL list workspaces with their owner, members, sizes and shared links, filtered by keyword, features and flags and sorted by size, counts or creation time. `adminUpdateWorkspace` SHALL change a workspace's flags, `adminDashboard` SHALL return usage totals and trends, and `adminAllSharedLinks` SHALL list shared notes across workspaces. On a self-hosted server each of these SHALL answer not found.

#### Scenario: a self-hosted server

- **WHEN** an administrator of a self-hosted server calls `adminWorkspaces`
- **THEN** the call fails with a not found error

### Requirement: An administrator grants a plan without payment

`grantCommercialEntitlement(targetType, targetId, plan, quantity)` SHALL give a user the plan `pro`, `lifetime_pro` or `ai`, or a workspace the plan `team` with `quantity` seats, replacing an earlier grant to the same target. `revokeCommercialEntitlement(targetType, targetId)` SHALL take the grant away. Both SHALL need the administrator feature. Another plan SHALL fail with "Admin grant plan <plan> is not configurable for <target type>". A self-hosted server SHALL refuse a grant.

#### Scenario: a team grant with 6 seats

- **WHEN** a workspace is granted the plan `team` with the quantity 6
- **THEN** the workspace's plan is `team` with a seat limit of 6

#### Scenario: a second grant to the same user

- **WHEN** a user is granted `lifetime_pro` and then `pro`
- **THEN** the user's plan is `pro` and only one grant is active

#### Scenario: a team plan for a user

- **WHEN** the plan `team` is granted to a user who holds a `pro` grant
- **THEN** the grant fails and the user's only active grant is still `pro`

#### Scenario: a self-hosted server

- **WHEN** a plan is granted on a self-hosted server
- **THEN** the grant fails with "Self-hosted commercial entitlements require a signed license." and nothing is written

### Requirement: An administrator inspects the job queues

The server SHALL serve a job queue dashboard under `/api/queue` and the admin panel SHALL show it on its Queue page. A request to `/api/queue` from anyone who is not a signed-in administrator SHALL be answered 404, as it is when the server has no queues.

#### Scenario: a user who is not an administrator

- **WHEN** a signed-in user without the administrator feature requests `/api/queue`
- **THEN** the answer is 404

### Requirement: Plans and prices are listed when payment is enabled

The server SHALL report the payment feature only when `payment.enabled` is true. The `prices` query SHALL list, to anyone, the plans `pro`, `ai` and `team` that have a monthly or yearly price, each with its currency and its monthly, yearly and lifetime amounts. A lifetime price SHALL be left out when `payment.showLifetimePrice` is false.

#### Scenario: lifetime prices turned off

- **WHEN** `payment.showLifetimePrice` is false and prices are listed
- **THEN** no lifetime price is in the list

### Requirement: A plan is bought through a checkout link

`createCheckoutSession` SHALL answer the URL of a Stripe checkout page for the chosen plan and billing period. It SHALL need a signed-in user, except for the self-hosted team plan, which defaults to 10 seats. A team plan checkout SHALL name the workspace. A checkout for a plan the user or workspace already has SHALL fail, and so SHALL a lifetime checkout when lifetime prices are off.

#### Scenario: a second subscription to the same plan

- **WHEN** a user with an active monthly pro subscription starts a pro checkout
- **THEN** the call fails with "You have already subscribed to the pro plan."

#### Scenario: nobody signed in

- **WHEN** `createCheckoutSession` is called for the pro plan without a sign-in
- **THEN** the call fails with the authentication required error

### Requirement: Stripe events are verified, stored once and replayed when they fail

`POST /api/stripe/webhook` SHALL check the `stripe-signature` header against `payment.stripe.webhookKey` and answer an error when it does not match. It SHALL store each event under its Stripe id, answer at once, and handle the event afterwards; an event already handled SHALL be ignored when it is delivered again. A nightly job SHALL handle again up to 100 events that failed, were never handled, or have been in handling for over 1 hour.

#### Scenario: the same event delivered twice

- **WHEN** an event that was already handled is delivered again
- **THEN** it is not handled a second time

#### Scenario: an event whose handling fails

- **WHEN** handling an event throws
- **THEN** the event is stored as failed with the error text and is picked up by the nightly replay

### Requirement: Subscriptions and plan rights follow the payment provider

The server SHALL save a subscription and its invoices from Stripe's subscription and invoice events and remove the subscription when Stripe deletes it. A refund or an open dispute SHALL take the plan's rights away and a dispute that is won SHALL give them back. When a team plan starts the workspace's seats SHALL be allocated and an upgrade email sent; when it ends, invitations that are not accepted SHALL be removed and admins SHALL become collaborators.

#### Scenario: a dispute

- **WHEN** a payment is disputed and the dispute is later won
- **THEN** the subscription is suspended on the dispute and restored when it is won

#### Scenario: a team plan ends

- **WHEN** a team workspace's plan is cancelled
- **THEN** its members who had not accepted are removed and its accepted admins are collaborators

### Requirement: A subscriber cancels, resumes and changes the billing period

`cancelSubscription` SHALL stop the subscription at the end of its paid period: it stays active and gets a cancel time. `resumeSubscription` SHALL undo that before the period ends, and `updateSubscriptionRecurring` SHALL switch between monthly and yearly. `createCustomerPortal` SHALL answer a Stripe page for payment methods. A lifetime or app store subscription SHALL NOT be changed by these. For the team plan each takes the `workspaceId` and needs `Workspace.Payment.Manage`, the owner's.

#### Scenario: cancelling a yearly pro plan

- **WHEN** a user cancels an active yearly pro subscription
- **THEN** Stripe is told to cancel at the period end, and the subscription is still active with a cancel time

#### Scenario: cancelling a lifetime plan

- **WHEN** a user with a lifetime pro subscription calls `cancelSubscription`
- **THEN** the call fails with "Onetime payment subscription cannot be canceled."

#### Scenario: a team plan and someone who is not the owner

- **WHEN** a workspace's admin, a member, or a user outside it calls one of the three for its team plan
- **THEN** the call fails with "You do not have permission to access Space <id>." and nothing changes

#### Scenario: the owner of a read-only workspace

- **WHEN** a workspace is read-only because it is over its storage limit and its owner cancels its team plan
- **THEN** the plan is cancelled

### Requirement: App store purchases arrive through a RevenueCat webhook

`POST /api/revenuecat/webhook` SHALL act on an event only when `payment.revenuecat.enabled` is true, the `Authorization` header equals `payment.revenuecat.webhookAuth`, its environment equals the configured one, and it is not a family share; a refused event SHALL still be answered `{ ok: true }`. A product SHALL give a plan only when it is in `payment.revenuecat.productMap`, in the server's built-in product list, or has the entitlement `pro` or `ai` with a duration of `P1M` or `P1Y`.

#### Scenario: a wrong Authorization header

- **WHEN** the webhook is called with a missing or different `Authorization` header
- **THEN** the answer is `{ ok: true }` and no event is handled

#### Scenario: a product that is not listed

- **WHEN** an event names a product that is not in the product map and has no known entitlement
- **THEN** nothing is written

### Requirement: Email is sent through the configured SMTP server

The server SHALL send email through the SMTP server set by `mailer.SMTP.host`, `port` (default 465), `username`, `password`, `sender`, `name` and `ignoreTLS`, which can also be set with the `MAILER_*` environment variables. With no host, outside development, mail SHALL NOT be sent: a mail that must be sent fails with an email service not configured error and others are skipped. A recipient whose domain is in `mailer.fallbackDomains` SHALL be sent through `mailer.fallbackSMTP` with its sender.

#### Scenario: a fallback domain

- **WHEN** a fallback SMTP host is set and a mail goes to an address in one of the fallback domains
- **THEN** it is sent through the fallback server from the fallback sender

### Requirement: A mail that fails is retried and then dropped

Each mail SHALL be a `notification.sendMail` job. A failed send SHALL be retried after a wait of at most 30 seconds; after 3 tries the mail SHALL be set aside and tried again by a job that runs every minute and takes at most 20 mails. A mail SHALL be dropped after 12 tries, or when it is older than 24 hours, or 30 minutes for sign-in, sign-up, password and email verification mails, or past its own expiry time. A mail to a disabled user SHALL NOT be sent.

#### Scenario: a sign-in mail that is 31 minutes old

- **WHEN** a `SignIn` mail job that started 31 minutes ago is run
- **THEN** nothing is sent

#### Scenario: a mail after 12 tries

- **WHEN** a mail job with a retry count of 12 is run
- **THEN** nothing is sent

#### Scenario: a disabled recipient

- **WHEN** a queued mail's recipient is a disabled user
- **THEN** nothing is sent

### Requirement: An invitation mail is not sent for a workspace named like a link

A member invitation mail SHALL NOT be sent when the workspace's name holds a link or a bare domain. A mail whose workspace or user no longer exists SHALL NOT be sent. When a user is deleted, the mails queued and set aside for that user's address SHALL be removed.

#### Scenario: a workspace name with a domain

- **WHEN** a `MemberInvitation` mail is run for a workspace whose name holds a domain
- **THEN** nothing is sent

#### Scenario: a deleted user

- **WHEN** a user with pending mails is deleted
- **THEN** the pending mail records for that address are cleared

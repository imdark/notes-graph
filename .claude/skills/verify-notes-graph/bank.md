# Bank a passing drive as an e2e spec

A drive that passed proves a change once. Banked as a Playwright spec in
`tests/notesgraph-local/e2e`, it keeps proving it in CI. Any skill that
drives the app through `scripts/verify-app.sh` (verify-notes-graph,
explore-notes-graph) banks with these steps.

## When

Bank a drive when it passed and no smaller test covers it: the claim is a
journey through screens (a click opens a panel, the panel shows what the
data says), not a function's output. When a unit test next to the code can
check it, write that instead. Don't bank a drive that needs a cloud
workspace: this suite runs signed out.

## Write the spec

One file per feature, named after it (`journal-weather.spec.ts`), or a new
`test()` in the feature's spec when one exists. Write it the way the specs
around it are written:

- `test` from `@notesgraph-test/kit/playwright`, which skips onboarding and
  starts each test with fresh browser data (so no `reset`);
- helpers from `@notesgraph-test/kit/utils/*`: `openHomePage`,
  `waitForEditorLoad`, `confirmCreateJournal`, and so on;
- locators by `data-testid` (`page.getByTestId`), the ids the drive used.

Turn each drive step into its Playwright form:

| Drive                           | Spec                                                          |
| ------------------------------- | ------------------------------------------------------------- |
| `open @/journals`               | `openHomePage`, then click through as a person would          |
| `eval "…click()"`               | `await page.getByTestId('…').click()`                         |
| `eval "localStorage…; reload"`  | `page.evaluate(() => localStorage…)`, `page.reload()`         |
| `type "Title{Enter}A line"`     | `page.keyboard.type('Title')`, `page.keyboard.press('Enter')` |
| `shot <name>` and what it shows | an `expect` on that text, attribute or order                  |

Each screenshot's claim becomes an assertion on what the screenshot showed:
"the reasons come before the hours" is
`expect(day.locator(':scope > :first-child')).toHaveAttribute(…)`, not
`toBeVisible()`.

Pin what the drive could not: a request to a server outside the app (Open-Meteo,
a search API) gets `page.route(…, route => route.fulfill({ json }))` with a
fixture shaped like the real answer, and a screen that depends on the time gets
`page.clock.setFixedTime(…)` with `test.use({ timezoneId })`. Start the file
with a comment naming the drive it came from (task key, date) and what stands
in for the live data.

## Run it

```bash
scripts/verify-app.sh e2e tests/notesgraph-local/e2e/<name>.spec.ts --retries=0 --workers=1
```

This runs the spec on the server `launch` started for this checkout, so run it
before `cleanup`. Playwright's own flags pass through (`--repeat-each=3`,
`--headed`, `-g "<title>"`).

1. Run it green.
2. Break the claim (change a fixture value or an expected string) and see it
   fail on that assertion; then put it back. A spec that can't fail proves
   nothing.
3. Run it with `--repeat-each=3` and see three passes.

Done when the spec is committed and those three runs are in the PR
description.

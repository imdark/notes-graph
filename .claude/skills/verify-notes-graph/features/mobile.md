# Mobile app (web build)

`scripts/verify-app.sh launch mobile` serves `@notesgraph/mobile`. It opens on
the "Getting Started" note with a "Suggested parent" panel at the top and the
bottom tab bar: Home, All docs, Search, Journal, AI, New note (checked
2026-12-11).

The page fills the debug Chrome's window, so it is the mobile layout at
desktop width, with mouse input. Phone width, touch and Gboard input need the
Android emulator: see the `test-mobile-emulator` skill.

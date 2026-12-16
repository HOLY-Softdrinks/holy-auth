## Finding answers

Start with the [README](README.md) for the library and [ONBOARDING](ONBOARDING.md) to connect an app.

- **How does my app use a Portal session?** See [Usage](README.md#usage) and [How the session works](README.md#how-the-session-works-v050). Check which session mode applies. Protected pages need `requireAppAccess()` even with the proxy.
- **What do I ask a Portal admin for?** See [app registration and initial access](ONBOARDING.md#what-only-a-portal-admin-can-do-request-these). Supply the app slug and initial users’ email addresses.
- **Is my app set up correctly?** The repository cannot confirm a deployment’s current settings. Authorized app maintainers and a Portal admin can run the [acceptance checks](ONBOARDING.md#verify-acceptance) on the deployed app.

Sources checked on 2026-12-16 against the sections above. Answer in plain language. Cite the file and heading and include the last verified date if known. Separate documented behavior from live results. Explain any uncertainty and point authorized readers to the relevant check.

## Documentation impact

Consider every change, including dependency and runtime updates. On each push, put exactly one `Docs-Impact:` trailer at the end of the latest pull request commit, separated from the message by a blank line.

List the guides you changed, for example `Docs-Impact: README.md, ONBOARDING.md`. The [checker](.github/scripts/docs-impact.sh) lists eligible guides with `--eligible`. If no guide changed, give a reason, for example `Docs-Impact: none: test fixture only`.

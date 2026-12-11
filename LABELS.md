# Shared conventions for all of VP's apps

The same file sits in every app's repository. Change it in one, copy it to all.

## 1. Alpha markers (every app shows the same four)
| Where | What it says |
|---|---|
| Header, next to the app name | a small **alpha** badge |
| Bottom of the page | `<App name> alpha 0.N` (e.g. "Trajet alpha 0.20", "Home Sweet Home alpha 0.02") |
| Near the bug report link | "**We're in alpha.** <App> works, but it's still very much in early testing: expect rough edges, and please tell me when something's off." (FR first where the app is French-first) |
| README, at the top | "⚠️ **Alpha prototype.** Things will break…" |

**Version number:** `alpha 0.N`, N goes up by one with every release that goes live. In apps that ship through pull requests (Trajet), N is the pull request number. The version is added to every bug report automatically.

## 2. Labels: the same in Jira and on GitHub
One Jira site, **VP Personal Roadmap** (trajet-alpha.atlassian.net), one project per app. Every project and every repo uses these labels, so a search for one label shows that topic across all apps.

| Label | Means |
|---|---|
| `needs-me` | Only Valéria can do it (sign-in, key, approval) |
| `launch` · `infra` | Getting online · hosting, database, build |
| `testers` · `feedback` | Inviting testers · report and idea forms |
| `bug-report` · `feature-request` | Sent in by a tester or the app |
| `feature` | Built on purpose, from the roadmap |
| `testing` · `smoke-test` | Automatic checks |
| `security` · `pentest` · `privacy` · `anti-copy` | Safety |
| `tips` · `costs` | Money in · money out |
| `github` · `in-jira` | Came from GitHub Issues · already copied to Jira |

GitHub's own starter labels (`bug`, `enhancement`, …) stay, because the issue forms use them.
**App-only labels** are fine when nothing else fits (Trajet: `stand-tip`). Add them to the list below.

- Trajet: `stand-tip`, `roadmap`, `setup`, `from-app` (older labels, kept so nothing breaks)
- Home Sweet Home: `syndicate`

## 3. Design: Apple's Human Interface Guidelines
Every app follows the basics of https://developer.apple.com/design/human-interface-guidelines/ :
- **Easy to tap:** every button, chip, menu and link is at least 44 px tall.
- **Reacts on press:** controls answer the moment a finger lands (a slight shrink), not only on release.
- **Things come from where you tapped:** panels grow out of the button that opened them and go back the same way.
- **Respect phone settings:** reduce motion (no sliding or bouncing), reduce transparency (solid panels), more contrast, larger text.
- **System font, tighter letter spacing on big text,** plain words, the most important action the most obvious.
- A test checks the 44 px rule on an iPhone-sized screen (Trajet: `tests/hig.test.mjs`).

**New app checklist:** copy `LABELS.md`, `labels.json` and `scripts/sync-labels.sh`, run `scripts/sync-labels.sh valeriapetit/<repo>`, create the Jira project (Kanban, team-managed, short key), add the alpha markers, add the tip jar, follow the design basics in section 3.

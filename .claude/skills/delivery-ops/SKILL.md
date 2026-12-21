---
name: delivery-ops
description: Operate a repo that has GitHub Delivery OS installed — create sprint/production-release/QA-request/bug issues that actually trigger its automation, comment as an approver in phrasing its workflows recognize, check status (labels, latest comments, burn-down), run autonomous task tracking (identify tasks/bugs, group them into phases via sprints, maintain a roadmap issue, update status, comment, and close as work progresses), turn a spec (SRS/PRD) or a plain-language feature description into a full phase-and-task breakdown filed as real issues, and run a cleanup sweep that finds stale/orphaned/inconsistent issues and roadmap drift for confirmation before touching anything. Targets a specific repo via --repo; defaults to the current repo if this skill was installed into it and none is named. Use when asked to turn a piece on or off or see what is installed here (Telegram alerts, QA sign-off, a single workflow: add or remove it), to create a sprint, request a release, approve/decline a release, check release or sprint status, track/file a task or bug found during work, plan or check a roadmap/phase, break a spec/SRS/feature into phases and tasks, clean up or audit stale/old issues, or demo/test Delivery OS against a given repo.
---

# Operate Delivery OS

This drives the actual product — the workflows Delivery OS installs into a consumer repo — as a user of that repo would, not the tooling that ships the `github-delivery-os` package itself (that's the separate `release` skill). Use it to create issues that correctly trigger the installed automation, comment in a way the automation actually recognizes, and check what state something is in.

## Which repo?

Every command below takes `--repo <owner>/<name>` explicitly — never assume based on the working directory alone. Two ways this gets decided:

- **This skill was installed via `npx github-delivery-os install --with-skill`, into a specific repo's own `.claude/skills/`.** In that case the current working directory *is* the repo Delivery OS is installed in, so it's a reasonable default target if the user doesn't name a different one — just confirm that's what they mean before acting.
- **This skill is installed generically** (copied into `~/.claude/skills/`, available across every project). Here there's no natural default — the working directory could be anything. Ask which repo if it isn't named.

Creating issues and comments in a repo is a visible, outward action — other collaborators see it. Confirm the target repo and intent before creating anything real, the same as any other action that shows up in someone else's GitHub activity.

## Pre-flight check

Before doing anything with a repo, check it actually has Delivery OS installed and configured (and, first of all, that the install is current — see "Up to date?" below) — a silent no-op (nothing happens because a variable is unset) is more confusing than an upfront "this won't do much yet":

- **Installed?** `gh api repos/<owner>/<repo>/contents/.github/workflows/authorize-deployment.yml --silent` (404 = not installed — suggest `npx github-delivery-os status .` or `install --with-templates` in that repo).
- **Labels set up?** `gh label list --repo <owner>/<repo>` — look for `production`, `qa`, `qa-request`, `sprint`, `sprint-child`, `planning`, `declined`, `ready-for-deploy`, `delivery-ops-filed`, `qa-rollup`. Missing labels mean `Setup Labels` hasn't been run there yet — offer to fix it directly rather than just reporting the gap: `gh workflow run setup-labels.yml --repo <owner>/<repo>` (it's a `workflow_dispatch` trigger, so this actually creates them on the spot). Confirm with the user first since it's a real change to their repo. (`sprint-active` instead of `sprint-child` means the repo is on a pre-1.5.0 install — still valid, just the older label name.)
- **Repo variables set?** `gh variable list --repo <owner>/<repo>` — look for `RELEASE_APPROVER`, `QA_APPROVER`, `QA_ASSIGNEES`. If unset, say so plainly: the issue will still get created, but `notify-release-approver` will ping the literal placeholder `release-approver`/`qa-approver`, not a real person. Setting these requires repo admin access (`gh variable set NAME --repo <owner>/<repo> --body <value>`) — don't set them without being asked to, since they name a real person as approver. Also note `DELIVERY_OS_AUTO_QA_MODE` (`rolling` default / `per-change` / `off`), the 1.8.0 `DELIVERY_OS_AUTO_QA` (`all` → per-change, `pr-only` → direct pushes add nothing, `off`), `DELIVERY_OS_AUTO_TASK` (per-change only: `false` = direct pushes file no synthetic Task), `DELIVERY_OS_AUTO_QA_QUIET_PATHS` (globs that file nothing; defaults to docs/settings) and `DELIVERY_OS_AUTO_CLOSE` (`false` = releases don't close auto-filed issues) if set — they explain why `auto-qa-request` did or didn't file something. If a repo that pushes straight to `main` is drowning in auto-filed Task + QA Request pairs, it's on per-change mode (explicitly, or via `DELIVERY_OS_AUTO_QA=all`): suggest the rolling default (unset those, or set `DELIVERY_OS_AUTO_QA_MODE=rolling`), `pr-only` or `DELIVERY_OS_AUTO_TASK=false`, linking pushes via `Refs #N` in the commit message, or `[skip qa-request]` for trivial commits — but don't set the variables without being asked.
- **Up to date?** Do this first, on every use of this skill (a status question, an approval, filing a bug, planning, cleanup — not only before creating something), so the repo is never quietly running an old install. Compare the installed version against the latest published one: `gh api repos/<owner>/<repo>/contents/.github/delivery-os.json --jq '.content' | base64 -d | jq -r .version` vs. `npm view github-delivery-os version`. Then always tell the user the result in one line, whatever it is:
  - **Current:** say so briefly ("Delivery OS 1.12.0, up to date") and carry on.
  - **Behind:** say so before doing anything else, e.g. "This repo has Delivery OS 1.11.0; 1.12.0 is out", with what's new (`npm view github-delivery-os` / the CHANGELOG entry for the versions in between, focusing on anything that changes approvals, labels or workflows). Then offer to update and, once they confirm, run it from a local clone of the repo: `npx github-delivery-os@latest install --with-templates --with-skill --with-labels --update .` (add only the flags that are actually installed, as `status` reports). Preview first with the same command plus `--dry-run` if they want to see what would change, since `--update` replaces installed workflow, template and skill files (their own workflows with other names are untouched, but local edits to Delivery OS files are overwritten). After it runs, run `npx github-delivery-os@latest status .`, tell them what changed, and remind them the update lands as a change in their working tree to review and commit/PR like any other; a workflow or skill change only takes effect on GitHub once merged to the default branch. Don't update without the confirmation — it rewrites files in their repo — and if they decline, say once and don't ask again in the same session.
  - **Couldn't check** (offline, no `gh`/`npm`): say the version couldn't be verified and continue; don't guess.
  - If the session opened with a "Delivery OS X installed, Y available" message, the repo's update-check hook already did this comparison — make the same offer once, rather than re-checking or asking twice.
  - A missing `delivery-os.json` (pre-manifest install, or one done via `scripts/install.sh`, which doesn't write one) isn't itself a problem — skip this check silently rather than treating "no manifest" as "not installed"; the "Installed?" check above already covers that.

## Changing what's installed

Delivery OS isn't all-or-nothing, and this is the place to come when someone wants a piece turned on or off ("enable Telegram alerts", "add QA sign-off", "we don't use auto-assign", "what do I have installed?"). Don't edit workflow files by hand: the CLI adds and removes a piece together with the scripts, forms and labels it needs, and records the result.

- **See what's installed:** `npx github-delivery-os@latest list .` shows every workflow as ✓ installed or ○ not, and each pack (`qa`, `telegram`) as installed, partly installed or available.
- **Add or remove:** `npx github-delivery-os@latest add <names> .` and `remove <names> .`, where a name is a pack (`qa`, `telegram`) or any single workflow from `list`. Preview first with `--dry-run`, tell them in a few plain lines what would be added or removed, and run it for real only after they confirm. `remove` deletes files, so say which.
- **What to tell them after:**
  - `add telegram`: they add the secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` themselves (Settings → Secrets and variables → Actions). Telegram isn't in a default install since 1.13.0; a repo that already had it keeps it.
  - `add qa`: the rolling QA issue, QA approval, QA assignment, the QA Request form and the QA labels come in, and **a release then needs the QA approver as well**, so they set `QA_APPROVER` and `QA_ASSIGNEES`. (On a full install QA is already included. Adding single QA workflows without the `qa` pack doesn't change how releases work.)
  - `remove`: only the files nothing else needs are deleted. Repo variables, secrets and labels already created stay, and `remove qa` puts a lite repo's single-approver release back.
  - If the CLI prints a note (a workflow does little without another one, e.g. `auto-close-sprint` without `sprint-child-creator`), pass it on plainly.
- **Leftovers.** If an install or `status` says some workflows are "still on disk but not part of this install" (typically the QA ones after a full install was switched to lite), that isn't an error: offer to clear them with the `remove` command it prints, after a dry run and a yes.
- **It sticks.** The change is recorded in `.github/delivery-os.json`, and a plain `install --update` keeps it. Don't use `--only` / `--skip` for this: they replace the whole set.
- **No Delivery OS in the repo yet?** That's first-time setup, not a change: use the `delivery-os-setup` skill (or run `npx github-delivery-os@latest install ...` and show the dry run first). Everything after that comes back here.

## Creating issues

`gh issue create` does not render GitHub's Issue Forms (the `.github/ISSUE_TEMPLATE/*.yml` files) — those only exist in the web UI. So the body has to be hand-built to match what a form submission would actually produce: `### <Field Label>` headings with the answer beneath each, because that heading text is exactly what the workflows regex-parse. Labels have to be passed explicitly too, since the template's auto-applied labels are also bypassed.

**Show the constructed title, body, and labels before actually creating the issue** — this is a real, visible action in someone else's repo, not a preview in this conversation. Get confirmation on the content, not just the target repo, before calling `gh issue create`.

This confirm-first default is for issues created **on explicit request** ("file a bug for this", "create a sprint"). The "Autonomous tracking" section below describes a *different* mode — noticing and filing work on its own during a session — and overrides this default there: act first, confirm after, per its own "Confirm only when unsure" rule. Don't apply both rules to the same action.

**Sprint Planning** — triggers `sprint-child-creator` (one child issue per feature line, each labeled `sprint-child` — `sprint-active` on repos installed before 1.5.0 — on open):
- Title **must contain** the literal string `SPRINT -`, e.g. `SPRINT - Sprint 14`
- Labels: `sprint`, `planning`
- Body:
  ```
  ### Sprint Name

  <name>

  ### Sprint Start

  YYYY-MM-DD

  ### Sprint End

  YYYY-MM-DD

  ### Sprint Goal

  <goal>

  ### Sprint Features (One Per Line)

  <feature one>
  <feature two>
  <feature three>

  ### Sprint Approved

  Pending
  ```
  One feature per line, no bullets/numbering (matches the template's own instruction — `sprint-child-creator`'s parser just splits on newlines).

**Production Release** — triggers `notify-release-approver` on open (posts a comment tagging `RELEASE_APPROVER`, plus a *What's in this release* roll-up of the plain-English What Changed notes from QA Requests filed since the last authorized release), and later `authorize-deployment` on comments:
- Title: `PRODUCTION RELEASE - <project> - vX.X.X`
- Labels: `release`, `production`, `approval`
- Body:
  ```
  ### Sprint Reference (Sprint Planning Issue #)

  #<N>

  ### Version / Build Number

  vX.X.X

  ### Release Summary

  <summary>

  ### QA Summary + Evidence Links

  <links, or "None yet">

  ### Overall QA Recommendation

  Approve for Production

  ### Deployment Authorized

  No
  ```
  (`qa_recommendation` drives the "QA Recommendation" line `notify-release-approver` puts in its comment — use `Approve for Production`, `Reject Release`, or `Conditional Approval` verbatim, those are the three strings it checks for.)

**QA Request** — triggers `auto-assign-qa` (assigns `QA_ASSIGNEES`) on open:
- Title: `QA REQUEST - <feature/issue>`
- Labels: `qa-request`
- Body:
  ```
  ### Related Sprint Task Issue (#)

  #<N>

  ### What Changed (plain English)

  <plain-English changelog — see "Writing the What Changed changelog" below>

  ### Changelog Review

  - [ ] Dev reviewed: this describes the change accurately, in plain English

  ### What to Test

  <what to test>

  ### Environment + Build Link

  <build link>

  ### Acceptance Criteria

  <criteria>

  ### QA Outcome

  Pending
  ```

**Bug Report**:
- Title: `[BUG] <one-line summary>`
- Labels: `bug`, `qa`
- Body: mirror `bug_report.yml`'s fields (`Platform(s) Affected`, `Severity`, `Build / Version`, `Bug Summary`, `Steps to Reproduce`, `Expected Result`, `Actual Result`, `Test Environment`) as `### <label>` / answer pairs.

**Feature Request** — proposed before work starts; triggers `feature-approval` on the approver's comment:
- Title: `[FEATURE] <one-line summary>`
- Labels: `feature`, `needs-approval`
- Body: mirror `feature_request.yml`'s fields (`Feature Summary`, `What It Is Meant to Satisfy`, `Requirements`, `Acceptance Criteria`, `Expected Tests`, `Platform(s) Affected`, `Priority`, `Designs / Links`) as `### <label>` / answer pairs.
- Don't approve it on the user's behalf. The approver (the `FEATURE_APPROVER` repo variable, which is separate from `RELEASE_APPROVER` and has no fallback; a new Feature Request pings them, and says so on the issue if it is unset) comments an approve word (a comment starting `approved`, ✅, or just `ok` / `approve` / `go ahead` on its own) and the workflow swaps `needs-approval` for `approved`; `declined`/`rejected`/❌ adds `declined`, and only the approver who declined can lift it, by approving. After a decline, the issue's author comments `ready for review` (after updating the requirements) to put it back in the approver's queue; edits alone don't. Once `approved`, track the work on that same issue: link PRs, comment progress, close it when the feature ships. Before approval, only refine the requirements and tests; don't start the work.

**Task** — no automation trigger, just structured tracking:
- Title: `TASK - <one-line summary>`
- Labels: `task`
- Body: mirror `task.yml`'s fields (`Task Summary`, `Description`, `Owner`, `Priority` — `P0 - Critical` / `P1 - High` / `P2 - Medium` / `P3 - Low`, `Status` — `Backlog` / `In Progress` / `Blocked` / `Ready for Review` / `Done`, `Acceptance Criteria`, `Artifacts / Links`) as `### <label>` / answer pairs.

## Commenting as an approver

`authorize-deployment` only registers a comment if **both** of these hold:
- It's posted by the exact GitHub login configured in the repo's `RELEASE_APPROVER` or `QA_APPROVER` variable. `gh issue comment` posts as whichever account `gh auth status` shows — if that's not the configured approver, the comment is just a comment, nothing fires.
- The comment **leads with** one of the recognized keywords (case-insensitive; anything after the keyword is fine, but the keyword itself has to be at the start):
  - Release approve: `approved`; or `approve`, `ok`, `go ahead` as the whole comment
  - Release decline: `declined`, `rejected`, `reject`, `not approved`
  - QA approve: `qa approved`, `approved`, `qa ok`, `looks good`
  - QA decline: `qa declined`, `qa rejected`, `declined`, `rejected`, `reject`, `not approved` — a QA decline blocks the release (`declined` label) just like a release approver's

A later qualifying comment from the same approver overrides that approver's earlier one — a decline can be superseded by their own later approval once fixes land, and vice versa. With several release (or QA) approvers, a decline from any one of them stands until that same person approves: another approver's `approved` does not lift it. So if the release is already `declined`, don't approve as a different approver expecting it to clear — tell the user who declined.

**Before posting, check that the authenticated login actually matches the approver you're commenting as** — `gh auth status` (or `gh api user --jq .login`) against the `RELEASE_APPROVER`/`QA_APPROVER` value from the pre-flight check. If they don't match, say so and stop: the comment would still post, look successful, and do nothing — a silent no-op that's easy to miss without this check, since `gh issue comment` succeeds either way.

```
gh issue comment <number> --repo <owner>/<repo> --body "Approved, ship it"
```

## The rolling QA issue

By default (`DELIVERY_OS_AUTO_QA_MODE` unset or `rolling`), `auto-qa-request` keeps **one** open issue per repo, *QA REQUEST - Changes awaiting QA*, with labels `qa-request` + `delivery-ops-filed` + `qa-rollup`. It doesn't file a QA Request per change. Each direct push to `main` and each PR merged into `main` (recorded from the push, so fork PRs count too) adds a line under **Changes**: `- [ ] <title> (<short sha or #PR>) by @author — for #N`, with plain-English draft bullets indented below. Docs-only and `[skip qa-request]` changes add nothing. When none is open, the next change opens one.

- **Find it:** `gh issue list --repo <owner>/<repo> --label qa-rollup --state open`. Read its list with `--json body`. Each line ends in a hidden `<!-- delivery-os:origin=... -->` marker; leave those intact when editing, since they're how duplicates are prevented.
- **Approve or decline:** `qa-rollup-approval` acts only on the `QA_APPROVER` login, with the same login check as "Commenting as an approver" above. The comment must *start* with a phrase or emoji:
  - Approve: `qa approved`, `approved`, `qa ok`, `looks good`, `lgtm`, `all good`, `good to go`, `ship it` (anything may follow), or just `ok`, `approve`, `tested` or `passed` as the whole comment ("Tested!" counts; "Ok, I'll test tomorrow" doesn't), or ✅ 👍 ✔️. The approver ticking **Approved: all changes above have been tested** also approves. Approval ticks every line and closes the issue.
  - Decline: `not approved`, `declined`, `decline`, `rejected`, `reject`, `failed`, `changes needed`, `needs work`, `not ok`, `blocked`, or ❌ 👎 🚫. Declining keeps the issue open with QA Outcome *Fail*, and later fixes append to it.
  - Decline phrases are checked first. Each QA approver's latest verdict counts: a decline after approval reopens the issue. With several QA approvers a decline stands until *that same person* approves — another approver's approval is refused with a reply, so don't approve as a different QA approver expecting it to clear; say who declined. Emoji **reactions** don't count; the emoji must be in a comment. Anyone else's verdict comment gets a "only the QA approver can…" reply and is ignored, and a non-approver's box tick is reverted.
  - These are broader than the release gate's keywords above; don't mix the two up. `lgtm` approves the rolling issue but not a release.
- **Only approve or decline when the user asks you to, as the approver.** Approving tells the team the whole list was tested. Never do it on your own initiative, even if the changes look fine.
- **Plain English:** the indented bullets under a line are that change's draft summary. Offer to rewrite them from the diff per "Writing the What Changed changelog" below. Show the proposed text first, and edit only those bullets with `gh issue edit --body-file`, keeping the head line and its marker. There's no per-change review box in rolling mode; the approver's approval covers the list.
- **Status:** when asked what's awaiting QA, read the open rolling issue: how many lines, which are ticked, whether it was declined (QA Outcome *Fail*), and how long it has been open.

## Checking status

- **Latest comment(s):** `gh issue view <number> --repo <owner>/<repo> --comments`
- **Current labels:** `gh issue view <number> --repo <owner>/<repo> --json labels`
- **Sprint burn-down:** read the sprint (parent) issue's body — `gh issue view <sprint-number> --repo <owner>/<repo> --json body` — and look for the `## 🚦 Sprint Status` section `auto-close-sprint` maintains (progress %, time elapsed %, health emoji, burn-down bar). It only exists after at least one child issue has closed.

## Advancing a sprint

Closing a sprint task (child) issue is what actually moves the burn-down — creating the sprint only creates the children, nothing updates until they close:

```
gh issue close <number> --repo <owner>/<repo>
```

`auto-close-sprint` fires on close, re-reads every issue whose body contains `Parent Sprint: #<N>` (label-independent — see below), recomputes progress, and rewrites the sprint issue's `## 🚦 Sprint Status` section. At 100% it also closes the sprint issue itself and posts a completion comment. A task closed as *not planned* (`gh issue close <n> --reason "not planned"`) drops out of the count instead of counting as done, and reopening a task lowers the burn-down again and reopens the sprint if it had closed itself. Re-check the sprint issue's body afterward to see the update — it happens as a side effect of closing the child, not as a response visible on the child issue itself.

## Autonomous tracking (identify → file → update → close)

Beyond filing one issue on request, this skill can run a piece of work's whole lifecycle: notice it, classify it, file it, keep it in sync as work happens, and close it out. GitHub issues are the only source of truth — there is no local state, and nothing here persists across sessions except what's written back to the repo.

### Confirm only when unsure

Don't ask before every action — that defeats the point. Act, then say so in one line of the conversation ("Filed #23: TASK - ...", "Updated #17 to In Progress", "Closed #17 — acceptance criteria met"). Every GitHub-visible action gets that line, regardless of confidence, so nothing happens invisibly even when nothing was asked first.

Ask first only when something is genuinely ambiguous:
- Unclear whether this is actually a new item or an update to an existing open issue
- Unclear which category it is (Task vs. Bug vs. part of a Sprint)
- Unclear whether it's actually done (e.g. a PR opened but CI hasn't run, or the acceptance criteria are only partly met)

A clear-cut case — an obvious bug just reproduced, a PR that visibly closes an issue's acceptance criteria — doesn't need a question, just the confirmation line afterward.

### Tag what you file

Add the `delivery-ops-filed` label alongside the type label (`task`, `bug`, etc.) on anything created in this autonomous mode — same thing `auto-qa-request.yml` does on its own auto-filed issues. It's the only signal, otherwise, that an issue's content was generated rather than typed by a person; the alternative is a footer line buried in the body that nothing can search or filter on. **Don't** add it to an issue created on explicit request ("file a bug for this") — a human asked for that one and, usually, supplied its actual content, even if Claude did the typing.

### Classifying a candidate

- Bug reproduced or reported while working → **Bug Report**
- Scoped, actionable follow-up (including things deliberately deferred, like [Phaneroo/github-delivery-operating-system#12](https://github.com/Phaneroo/github-delivery-operating-system/issues/12)) → **Task**
- A new capability that needs requirements and sign-off before building → **Feature Request**
- A batch of related work with a start/end date → **Sprint** (see "Phases" below)
- Something that blocks a release or needs sign-off → **Production Release** / **QA Request** (rare mid-session; only when it's actually that, not just "important")

### Phases = Sprints, roadmap = one tracking issue

No new issue type needed — reuse what's already documented above:
- **A phase is a Sprint Planning issue.** Group Task issues under it exactly the way `sprint-child-creator` does: each child's body contains `Parent Sprint: #<N>`. This keeps the existing burn-down and auto-close automation working even though Claude, not a human, opened the children.
- **A roadmap is one persistent issue** that lists phases/sprints and their state. Title it `ROADMAP - <project/area>`. No labels or automation attach to it — Claude keeps its body current with `gh issue edit --body-file`, the same rewrite pattern `auto-close-sprint` uses for a sprint's `## 🚦 Sprint Status` section, just done by Claude on request or after a phase's state changes rather than by a workflow.

### Reconcile by querying, never by remembering

Don't rely on recalling an issue number from earlier in the conversation, and never assume it's still accurate after a gap. Before updating or closing something, requery — by keyword search, not just by label, since a filed issue may carry no label at all (labels like `task`/`bug` only exist once `Setup Labels` has been run for that repo; see the pre-flight check) or may be a Bug/Sprint-child/QA item instead of a Task:

```
gh issue list --repo <owner>/<repo> --state open --search "<keywords from the work>"
```

Narrow with `--label task` (or `bug`, `sprint-child`, `qa-request`) only once the category is known and the target repo actually has that label — don't assume `--label task` alone finds everything relevant. (Older repos may still use `sprint-active` instead of `sprint-child`; check `gh label list` first.)

This is also what makes picking work back up in a *new* session possible without any local memory — the issue list itself is the state.

### Keeping a Task issue in sync

The `### Status` field in the Task template body is the thing to keep current:
- `Backlog` → `In Progress` when work actually starts on it
- → `Ready for Review` when a PR opens against it
- → `Done` right before closing

To edit just that field: `gh issue view <number> --repo <owner>/<repo> --json body -q .body`, replace the line under `### Status` with the new value, then `gh issue edit <number> --repo <owner>/<repo> --body-file <file>`. Post a comment alongside any status change that isn't self-explanatory from the status alone (blocked and why, PR link, what shipped) — `gh issue comment <number> --repo <owner>/<repo> --body "<update>"`.

Close with `gh issue close <number> --repo <owner>/<repo> --comment "<summary of what was done>"` once the acceptance criteria are actually met — quote which ones, don't just say "done."

### Known limitation

This only tracks what happens while a Claude session is actively working — nothing reconciles state that changes in the background (a human merges a PR or closes an issue manually with no session running). That gap is tracked as its own deferred item rather than solved here: [Phaneroo/github-delivery-operating-system#12](https://github.com/Phaneroo/github-delivery-operating-system/issues/12). Mitigate it by always reconciling via `gh issue list` at the start of relevant work (see above) rather than trusting anything remembered from earlier.

## Turning a spec or feature into phases and tasks

Given an SRS/PRD, or just a plain-language feature description, break it into a real phase/task breakdown filed as actual issues — not a document, GitHub itself.

**Why this doesn't just lean on `sprint-child-creator`:** that automation (see "Sprint Planning" under "Creating issues") turns a Sprint issue's feature list into child issues automatically, but each child is bare — just a title and `Parent Sprint: #N`, nothing else (`.github/scripts/sprint-child-creator.js` only ever builds that one-line body). A spec implies real per-item detail — acceptance criteria, priority, sometimes an owner — that the auto-created children can't carry. So this recipe works *around* that automation for the actual task content, while still linking into it enough for burn-down tracking to work.

1. **Read the spec and decompose it.** Identify discrete requirements/features. Group them into phases by logical sequencing or dependency, not just document order — each phase becomes one Sprint.

2. **Show the full plan before creating anything.** All phases, each with its Sprint Goal and the requirements that become Task issues under it. This creates many issues at once — always confirm first here, regardless of the "confirm only when unsure" default elsewhere in autonomous tracking; the blast radius is too large to skip.

3. **Per phase, once confirmed:**
   - Create the Sprint Planning issue with the usual recipe (`SPRINT - <phase name>`, dates, goal). "Sprint Features (One Per Line)" is template-required, so it can't be left empty — put one line noting the real breakdown is in linked Task issues (e.g. `See linked Task issues for this phase's breakdown`). This means exactly one bare placeholder child gets auto-created.
   - File one full Task issue per requirement (the usual Task recipe — Owner, Priority, Acceptance Criteria drawn from the spec text; ask only when the spec genuinely doesn't specify something, like priority). Include `Parent Sprint: #<sprint-number>` in the body (e.g. under Artifacts / Links) — that exact phrase is what `auto-close-sprint` actually scans for (`.github/workflows/auto-close-sprint.yml` filters on body content only, **not** the `sprint-child` label, deliberately — see its own comment on why label-scoping was tried and reverted). Add the `sprint-child` label anyway, for consistency with how the sprint's own children are found (see "Finding things" below), but know it plays no role in the burn-down count.
   - Now that the real Task issues exist, close the one placeholder child: `gh issue close <N> --repo <owner>/<repo> --comment "Superseded by full Task issues for this phase — see #.., #.., #.."`, filling in the actual issue numbers just created. Otherwise the placeholder sits in the sprint's burn-down denominator as an item that can never represent real completed work, and the sprint can never legitimately reach 100%.

4. **Report back everything created**, grouped by phase — sprint issue number, task issue numbers, and the placeholder-close.

For a single small feature that doesn't warrant phase-level sequencing, skip the Sprint wrapper entirely — just file standalone Task issues (cross-referencing each other via "Related: #N" where relevant) using the normal Task recipe.

### Release roll-up

When a Production Release issue opens, `notify-release-approver` posts one comment starting with `<!-- delivery-os:release-rollup -->` that lists every QA Request filed since the previous authorized release (plus older ones still open, since their work hasn't shipped yet), with its What Changed notes, ✅/⚠️ review status and QA outcome, plus the merged **Could affect** areas. It's a best guess (by filing date, since Delivery OS doesn't track commit ranges), it's informational, and it never blocks authorization.

- **Refresh it** after changelogs get reviewed or rewritten: `gh workflow run notify-release-approver.yml --repo <owner>/<repo> -f release_issue=<N>`. This updates the existing comment in place and doesn't re-ping the approver. It's a real workflow run in their repo, so confirm first.
- **When asked about a release's status**, read the roll-up comment and lead with its ⚠️ items. Those are the changelogs a dev still needs to review. Offer to rewrite drafts per "Writing the What Changed changelog" below, then refresh.
- **If the roll-up looks wrong** (a change is missing, or something unrelated is listed), say so plainly rather than trusting it. The usual causes are a QA Request filed after the release issue was opened, one closed as not planned, one whose PR hasn't merged yet (listed as "not included"), or work that never got a QA Request.

### Writing the What Changed changelog

Every QA Request carries a **What Changed (plain English)** section so QA knows what to test without reading code. A developer confirms it by ticking the **Changelog Review** box. `auto-qa-request` can only seed a draft from commit subjects (marked `_Draft built from commit messages…_`); the real version is written here.

Write it from the actual diff (`gh pr diff <N>`, or `git show <sha>` / `git diff <before>..<after>` for a direct push), not from commit messages alone:
- **One bullet per change a user could notice.** Describe it as they would experience it: "The login page now remembers your email", not "Persist email in localStorage via useAuth hook".
- **No code jargon.** No file, function, library or variable names unless QA literally sees them on screen. Name screens, buttons, messages and flows instead.
- **Say what could break.** End with a `Could affect:` line naming nearby features worth a regression check (e.g. "signing out, switching accounts").
- **Include behind-the-scenes changes only if QA can observe them** (speed, error messages, emails sent). Refactors with no visible effect become one bullet: "Internal clean-up, no visible change expected."
- **Be honest about uncertainty.** If the diff doesn't make the user-facing effect clear, say so in the bullet and ask the dev to confirm, rather than guessing.

Rules:
- **Never tick the Changelog Review box yourself**, even if you wrote the changelog and are confident. The tick is the dev's sign-off that it's accurate; ticking it would defeat the review.
- When you find a QA Request whose section is still the auto-seeded draft, offer to rewrite it: show the proposed text first, then replace just that section with `gh issue edit --body-file`, keeping the draft note until a dev reviews it. It's someone else's issue body, so confirm before editing.
- When a dev asks you to write the changelog for their change, write it, then remind them to review and tick the box.

## Finding things

When there's no issue number in hand yet:
- **Production releases awaiting a decision:** `gh issue list --repo <owner>/<repo> --label production --state open`
- **Active sprints:** `gh issue list --repo <owner>/<repo> --label sprint --state open` (title contains `SPRINT -`)
- **Open QA requests:** `gh issue list --repo <owner>/<repo> --label qa-request --state open` (includes the rolling QA issue, if any — see "The rolling QA issue")
- **The rolling QA issue:** `gh issue list --repo <owner>/<repo> --label qa-rollup --state open`
- **QA requests waiting on dev changelog review:** `gh issue list --repo <owner>/<repo> --label qa-request --state open --search "\"- [ ] Dev reviewed\" in:body"`. If GitHub search ignores the brackets, list with `--json number,title,body` and keep bodies containing `- [ ] Dev reviewed`. Include these in any status check: QA shouldn't rely on a changelog nobody has confirmed.
- **A sprint's own children:** `gh issue list --repo <owner>/<repo> --label sprint-child --search "\"Parent Sprint: #<N>\" in:body"` — the exact-phrase quotes matter, otherwise the search matches "Parent", "Sprint", and the number as separate free-text terms instead of the literal phrase. On a repo installed before 1.5.0 (or one that hasn't run the `gh label edit` migration — see `docs/consumer-setup.md`), use `--label sprint-active` instead, or drop `--label` entirely and rely on the body search alone if you're not sure which name applies.
- **Everything auto-filed, by anything** — `gh issue list --repo <owner>/<repo> --label delivery-ops-filed` — both this skill's autonomous tracking and the `auto-qa-request` workflow tag what they create with this, so it's the one query that finds all of it regardless of type label.

## Cleanup sweep

Finds issues that are stale, orphaned, or inconsistent with the state Delivery OS automation implies — mitigates the "Known limitation" above (drift from things closed/merged outside a session) rather than solving it. Uses nothing but `gh issue list`/`gh issue edit`/`gh issue close` — no new tooling.

**Always confirm the full proposed list before touching anything.** This flips the "confirm only when unsure" default that governs the rest of autonomous tracking — everywhere else, a false negative (missing something) is the main risk; here, a false positive (closing or relabeling something a human is still deliberately tracking) is quietly destructive and hard to notice after the fact. Present findings grouped by check, with the issue number/title/why-it-was-flagged for each, and let the user pick which buckets to act on — don't offer a single "close everything" action.

What to check:
- **Orphaned placeholder sprint children** — bare children (title/body match `sprint-child-creator`'s one-line output, or the literal `See linked Task issues for this phase's breakdown` placeholder from the spec-breakdown recipe) still open after real Task issues clearly exist under the same `Parent Sprint: #N`.
- **Stale Tasks** — `Backlog`/`In Progress` with no comment or edit in a long time (`gh issue list --repo <owner>/<repo> --label task --state open --json number,title,updatedAt,body`, filter on `updatedAt`). Flag only — never auto-close these, since "no activity" usually means deprioritized, not dead.
- **Inconsistent sprint state** — a sprint issue whose `## 🚦 Sprint Status` shows 100% but is still open (auto-close should have fired and didn't), or a sprint that's closed while one of its children (searched via `Parent Sprint: #N`) is still open.
- **Demo/test debris** — open issues whose title matches obvious throwaway patterns (`demo`, `test`, `something to show`) left over from a walkthrough session, past the session that created them.
- **Silent approvals** — Production Release issues with `Deployment Authorized: No` and no approver comment in a long time — nobody ever acted on the notification.
- **Untouched QA Requests** — `qa-request` issues still `QA Outcome: Pending` with no comment or edit in a long time (`gh issue list --repo <owner>/<repo> --label qa-request --state open --json number,title,updatedAt,body`, filter on `updatedAt`). This is what closes the gap the `auto-qa-request` workflow can't on its own: that workflow guarantees a QA Request gets filed for every PR and every direct push to `main`, not that anyone actually tested it. Flag only, same reasoning as Stale Tasks — "still pending" usually means queued, not abandoned.
- **Unreviewed changelogs**: open per-change `qa-request` issues (not the `qa-rollup` rolling issue, which has no per-change review box) whose Changelog Review box is still unticked, especially ones still holding the auto-seeded `_Draft built from commit messages…_`. Flag these for the dev who made the change (the PR author, or the direct-push commit author). Offer to rewrite the draft in plain English per "Writing the What Changed changelog", but never tick the box and never close anything for this reason alone.
- **Rolling QA issue waiting too long:** the open `qa-rollup` issue, if it has been open a long time or has many lines, or was declined with no fixes appended since. Flag it for the QA approver. **Never propose closing it**: only the approver's verdict closes it. If more than one is open (a rare race the workflow normally folds together), propose moving the newer one's lines into the oldest and closing the newer as a duplicate.
- **Auto-filed leftovers** (the rolling QA issue's own footer is different, so it never matches here). After an upgrade to rolling mode (1.9.0+), this is where the old per-change filings get proposed for closing; `install --update` deliberately leaves them open. Open issues `auto-qa-request` filed (`gh issue list --repo <owner>/<repo> --label delivery-ops-filed --state open --json number,title,createdAt,body`, then keep only bodies ending in its `*Auto-filed by Delivery OS (no issue was linked…)*` or `*Auto-filed by Delivery OS — origin: …*` footer — the skill's own tracking uses the same label but not these footers) whose work is already on `main`: a direct-push origin, or a PR origin whose PR is merged (`gh pr view <N> --json state`). These are what a release authorization would close automatically, so they pile up in repos that never cut a Production Release, and in any repo from before auto-close existed. Unlike Stale Tasks, **propose closing** these (`gh issue close <N> --reason completed --comment "…"`), since the work already landed — but still grouped for confirmation, and skip any a person has commented on or edited beyond the auto-filed body, since that means someone's actively using it. Also flag filings whose PR was closed unmerged (propose `--reason "not planned"`) — the workflow closes these itself, so any still open predate that.
- **Roadmap drift** — the `ROADMAP -` issue's phase list vs. the live `gh issue list --label sprint` state (a phase marked in-progress that's actually closed, or a sprint that exists but isn't listed at all). This one gets *reconciled* (roadmap body rewritten to match reality) rather than closed.

Run this on request ("clean this up", "audit open issues") or when picking up a repo cold after a gap — not on every session automatically.

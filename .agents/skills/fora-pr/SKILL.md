---
name: fora-pr
description: Use whenever implementing a fora fix or feature through a GitHub PR, creating or updating a PR, responding to review feedback, or merging a reviewed PR. Covers intake and reproduction with gh, test-first development with bun:test, local gate checks and pre-existing failure triage, the privacy scan before commit/push/PR, English Conventional Commits, PR creation and CI watching, evidence-based review responses, and this repository's squash-merge convention. Also use when the user asks to create a PR, develop TDD-style, or address review comments (including Chinese phrasings such as 创建 PR, TDD 开发, 处理 review).
---

# fora-pr: test-first delivery to a merged PR

This skill captures how changes land in the fora repository: prove the bug with a
failing test first, keep each claim evidence-backed, and merge only with CI green.
Repository conventions in `AGENTS.md` (agent-first `--json`, English commit
messages, `bun run typecheck` and `bun test` before committing) always apply.

## Workflow

### 1. Intake and reproduce

- Read the issue or request with `gh issue view <n> --json title,body,comments`
  (add `--comments` when discussion exists). Treat the issue text as a starting
  point, not ground truth — verify its claims against the code.
- Locate the owning code and every call site (`grep` for the function) before
  designing a fix; in fora, one core helper usually feeds many adapters.
- Reproduce the current behavior with a small probe (e.g. `bun -e` calling the
  function on distilled real-world inputs) and record the output. Patterns from
  recorded fixtures in `src/adapters/*/fixtures/` are the best source of
  realistic edge cases.

### 2. Test-first development

- Add the new tests to the existing test file for the module, run them, and
  confirm they fail for the intended reason (red) before touching the
  implementation. A test that already passes is a characterization test — keep
  it, but do not count it as covering the bug.
- Drive the fix with the failing tests, then re-run until green. Prefer the
  smallest change that satisfies the tests and fits surrounding style; keep
  comments concise and in English.
- Cover boundaries the real data exhibits (nested markup, alternate quoting,
  case variation, empty/missing attributes, entity encoding), not hypothetically
  infinite inputs.

### 3. Local gates, with pre-existing failure triage

Run, in order:

```sh
bun run typecheck
bun test
```

If a test fails, classify it before reacting:

- **Caused by this change** — fix it.
- **Possibly pre-existing** — prove it: stash only your changed paths
  (`git stash push -- <paths>`), re-run the failing file on clean HEAD, then
  `git stash pop`. Compare with CI on the PR, which is the arbiter. Some tests
  fail only in specific local environments (e.g. proxy tests on this machine)
  while passing in CI.
- Never report a failing suite as passing, and never silently ignore a failure:
  state exactly what failed, the evidence it is pre-existing, and the CI result.

### 4. Privacy gate (mandatory before commit, push, and PR creation)

Load the `privacy-preflight` skill and run its scan over the staged diff, the
commit message, and the PR body. Replace any real LAN/private IP, internal
hostname, local path, username, or token-like value with neutral placeholders
(e.g. `example.com`, a documentation-range IP, `/path/to/data`). The scan must
return no hits before proceeding.

### 5. Branch, commit, and PR

- Work on a branch named `<type>/<scope>-<slug>` (e.g. `fix/html-images-links`);
  do not commit feature work directly on `main`.
- Commit with English Conventional Commits: `<type>(<scope>): <summary>`, with
  a body explaining why. Stage only the intended files and re-check
  `git status` before committing.
- Write the PR body to a temp file (not shell-escaped inline) and create the PR
  with `gh pr create --base main --title "<type>(<scope>): <summary>"
  --body-file <file>`. Include: problem, design decisions and trade-offs,
  test plan with actual results, and `Closes #<issue>` when applicable.
- Watch CI with `gh pr checks --watch`. On failure, read only the failed-step
  log (`gh run view <id> --log-failed`) and fix the root cause.

### 6. Responding to review: verify every claim with evidence

Reviewers can be wrong about facts (a concrete past case: a parent commit of
the branch was mistaken for a commit contained in the PR). Before acting on
any factual claim about the PR, check it:

```sh
.agents/skills/fora-pr/scripts/pr-summary.sh <pr-number>
```

The script prints the PR's base/head OIDs, the commits GitHub says are in the
PR, its files, and check status. To test whether a specific SHA is contained
in the PR, compare it against `baseRefOid` and use
`git merge-base --is-ancestor <sha> origin/main` — a commit that is an ancestor
of `main` is the base, not part of the PR's diff, no matter what a branch log
listing suggests.

Then:

- Fix cheap, valid nits test-first (same red/green loop) as a follow-up commit.
- Post a short PR comment summarizing what changed and the evidence for any
  correction, in English. Disagree politely and factually; silently complying
  with a wrong premise (e.g. splitting out a commit that was never in the PR)
  creates needless history churn.

### 7. Merge

- Merge only with an approving conclusion and green CI, using the repository
  convention: `gh pr merge <n> --squash --delete-branch`.
- Verify the linked issue auto-closed (`gh issue view <n> --json state`),
  fast-forward local `main`, and re-run the affected tests on the merged tree.

## Scripts

- `scripts/pr-summary.sh <pr-number>` — one-call evidence pack for review
  triage: base/head refs and OIDs, PR commits and files (per the GitHub API),
  mergeable state, and checks. Use it instead of hand-assembling several
  `gh`/`git` queries.

## Anti-patterns

- Editing version files, `CHANGELOG.md`, or the release manifest in a feature
  PR — release-please owns those (see the `fora-release` skill).
- Inventing values (hosts, URLs, timestamps) that the source data does not
  provide; the model contract forbids it (`SPEC.md`).
- Using CNB-specific skills (`cnb-code-commit` and friends) for this
  GitHub-hosted repository; delivery here is `gh` + git.
- Claiming tests pass based on a subset run when the full suite was requested,
  or hiding a pre-existing failure that the evidence has not classified.

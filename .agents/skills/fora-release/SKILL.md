---
name: fora-release
description: Use whenever releasing fora-cli — merging a release-please PR, publishing a new version (for example "release 0.3.3"), checking release or publish status, verifying a published npm/GitHub release, or retrying a failed npm publish or binary build. Covers version-source consistency checks, the squash-merge of the release PR, watching release-please create the fora-cli-vX.Y.Z tag and GitHub Release, the downstream npm publish and release-binary workflows, transient Sigstore transparency-log failures and their safe rerun conditions, and end-to-end post-release verification against the npm registry and GitHub assets.
---

# fora-release: publishing fora-cli with release-please

Releases in this repository are fully automated once the release PR merges.
Your job is to verify each link in the chain instead of assuming it worked —
every step below has failed in practice at least once.

## How the chain works

```text
merge release PR (squash) ──push to main──▶ release-please.yml
  └─▶ tag fora-cli-vX.Y.Z + GitHub Release
        ├─▶ publish.yml          npm publish --access public (trusted publishing)
        └─▶ release-binaries.yml build matrix + checksums + attestations → assets
```

Version sources that must agree: `.release-please-manifest.json`,
`package.json`, and `src/core/version.ts` (marked `x-release-please-version`).
Release-please owns all three plus `CHANGELOG.md` — never edit them by hand.

## Pre-merge checks

- Diff the release PR against `main` and confirm it touches only the three
  version files and `CHANGELOG.md`, with identical version strings everywhere.
- Confirm the changelog entries correspond to the commits merged since the
  previous release (compare with the previous tag, e.g.
  `git log fora-cli-v<prev>..origin/main --oneline`).
- Confirm CI is green on the release PR.

## Merge and watch the chain

1. Merge with the repository convention:
   `gh pr merge <n> --squash --delete-branch`, then fast-forward local `main`.
2. Watch the release-please run for the merge commit:
   `gh run watch <run-id> --exit-status`
   (`gh run list --workflow release-please.yml` to find it).
3. Confirm the tag and Release exist:
   `git ls-remote --tags origin fora-cli-v<version>` and
   `gh release view fora-cli-v<version>`.
4. Watch both downstream workflows (`Publish to npm`, `Release binaries`)
   to completion. Do not report the release done at tag creation.

## Failure triage: transparency-log errors are transient

Signature: the `Publish` step of `publish.yml` or the `Attest build
provenance` step of `release-binaries.yml` fails with
`TLOG_CREATE_ENTRY_ERROR` / `error creating tlog entry - (500) unexpected
result from transparency log`. This is a Sigstore/npm infrastructure outage,
not a code or workflow defect, and it typically hits both workflows at once.

Safe rerun procedure:

1. Read the failed-step log (`gh run view <id> --log-failed`) and confirm the
   error is the transparency-log 500 above. Any other error is a real failure —
   investigate it instead of rerunning.
2. **Prove the version was not published** before retrying: query the registry
   directly (the verify script below does this). The 500 happens before the
   publish completes, but verify rather than assume.
3. Rerun only the failed jobs: `gh run rerun <run-id> --failed`. Binary uploads
   use `--clobber`, so re-uploading already-uploaded assets is harmless.
4. Never publish manually from a workstation as a shortcut — that bypasses the
   provenance/trusted-publishing path the workflow exists to provide, and can
   collide with a later workflow publish.

## Verify completion (always, even on the happy path)

```sh
.agents/skills/fora-release/scripts/verify-release.sh <version> --wait-seconds 600
```

The script checks, and fails loudly unless all hold:

- the GitHub Release exists for tag `fora-cli-v<version>`;
- its assets exactly match the build matrix in
  `.github/workflows/release-binaries.yml` (each binary plus its `.sha256`);
- the latest `Publish to npm` and `Release binaries` runs concluded success;
- the npm registry reports the version under `latest`
  (full packument and per-version document via the registry REST API).

Notes the script encodes:

- npm CDN propagation lags: the full packument, the abbreviated metadata npm
  clients read, and per-version documents can disagree for several minutes
  after publish ("Your package is being processed…"). The script polls when
  given `--wait-seconds`; bypass local npm cache illusions by trusting the
  registry REST responses, and if needed download the tarball directly
  (`https://registry.npmjs.org/<pkg>/-/<pkg>-<version>.tgz`) and run it as the
  final arbiter.
- A green `Publish` step plus a registry 404 inside the first minutes is
  propagation lag, not a failed publish; a failed `Publish` step is never lag.

## Report

Summarize the merge commit, tag/Release URL, downstream workflow outcomes
(including any reruns and their root cause), npm `latest` version, and asset
completeness. If anything in the chain is still red, say explicitly which link
is pending or failed instead of declaring the release done.

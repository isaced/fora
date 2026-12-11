#!/usr/bin/env bash
# Summarize a PR's evidence pack in one call: base/head OIDs, the commits and
# files GitHub reports for the PR, and check status.
#
# Usage: pr-summary.sh <pr-number>
#
# Why: a branch's `git log` lists every ancestor, which makes base commits look
# like PR contents. The GitHub API's commit list is the authoritative answer to
# "what is in this PR"; `baseRefOid` identifies the base to diff claims against
# (e.g. `git merge-base --is-ancestor <sha> origin/main`).
set -u

pr="${1:-}"
if [ -z "$pr" ]; then
  echo "usage: pr-summary.sh <pr-number>" >&2
  exit 2
fi

gh pr view "$pr" --json number,title,state,baseRefName,headRefName,baseRefOid,headRefOid,mergeable,commits,files --jq '
  "PR #\(.number) \(.title)\n" +
  "state:      \(.state)  mergeable: \(.mergeable)\n" +
  "base:       \(.baseRefName) (\(.baseRefOid[0:7]))\n" +
  "head:       \(.headRefName) (\(.headRefOid[0:7]))\n" +
  "commits (\(.commits | length), per GitHub API):\n" +
  ([.commits[] | "  \(.oid[0:7])  \(.messageHeadline)"] | join("\n")) + "\n" +
  "files (\(.files | length)):\n" +
  ([.files[] | "  \(.path)"] | join("\n")) + "\n" +
  "ancestry hint: a commit is in this PR only if it appears in the list above;\n" +
  "the parent of the first listed commit should be baseRefOid."
'
echo "checks:"
gh pr checks "$pr" 2>&1 | sed 's/^/  /'

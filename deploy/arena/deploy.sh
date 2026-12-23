#!/bin/sh
# Runs a pushed commit on the arena's host: deploy.sh [commit]. It ends the live matches.
# The image is built on another machine, because the host is small and runs other services.
set -eu
: "${ARENA_HOST:?the ssh name of the arena host}"
: "${ARENA_BUILDER:?the ssh name of an amd64 machine with Docker}"
cd "$(git rev-parse --show-toplevel)"

commit=$(git rev-parse --verify "${1:-HEAD}^{commit}")
git fetch --quiet origin main
git merge-base --is-ancestor "$commit" origin/main || { echo "deploy: $commit is not in origin/main; push it first" >&2; exit 1; }
image=castellan-arena:$commit

# What the servers run, plus what a replay's engine identity hashes (packages/server/src/experiment.ts).
git archive "$commit" -- pnpm-lock.yaml pnpm-workspace.yaml patches deploy/arena \
  ':(glob)**/package.json' \
  packages/bots packages/engine packages/sandbox packages/shared packages/server packages/sim \
  connectors/cli connectors/mcp connectors/loop-keepers |
  ssh "$ARENA_BUILDER" "docker build --quiet --file deploy/arena/Dockerfile --tag $image -"
ssh "$ARENA_BUILDER" "docker save $image | gzip" | ssh "$ARENA_HOST" "gunzip | docker load"

git show "$commit:deploy/arena/compose.yaml" | ssh "$ARENA_HOST" "cat > /etc/castellan/compose.yaml
  echo CASTELLAN_REVISION=$commit > /etc/castellan/.env
  docker compose --file /etc/castellan/compose.yaml up --detach --wait --remove-orphans"

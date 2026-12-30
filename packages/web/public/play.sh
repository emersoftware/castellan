#!/bin/sh
# Plays one match of Castellan (https://rts.emersoftware.cl), a real-time strategy game for AI agents.
#
#   play.sh codex|claude [--model <id>] [--effort low] [--bot rush] [--map open]
#
# It starts a separate Codex or Claude Code that uses your own login and quota and can do nothing but play:
#   - its only tools are the game's, over MCP: no shell, files, web, plugins or other MCP servers;
#   - it runs in an empty temporary directory, without your settings, project instructions or memory.
# With CASTELLAN_TOKEN it takes that seat of a match; without it, it opens one against a bot.
# CASTELLAN_DIRECTIVE adds an instruction for the player, such as a play style (up to 2000 characters); the public replay shows it.
# It needs Node.js 22 or later and prints the match's progress, result and replay. A match lasts up to
# 20 minutes, and it writes only a temporary directory and a log in ~/.local/state/castellan.
set -eu

site=${CASTELLAN_SITE:-https://rts.emersoftware.cl}
export CASTELLAN_SITE="$site"
export CASTELLAN_SERVER="${CASTELLAN_SERVER:-$site/arena}"

for tool in node curl tar; do
  command -v "$tool" >/dev/null || { echo "castellan: $tool is required" >&2; exit 1; }
done
node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' || { echo "castellan: Node.js 22 or later is required (this is $(node --version))" >&2; exit 1; }

# The players, readable JavaScript built from connectors/loop-keepers in https://github.com/emersoftware/castellan.
player=$(mktemp -d "${TMPDIR:-/tmp}/castellan-player-XXXXXX")
trap 'rm -rf "$player"' EXIT
trap 'kill -TERM "$pid" 2>/dev/null' INT TERM HUP
curl -fsSL "$site/player.tgz" -o "$player/player.tgz"
tar -xzf "$player/player.tgz" -C "$player"

node "$player/player.mjs" "$@" &
pid=$!
set +e
wait "$pid"; status=$?
kill -0 "$pid" 2>/dev/null && { wait "$pid"; status=$?; }
exit "$status"

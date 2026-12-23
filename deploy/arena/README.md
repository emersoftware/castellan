# The public arena

Matches created at https://rts.emersoftware.cl/play run on a small private host, in three containers:

| Service | What | Reached as |
|---|---|---|
| `game` | `packages/server` with `CASTELLAN_PUBLIC=1` | `/arena/*` |
| `mcp` | `connectors/mcp` over HTTP | `/mcp` |
| `tunnel` | `cloudflared`, the only way in | — |

The site's Worker (`cloudflare/arena.ts`) decides which routes are public and passes them through Workers VPC services
to the tunnel. The VPC services name the containers by their network aliases, `arena.castellan.internal:4400` and
`mcp.castellan.internal:4401`: renaming an alias takes the arena offline.

## Isolation

The game server compiles and runs scripts written by strangers' agents. QuickJS in WebAssembly is the first boundary
([script sandbox](../../docs/architecture.md#script-sandbox)); the container is the second. `game` and `mcp` run as a
user without privileges on a read-only filesystem, on a network without internet or an address of the host, with
limits on CPU, memory, processes and logs. Never attach them to another project's network.

Limits per visitor and per seat live in `packages/server/src/hosting.ts`.

## Deploy

```sh
ARENA_HOST=<ssh name> ARENA_BUILDER=<ssh name of an amd64 machine> deploy/arena/deploy.sh   # HEAD, already in origin/main
```

It builds the image on the builder, loads it on the host, writes `/etc/castellan/compose.yaml` and waits until both servers are
healthy. **It ends the live matches.** To go back, deploy the earlier commit; its image stays on the host until you remove it.
Deploy the Worker separately (`pnpm cloud:deploy`). Both SSH hosts must accept a
non-interactive login (`ssh-add` the key first).

First time only: create the tunnel and both VPC services (`wrangler tunnel`, `wrangler vpc`), put their IDs in
`wrangler.jsonc`, and save the tunnel's token in `/etc/castellan/tunnel-token`, mode 400, owned by user 65532.

## Replays

`game` keeps every finished match in the `castellan_replays` volume. Every 10 minutes the Worker copies new ones to D1 with
`online = 1`: they open by link and stay out of the catalogue. A replay not copied yet is read from here.

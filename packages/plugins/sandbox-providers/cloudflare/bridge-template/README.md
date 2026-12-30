# Cloudflare Sandbox Bridge Template

This Worker is the operator-facing bridge used by `@paperclipai/plugin-cloudflare-sandbox`.

It exposes a small authenticated JSON API under `/api/paperclip-sandbox/v1` and translates Paperclip lease and command requests into Cloudflare Container commands and Sandbox SDK file operations.

## What it does

- health and probe
- acquire, resume, release, and destroy leases
- execute commands in a sandbox session
- clean up timed-out sessions so Paperclip does not inherit wedged background processes

## Upgrading an existing bridge

Sandbox SDK 1 uses a [different scheduling policy](https://developers.cloudflare.com/sandbox/sdk/migrate/). **Changing the policy on an existing Durable Object class is irreversible.** This template uses a separate Worker, `paperclip-cloudflare-sandbox-bridge-v2`, and a separate container application to keep the old bridge available. Preserve those distinct names and provision a separate secret. Before switching traffic, test a probe, acquire, exec, resume, and release in staging. Drain old leases through the old bridge first. Existing workspaces do not transfer to the new Worker.

**Set a concurrency limit before migrating.** The new [scheduling policy](https://developers.cloudflare.com/containers/configuration/scheduling-policy/) drops the old `max_instances: 10` control. Cloudflare applies [account-wide quotas](https://developers.cloudflare.com/containers/platform/limits/#account-limits), which can allow many more instances. To preserve the current cost ceiling, enforce at most ten active containers across all callers of the bridge, including probes and idle reusable leases. Enforce that limit in the caller or a shared admission controller before giving it production traffic. Review account quotas and budget alerts as a second safeguard.

Each container retains the original `standard-2` size and outbound internet access. Only trusted clients should receive the bridge token.

## Prerequisites

1. Cloudflare account with Sandbox / Containers access
2. `wrangler` configured for that account
3. Docker running locally for `wrangler deploy`
4. A bridge auth token set as a Worker secret:

```bash
npx wrangler secret put BRIDGE_AUTH_TOKEN
```

## Local development

```bash
cd bridge-template
pnpm install --ignore-workspace --no-lockfile
pnpm test
pnpm typecheck
pnpm dev
```

## Deploy

```bash
pnpm run deploy
```

After deploy, configure Paperclip with:

- `bridgeBaseUrl`: your Worker URL
- `bridgeAuthToken`: the same bearer token value stored in `BRIDGE_AUTH_TOKEN`

## Notes

- `reuseLease: true` should only be used together with `keepAlive: true`
- `.workers.dev` is fine for bridge HTTP traffic, but preview/wildcard host flows are intentionally out of scope here
- Update the exact `@cloudflare/sandbox` dependency and Dockerfile donor image together. SDK 1 runs the copied `sandbox-shim` helper inside the Node image.
- Each command runs in a fresh login shell. Named sessions serialize commands that share a session ID. Files persist for the life of the container. Pass the working directory and environment on every command.
- Without `keepAlive`, use a `sleepAfter` duration between `1ms` and `6h`, such as `10m`. With `keepAlive`, a Durable Object alarm refreshes the inactivity timeout until the lease is destroyed. Release reusable leases explicitly when finished to avoid ongoing charges.

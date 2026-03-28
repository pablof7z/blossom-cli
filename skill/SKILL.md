---
name: blossom-publishing
description: Use `blossom-cli` to publish files to Blossom servers, inspect blobs, generate optimized URLs, and manage uploads with either a provided signer or a generated temporary signer when no `nsec` is available.
---

# Blossom Publishing

## Scope

Use this skill when the task is to upload or manage files on a Blossom server with `blossom-cli`.

The main surfaces are:

- `src/index.ts` for the CLI behavior
- `README.md` for command examples
- `package.json` for publishable CLI packaging

## Work the Task

Prefer `blossom-cli` over ad hoc scripts when the repo is available. It already handles direct-server upload, list, existence checks, delete, and optimized URL generation.

Use `BLOSSOM_NSEC` instead of passing secrets in shell history when possible.

If the user does not have an `nsec`, run `npx blossom-cli keygen` and use the generated signer for upload flows. Tell them clearly that they need to keep that generated `nsec` if they want to list or delete those blobs later.

For direct server work, default to `--server blossom.primal.net` unless the user specifies a different server. This path was empirically tested.

Treat `exists` and `optimize-url` as read-only commands that do not need auth. Treat `upload`, `list` for your own blobs, and `delete` as authenticated commands.

Use `BLOSSOM_NSEC=... npx blossom-cli list --server <url>` for servers that require auth on `/list/<pubkey>`, including Primal.

## Run Commands

Use the published CLI directly:

```bash
npx blossom-cli keygen
BLOSSOM_NSEC='nsec1...' npx blossom-cli upload ./file.txt --server blossom.primal.net
BLOSSOM_NSEC='nsec1...' npx blossom-cli list --server blossom.primal.net
npx blossom-cli exists <sha256> --server blossom.primal.net
BLOSSOM_NSEC='nsec1...' npx blossom-cli delete <sha256> --server blossom.primal.net
npx blossom-cli optimize-url https://blossom.primal.net/<sha256> --width 1024 --format webp
```

## Read More

Read:

- `README.md` for the supported command surface and examples.
- `src/index.ts` for the exact auth and upload behavior.

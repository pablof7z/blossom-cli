---
name: blossom-publishing
description: Use `blossom-cli` to publish files to Blossom servers, inspect blobs, generate optimized URLs, and manage uploads with either a provided signer or a generated temporary signer when no `nsec` is available.
---

# Blossom Publishing

## Scope

Use this skill when the task is to upload or manage files on a Blossom server with the repo's `blossom-cli` package.

The main surfaces are:

- `src/index.ts` for the CLI behavior
- `README.md` for command examples
- `package.json` for publishable CLI packaging

## Work the Task

Prefer `blossom-cli` over ad hoc scripts when the repo is available. It already handles direct-server upload, list, existence checks, delete, and optimized URL generation.

Use `BLOSSOM_NSEC` instead of passing secrets in shell history when possible.

If the user does not have an `nsec`, run `blossom-cli keygen` and use the generated signer for upload flows. Tell them clearly that they need to keep that generated `nsec` if they want to list or delete those blobs later.

For direct server work, default to `--server blossom.primal.net` unless the user specifies a different server. This path was empirically tested.

Treat `exists` and `optimize-url` as read-only commands that do not need auth. Treat `upload`, `list` for your own blobs, and `delete` as authenticated commands.

Use `list --server <url> --nsec <...>` or `BLOSSOM_NSEC=... blossom-cli list --server <url>` for servers that require auth on `/list/<pubkey>`, including Primal.

Remember that the CLI is packaged for plain `node`/`npx`, so if you change build tooling, verify the packed tarball with `npm exec --package ./blossom-cli-<version>.tgz -- blossom-cli help`.

## Run Commands

Use:

```bash
npm install
npm run build
node dist/index.cjs help
npm pack
```

For real-server smoke tests:

```bash
npx blossom-cli keygen
BLOSSOM_NSEC='nsec1...' node dist/index.cjs upload ./file.txt --server blossom.primal.net
BLOSSOM_NSEC='nsec1...' node dist/index.cjs list --server blossom.primal.net
node dist/index.cjs exists <sha256> --server blossom.primal.net
BLOSSOM_NSEC='nsec1...' node dist/index.cjs delete <sha256> --server blossom.primal.net
```

## Read More

Read:

- `README.md` for the supported command surface and examples.
- `src/index.ts` for the exact auth and upload behavior.

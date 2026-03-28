import { readFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import NDK, { NDKEvent, NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import { NDKBlossom, defaultSHA256Calculator } from "@nostr-dev-kit/blossom";

type ParsedArgs = {
    command?: string;
    positionals: string[];
    flags: Map<string, string | true>;
};

type CommandHandler = (args: ParsedArgs) => Promise<void>;

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY = 500;

const HELP_TEXT = `blossom-cli

Usage:
  blossom-cli keygen
  blossom-cli upload <file> --server <url> --nsec <nsec|hex> [--type <mime>]
  blossom-cli list --server <url> (--pubkey <hex> | --npub <npub> | --nsec <nsec|hex>)
  blossom-cli exists <hash> --server <url>
  blossom-cli delete <hash> --server <url> --nsec <nsec|hex>
  blossom-cli optimize-url <url> [--width <n>] [--height <n>] [--format <fmt>] [--quality <n>] [--fit <mode>]
  blossom-cli whoami --nsec <nsec|hex>
  blossom-cli help

Notes:
  - Commands default server URLs to https:// when omitted.
  - Upload and delete require a signer. Pass --nsec or set BLOSSOM_NSEC.
  - If you do not have an nsec yet, run "blossom-cli keygen" and use the generated nsec.
  - This CLI is designed for direct Blossom server operations. It does not require relays for upload/list/delete/exists.
`;

const commandHandlers: Record<string, CommandHandler> = {
    help: async () => {
        printHelp(0);
    },
    keygen: handleKeygen,
    upload: handleUpload,
    list: handleList,
    exists: handleExists,
    delete: handleDelete,
    "optimize-url": handleOptimizeUrl,
    whoami: handleWhoAmI,
};

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const command = args.command ?? "help";
    const handler = commandHandlers[command];

    if (!handler) {
        fail(`Unknown command: ${command}`);
    }

    await handler(args);
}

function parseArgs(argv: string[]): ParsedArgs {
    const flags = new Map<string, string | true>();
    const positionals: string[] = [];

    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token.startsWith("--")) {
            const [rawKey, rawValue] = token.slice(2).split("=", 2);
            if (rawValue !== undefined) {
                flags.set(rawKey, rawValue);
                continue;
            }

            const next = argv[i + 1];
            if (next && !next.startsWith("--")) {
                flags.set(rawKey, next);
                i++;
            } else {
                flags.set(rawKey, true);
            }
            continue;
        }

        positionals.push(token);
    }

    return {
        command: positionals.shift(),
        positionals,
        flags,
    };
}

async function handleKeygen() {
    const signer = NDKPrivateKeySigner.generate();
    const user = await signer.user();

    printJson({
        ok: true,
        nsec: signer.nsec,
        npub: signer.npub,
        pubkey: user.pubkey,
        note: "Store this nsec if you want to list or delete blobs uploaded with it later.",
    });
}

async function handleUpload(args: ParsedArgs) {
    const filePath = args.positionals[0];
    if (!filePath) fail("upload requires a file path");

    const server = requiredStringFlag(args, "server");
    const { ndk } = createNDKWithSigner(args);

    const blossom = new NDKBlossom(ndk, ndk.signer);
    blossom.setSHA256Calculator(defaultSHA256Calculator);

    const file = await readLocalFileAsWebFile(filePath, optionalStringFlag(args, "type"));
    const result = await blossom.upload(file, {
        server,
        sha256Calculator: defaultSHA256Calculator,
        signer: ndk.signer,
        maxRetries: DEFAULT_MAX_RETRIES,
        retryDelay: DEFAULT_RETRY_DELAY,
    });

    printJson({
        ok: true,
        action: "upload",
        server,
        file: resolve(filePath),
        result,
    });
}

async function handleList(args: ParsedArgs) {
    const server = requiredStringFlag(args, "server");
    const ndk = new NDK();
    const pubkey = await resolvePubkey(args, ndk);
    const signer = optionalSigner(args, ndk);

    const url = `${normalizeServerUrl(server)}/list/${pubkey}`;
    const requestOptions =
        signer && signer.pubkey === pubkey
            ? await createAuthenticatedRequest(ndk, "list", {
                  content: `List blobs for ${pubkey}`,
              })
            : {};

    const response = await fetch(url, requestOptions);
    if (!response.ok) {
        const body = await safeText(response);
        fail(`List request failed with ${response.status} ${response.statusText}${body ? `: ${body}` : ""}`);
    }

    const blobs = await response.json();
    printJson({
        ok: true,
        action: "list",
        server: normalizeServerUrl(server),
        pubkey,
        blobs,
    });
}

async function handleExists(args: ParsedArgs) {
    const hash = requiredPositional(args, 0, "exists requires a sha256 hash");
    const server = requiredStringFlag(args, "server");

    const blossom = new NDKBlossom(new NDK());
    const exists = await blossom.checkServerForBlob(server, hash);

    printJson({
        ok: true,
        action: "exists",
        server: normalizeServerUrl(server),
        hash,
        exists,
    });
}

async function handleDelete(args: ParsedArgs) {
    const hash = requiredPositional(args, 0, "delete requires a sha256 hash");
    const server = requiredStringFlag(args, "server");
    const { ndk } = createNDKWithSigner(args);

    const response = await fetch(`${normalizeServerUrl(server)}/${hash}`, {
        ...(await createAuthenticatedRequest(ndk, "delete", {
            sha256: hash,
            content: `Delete blob ${hash}`,
            method: "DELETE",
        })),
    });

    if (!response.ok) {
        const body = await safeText(response);
        fail(`Delete failed with ${response.status} ${response.statusText}${body ? `: ${body}` : ""}`);
    }

    printJson({
        ok: true,
        action: "delete",
        server: normalizeServerUrl(server),
        hash,
    });
}

async function handleOptimizeUrl(args: ParsedArgs) {
    const url = requiredPositional(args, 0, "optimize-url requires a blob url");
    const blossom = new NDKBlossom(new NDK());

    const optimizedUrl = await blossom.getOptimizedUrl(url, {
        width: optionalNumberFlag(args, "width"),
        height: optionalNumberFlag(args, "height"),
        format: optionalStringFlag(args, "format"),
        quality: optionalNumberFlag(args, "quality"),
        fit: optionalFitFlag(args, "fit"),
    });

    printJson({
        ok: true,
        action: "optimize-url",
        url,
        optimizedUrl,
    });
}

async function handleWhoAmI(args: ParsedArgs) {
    const { signer } = createNDKWithSigner(args);
    const user = await signer.user();

    printJson({
        ok: true,
        pubkey: user.pubkey,
        npub: signer.npub,
    });
}

function createNDKWithSigner(args: ParsedArgs): { ndk: NDK; signer: NDKPrivateKeySigner } {
    const nsecOrHex = optionalStringFlag(args, "nsec") ?? process.env.BLOSSOM_NSEC;
    if (!nsecOrHex) {
        fail("A signer is required. Pass --nsec <nsec|hex> or set BLOSSOM_NSEC. If you have none, run `blossom-cli keygen`.");
    }

    const ndk = new NDK();
    const signer = new NDKPrivateKeySigner(nsecOrHex, ndk);
    ndk.signer = signer;
    return { ndk, signer };
}

function optionalSigner(args: ParsedArgs, ndk: NDK): NDKPrivateKeySigner | undefined {
    const nsecOrHex = optionalStringFlag(args, "nsec") ?? process.env.BLOSSOM_NSEC;
    if (!nsecOrHex) return undefined;

    const signer = new NDKPrivateKeySigner(nsecOrHex, ndk);
    ndk.signer = signer;
    return signer;
}

async function resolvePubkey(args: ParsedArgs, ndk: NDK): Promise<string> {
    const pubkey = optionalStringFlag(args, "pubkey");
    if (pubkey) return pubkey;

    const npub = optionalStringFlag(args, "npub");
    if (npub) return ndk.getUser({ npub }).pubkey;

    const nsec = optionalStringFlag(args, "nsec") ?? process.env.BLOSSOM_NSEC;
    if (nsec) return new NDKPrivateKeySigner(nsec, ndk).pubkey;

    fail("list requires --pubkey, --npub, or --nsec");
}

async function readLocalFileAsWebFile(filePath: string, explicitType?: string): Promise<File> {
    const absolutePath = resolve(filePath);
    const contents = await readFile(absolutePath);
    const name = basename(absolutePath);
    const type = explicitType ?? inferMimeType(name);
    return new File([contents], name, { type });
}

async function createAuthenticatedRequest(
    ndk: NDK,
    action: "upload" | "delete" | "list" | "get",
    options: {
        sha256?: string;
        content: string;
        method?: string;
    },
): Promise<RequestInit> {
    const authEvent = new NDKEvent(ndk);
    authEvent.kind = 24242;
    authEvent.created_at = Math.floor(Date.now() / 1000);
    authEvent.content = options.content;
    authEvent.tags = [["t", action], ["expiration", String(Math.floor(Date.now() / 1000) + 3600)]];

    if (options.sha256) {
        authEvent.tags.push(["x", options.sha256]);
    }

    await authEvent.sign(ndk.signer);
    const serialized = Buffer.from(JSON.stringify(authEvent.rawEvent()), "utf8").toString("base64");

    return {
        method: options.method,
        headers: {
            Authorization: `Nostr ${serialized}`,
        },
    };
}

function normalizeServerUrl(rawServer: string): string {
    const trimmed = rawServer.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        return trimmed.replace(/\/+$/, "");
    }
    return `https://${trimmed.replace(/\/+$/, "")}`;
}

function inferMimeType(fileName: string): string {
    switch (extname(fileName).toLowerCase()) {
        case ".txt":
            return "text/plain";
        case ".json":
            return "application/json";
        case ".jpg":
        case ".jpeg":
            return "image/jpeg";
        case ".png":
            return "image/png";
        case ".gif":
            return "image/gif";
        case ".webp":
            return "image/webp";
        case ".svg":
            return "image/svg+xml";
        case ".mp4":
            return "video/mp4";
        case ".pdf":
            return "application/pdf";
        default:
            return "application/octet-stream";
    }
}

function requiredPositional(args: ParsedArgs, index: number, message: string): string {
    const value = args.positionals[index];
    if (!value) fail(message);
    return value;
}

function requiredStringFlag(args: ParsedArgs, name: string): string {
    const value = optionalStringFlag(args, name);
    if (!value) fail(`Missing required flag --${name}`);
    return normalizeServerFlag(name, value);
}

function optionalStringFlag(args: ParsedArgs, name: string): string | undefined {
    const value = args.flags.get(name);
    return typeof value === "string" ? value : undefined;
}

function optionalNumberFlag(args: ParsedArgs, name: string): number | undefined {
    const value = optionalStringFlag(args, name);
    if (!value) return undefined;
    const parsed = Number(value);
    if (Number.isNaN(parsed)) fail(`--${name} must be a number`);
    return parsed;
}

function optionalFitFlag(args: ParsedArgs, name: string): "contain" | "cover" | "fill" | "inside" | "outside" | undefined {
    const value = optionalStringFlag(args, name);
    if (!value) return undefined;
    if (value === "contain" || value === "cover" || value === "fill" || value === "inside" || value === "outside") {
        return value;
    }
    fail(`--${name} must be one of contain, cover, fill, inside, outside`);
}

function normalizeServerFlag(name: string, value: string): string {
    if (name === "server") {
        return normalizeServerUrl(value);
    }
    return value;
}

async function safeText(response: Response): Promise<string> {
    try {
        return await response.text();
    } catch {
        return "";
    }
}

function printJson(value: unknown) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp(exitCode: number): never {
    process.stdout.write(`${HELP_TEXT}\n`);
    process.exit(exitCode);
}

function fail(message: string): never {
    process.stderr.write(`${message}\n\n${HELP_TEXT}\n`);
    process.exit(1);
}

main().catch((error) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
});

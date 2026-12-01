import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const IDENTITY_VERSION = "burr-repository:v1";

interface NormalizedRemote {
  authority: string;
  path: string;
}

async function gitOutput(root: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["-C", root, ...args], {
    timeout: 1500,
    windowsHide: true,
  });
  return stdout.trim();
}

function normalizeHostname(value: string): string | undefined {
  let hostname = value.trim().toLowerCase();
  if (hostname.startsWith("[") && hostname.endsWith("]"))
    hostname = hostname.slice(1, -1);
  hostname = hostname.replace(/\.$/, "");
  if (!hostname) return undefined;
  return hostname.includes(":") ? `[${hostname}]` : hostname;
}

function normalizePort(protocol: string, port: string): string {
  const defaults: Record<string, string> = {
    "git:": "9418",
    "http:": "80",
    "https:": "443",
    "ssh:": "22",
  };
  return port && defaults[protocol.toLowerCase()] !== port ? `:${port}` : "";
}

function normalizeRemotePath(value: string): string | undefined {
  let path: string;
  try {
    path = decodeURI(value).normalize("NFC");
  } catch {
    return undefined;
  }
  path = path.replace(/^\/+|\/+$/g, "");
  if (path.endsWith(".git")) path = path.slice(0, -4);
  return path || undefined;
}

function normalizeRemote(value: string): NormalizedRemote | undefined {
  const remote = value.trim();
  if (!remote) return undefined;

  if (remote.includes("://")) {
    try {
      const url = new URL(remote);
      const hostname = normalizeHostname(url.hostname);
      const path = normalizeRemotePath(url.pathname);
      if (!hostname || !path) return undefined;
      return {
        authority: `${hostname}${normalizePort(url.protocol, url.port)}`,
        path,
      };
    } catch {
      return undefined;
    }
  }

  // Local drive paths and remote-helper syntax do not provide a trustworthy
  // network authority. They are handled using the Git common directory below.
  if (/^[a-z]:[\\/]/i.test(remote) || /^[^/:\s]+::/.test(remote))
    return undefined;
  const scp = remote.match(
    /^(?:[^@/:\s]+@)?(\[[^\]\s]+\]|[^/:\s]+):(.+)$/,
  );
  if (!scp) return undefined;
  const hostname = normalizeHostname(scp[1]!);
  const path = normalizeRemotePath(scp[2]!);
  return hostname && path ? { authority: hostname, path } : undefined;
}

function identity(kind: "remote" | "local", value: string): string {
  const digest = createHash("sha256")
    .update(`${IDENTITY_VERSION}\0${kind}\0${value}`)
    .digest("hex");
  return `${IDENTITY_VERSION}:${kind}:${digest}`;
}

/**
 * Returns a collision-resistant repository scope, or undefined when the root
 * cannot be tied to either a network authority or a canonical Git repository.
 */
export async function repositoryIdentity(
  root: string,
): Promise<string | undefined> {
  try {
    const remote = normalizeRemote(
      await gitOutput(root, ["config", "--get", "remote.origin.url"]),
    );
    if (remote)
      return identity("remote", `${remote.authority}\0${remote.path}`);
  } catch {
    // A missing origin uses the repository's local Git identity below.
  }

  // Unsupported origins also use the canonical common-directory identity.
  try {
    const commonDirectory = await gitOutput(root, [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]);
    if (!commonDirectory) return undefined;
    const absoluteDirectory = isAbsolute(commonDirectory)
      ? commonDirectory
      : resolve(root, commonDirectory);
    return identity("local", await realpath(absoluteDirectory));
  } catch {
    return undefined;
  }
}

import { describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { dispatchCodexHook } from "../../src/codex/adapter.js";
import { mergeCodexHooks } from "../../src/shared/codex.js";
import { getSessionActions } from "../../src/runtime/action-ledger.js";
import { withTempDir } from "../helpers.js";
import { runGlobal } from "../../src/cli/global.js";
import { promoteCandidate } from "../../src/learning/consolidator.js";
import { repositoryIdentity } from "../../src/shared/repository-identity.js";

const exec = promisify(execFile);

async function git(root: string, ...args: string[]): Promise<void> {
  await exec("git", ["-C", root, ...args], {
    timeout: 5000,
    windowsHide: true,
  });
}

describe("native Codex hook adapter", () => {
  it("honors project off mode when Codex starts in a subdirectory", async () => {
    await withTempDir(async (root) => {
      await mkdir(join(root, ".burr"));
      await mkdir(join(root, "child"));
      await writeFile(join(root, ".burr", "config.json"), '{"mode":"off"}');
      expect(
        await dispatchCodexHook(
          {
            session_id: "nested-off",
            cwd: join(root, "child"),
            hook_event_name: "SessionStart",
          },
          { home: root },
        ),
      ).toEqual({});
      expect(
        await readFile(join(root, ".burr", "metrics", "events.jsonl")).catch(
          () => null,
        ),
      ).toBeNull();
    });
  });
  it("registers in a custom Codex home", async () => {
    await withTempDir(async (root) => {
      await runGlobal({ home: root, codexHome: join(root, "custom-codex") });
      expect(
        JSON.parse(
          await readFile(join(root, "custom-codex", "hooks.json"), "utf8"),
        ).hooks.PreToolUse,
      ).toHaveLength(1);
      expect(
        await readFile(join(root, ".codex", "hooks.json")).catch(() => null),
      ).toBeNull();
    });
  });
  it("injects repository memory into a native session", async () => {
    await withTempDir(async (root) => {
      await git(root, "init", "--quiet");
      const repository = await repositoryIdentity(root);
      expect(repository).toBeDefined();
      await promoteCandidate(
        {
          id: "scope-test",
          type: "repository-rule",
          statement: "Use the synthetic targeted check for this repository.",
          scope: { level: "repository", repository: repository! },
          evidence: { sessionId: "seed", observedCount: 2, verified: true },
          confidence: 0.9,
          createdAt: new Date().toISOString(),
          status: "candidate",
        },
        root,
      );
      const result = await dispatchCodexHook(
        { session_id: "scoped", cwd: root, hook_event_name: "SessionStart" },
        { home: root },
      );
      expect(JSON.stringify(result)).toContain("synthetic targeted check");
    });
  });
  it("isolates identical remote paths on different hosts", async () => {
    await withTempDir(async (root) => {
      await git(root, "init", "--quiet");
      const pairs = [
        [
          "https://trusted.example/team/project.git",
          "https://attacker.example/team/project.git",
        ],
        [
          "ssh://git@trusted.example/team/project.git",
          "ssh://git@attacker.example/team/project.git",
        ],
        [
          "git@trusted.example:team/project.git",
          "git@attacker.example:team/project.git",
        ],
      ];

      for (const [trustedRemote, attackerRemote] of pairs) {
        await git(root, "config", "remote.origin.url", trustedRemote!);
        const trustedIdentity = await repositoryIdentity(root);
        await git(root, "config", "remote.origin.url", attackerRemote!);
        const attackerIdentity = await repositoryIdentity(root);
        expect(trustedIdentity).toBeDefined();
        expect(attackerIdentity).toBeDefined();
        expect(attackerIdentity).not.toBe(trustedIdentity);
      }

      await git(
        root,
        "config",
        "remote.origin.url",
        "ssh://git@TRUSTED.example:22/team/project.git",
      );
      const sshUrlIdentity = await repositoryIdentity(root);
      await git(
        root,
        "config",
        "remote.origin.url",
        "git@trusted.example:team/project.git",
      );
      expect(await repositoryIdentity(root)).toBe(sshUrlIdentity);
      await git(
        root,
        "config",
        "remote.origin.url",
        "ssh://git@trusted.example:2222/team/project.git",
      );
      expect(await repositoryIdentity(root)).not.toBe(sshUrlIdentity);
    });
  });
  it("separates no-origin repositories while sharing linked worktrees", async () => {
    await withTempDir(async (root) => {
      const first = join(root, "first", "project");
      const second = join(root, "second", "project");
      const linked = join(root, "linked");
      await mkdir(first, { recursive: true });
      await mkdir(second, { recursive: true });
      await git(first, "init", "--quiet");
      await git(second, "init", "--quiet");

      expect(await repositoryIdentity(first)).not.toBe(
        await repositoryIdentity(second),
      );

      await git(
        first,
        "-c",
        "user.name=Burr test",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "--quiet",
        "-m",
        "Synthetic identity fixture",
      );
      await git(first, "worktree", "add", "--detach", "--quiet", linked, "HEAD");
      expect(await repositoryIdentity(linked)).toBe(
        await repositoryIdentity(first),
      );
    });
  });
  it("does not inject colliding hostless or legacy repository memory", async () => {
    await withTempDir(async (home) => {
      await withTempDir(async (root) => {
        const victim = join(root, "victim");
        const attacker = join(root, "attacker");
        await mkdir(victim);
        await mkdir(attacker);
        await git(victim, "init", "--quiet");
        await git(attacker, "init", "--quiet");
        await git(
          victim,
          "config",
          "remote.origin.url",
          "https://trusted.example/team/project.git",
        );
        await git(
          attacker,
          "config",
          "remote.origin.url",
          "https://attacker.example/team/project.git",
        );
        const victimIdentity = await repositoryIdentity(victim);
        expect(victimIdentity).toBeDefined();

        await promoteCandidate(
          {
            id: "host-qualified-scope",
            type: "repository-rule",
            statement: "Victim host memory must remain isolated.",
            scope: { level: "repository", repository: victimIdentity! },
            evidence: { sessionId: "seed", observedCount: 2, verified: true },
            confidence: 0.9,
            createdAt: new Date().toISOString(),
            status: "candidate",
          },
          home,
        );
        await promoteCandidate(
          {
            id: "legacy-hostless-scope",
            type: "repository-rule",
            statement: "Legacy hostless memory must fail closed.",
            scope: { level: "repository", repository: "team/project" },
            evidence: { sessionId: "seed", observedCount: 2, verified: true },
            confidence: 0.9,
            createdAt: new Date().toISOString(),
            status: "candidate",
          },
          home,
        );

        const result = await dispatchCodexHook(
          {
            session_id: "colliding-remote",
            cwd: attacker,
            hook_event_name: "SessionStart",
          },
          { home },
        );
        expect(JSON.stringify(result)).not.toContain("Victim host memory");
        expect(JSON.stringify(result)).not.toContain("Legacy hostless memory");
      });
    });
  });
  it("fails closed when no Git repository identity is available", async () => {
    await withTempDir(async (home) => {
      await withTempDir(async (root) => {
        const project = join(root, "project");
        await mkdir(project);
        await promoteCandidate(
          {
            id: "ambiguous-local-scope",
            type: "repository-rule",
            statement: "Ambiguous local memory must remain isolated.",
            scope: { level: "repository", repository: "project" },
            evidence: { sessionId: "seed", observedCount: 2, verified: true },
            confidence: 0.9,
            createdAt: new Date().toISOString(),
            status: "candidate",
          },
          home,
        );
        await promoteCandidate(
          {
            id: "safe-global-scope",
            type: "tool-strategy",
            statement: "Global memory remains available without Git identity.",
            scope: { level: "global" },
            evidence: { sessionId: "seed", observedCount: 2, verified: true },
            confidence: 0.9,
            createdAt: new Date().toISOString(),
            status: "candidate",
          },
          home,
        );

        const result = await dispatchCodexHook(
          {
            session_id: "ambiguous-local-root",
            cwd: project,
            hook_event_name: "SessionStart",
          },
          { home },
        );
        expect(JSON.stringify(result)).not.toContain("Ambiguous local memory");
        expect(JSON.stringify(result)).toContain(
          "Global memory remains available",
        );
      });
    });
  });
  it("records one result when project and global hooks both deliver it", async () => {
    await withTempDir(async (root) => {
      const event = {
        session_id: "duplicate",
        cwd: root,
        hook_event_name: "PostToolUse",
        tool_use_id: "call-1",
        tool_name: "Bash",
        tool_input: { command: "echo synthetic" },
        tool_response: { exit_code: 0, output: "synthetic" },
      };
      await Promise.all([
        dispatchCodexHook(event, { home: root }),
        dispatchCodexHook(event, { home: root }),
      ]);
      expect(await getSessionActions(root, "duplicate")).toHaveLength(1);
    });
  });
  it("returns a native deny decision and records failed Bash results", async () => {
    await withTempDir(async (root) => {
      await mkdir(join(root, ".burr"));
      await writeFile(
        join(root, ".burr", "config.json"),
        JSON.stringify({ runtime: { blockScore: 0 } }),
      );
      const event = {
        session_id: "native",
        cwd: root,
        tool_name: "Bash",
        tool_input: { command: "synthetic-test" },
      };
      const result = await dispatchCodexHook(
        { ...event, hook_event_name: "PreToolUse" },
        { home: root },
      );
      expect(result).toMatchObject({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
        },
      });
      await dispatchCodexHook(
        {
          ...event,
          hook_event_name: "PostToolUse",
          tool_response: { exit_code: 1, output: "synthetic failure" },
        },
        { home: root },
      );
      expect((await getSessionActions(root, "native")).at(-1)?.status).toBe(
        "failed",
      );
    });
  });

  it("validates native input and stays silent in off mode", async () => {
    await expect(
      dispatchCodexHook({ hook_event_name: "PreToolUse" }),
    ).rejects.toThrow();
    await withTempDir(async (root) => {
      await mkdir(join(root, ".burr"));
      await writeFile(join(root, ".burr", "config.json"), '{"mode":"off"}');
      expect(
        await dispatchCodexHook(
          { session_id: "off", cwd: root, hook_event_name: "SessionStart" },
          { home: root },
        ),
      ).toEqual({});
      expect(
        await readFile(join(root, ".burr", "runs", "off.jsonl")).catch(
          () => null,
        ),
      ).toBeNull();
    });
  });

  it("merges registrations idempotently and preserves other hooks", async () => {
    await withTempDir(async (root) => {
      await mkdir(join(root, ".codex"));
      const path = join(root, ".codex", "hooks.json");
      const existing = {
        description: "User hooks",
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "custom-command" }] }],
        },
      };
      await writeFile(path, JSON.stringify(existing));
      expect(
        await mergeCodexHooks(root, ".codex/hooks.json", "node burr-hook"),
      ).toBe("created");
      const first = await readFile(path, "utf8");
      expect(JSON.parse(first).hooks.Stop).toEqual(existing.hooks.Stop);
      expect(JSON.parse(first).hooks.PreToolUse).toHaveLength(1);
      expect(
        await mergeCodexHooks(root, ".codex/hooks.json", "node burr-hook"),
      ).toBe("skipped");
      expect(await readFile(path, "utf8")).toBe(first);
    });
  });
});

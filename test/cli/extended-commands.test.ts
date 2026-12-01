import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ensureUserMemory } from "../../src/shared/user-memory.js";
import { runCompare } from "../../src/cli/compare.js";
import { runDoctor } from "../../src/cli/doctor.js";
import { runMemoryCmd } from "../../src/cli/memory-cmd.js";
import { runStats } from "../../src/cli/stats.js";
import {
  getMemory,
  listCandidates,
  promoteCandidate,
  saveCandidate,
  saveMemoryItem,
} from "../../src/learning/consolidator.js";
import {
  recordAction,
  runFilePath,
} from "../../src/runtime/action-ledger.js";
import { withTempDir } from "../helpers.js";

describe("CLI Extended Commands", () => {
  it("burr stats executes cleanly and returns 0", async () => {
    await withTempDir(async (home) => {
      const code = await runStats({ home });
      expect(code).toBe(0);
    });
  });

  it("burr compare compares two valid runs", async () => {
    await withTempDir(async (home) => {
      await recordAction(home, {
        sessionId: "run-1",
        harness: "codex",
        tool: "search",
        normalizedArgs: {},
        inputFingerprint: "fp-1",
        status: "completed",
      });

      await recordAction(home, {
        sessionId: "run-2",
        harness: "codex",
        tool: "search",
        normalizedArgs: {},
        inputFingerprint: "fp-1",
        status: "completed",
      });

      const code = await runCompare(["run-1", "run-2"], { home });
      expect(code).toBe(0);
    });
  });

  it("burr memory summary, list, and inspect", async () => {
    await withTempDir(async (home) => {
      const mem = await promoteCandidate(
        {
          id: "cand-cli-test",
          type: "repository-rule",
          statement: "Prisma client requires generate step.",
          scope: { level: "global" },
          evidence: { sessionId: "s1", observedCount: 2, verified: true },
          confidence: 0.9,
          createdAt: new Date().toISOString(),
          status: "candidate",
        },
        home,
      );

      const codeSummary = await runMemoryCmd(["summary"], { home });
      expect(codeSummary).toBe(0);

      const codeList = await runMemoryCmd(["list"], { home });
      expect(codeList).toBe(0);

      const codeInspect = await runMemoryCmd(["inspect", mem.id], { home });
      expect(codeInspect).toBe(0);

      const codePrune = await runMemoryCmd(["prune"], { home });
      expect(codePrune).toBe(0);
    });
  });

  it("uses user-wide policy when pruning the shared store", async () => {
    await withTempDir(async (root) => {
      await withTempDir(async (home) => {
        const memory = await promoteCandidate(
          {
            id: "cand-shared-memory",
            type: "repository-rule",
            statement: "Keep unrelated shared memory.",
            scope: { level: "repository", repository: "other/project" },
            evidence: {
              sessionId: "other-session",
              observedCount: 20,
              verified: true,
            },
            confidence: 0.99,
            createdAt: new Date().toISOString(),
            status: "candidate",
          },
          home,
        );
        memory.evidence.lastUsed = new Date(
          Date.now() - 2 * 24 * 60 * 60 * 1000,
        ).toISOString();
        await saveMemoryItem(memory, home);

        for (let day = 1; day <= 3; day += 1) {
          await saveCandidate(
            {
              id: `shared-candidate-${day}`,
              type: "repository-rule",
              statement: `Shared candidate ${day}`,
              scope: { level: "repository", repository: "other/project" },
              evidence: {
                sessionId: `shared-session-${day}`,
                observedCount: 1,
                verified: true,
              },
              confidence: 0.8,
              createdAt: `2026-09-0${day}T00:00:00Z`,
              status: "candidate",
            },
            home,
          );
        }

        await recordAction(home, {
          sessionId: "shared-run",
          harness: "codex",
          tool: "search",
          normalizedArgs: {},
          inputFingerprint: "shared-fingerprint",
          status: "completed",
        });
        const runPath = runFilePath(home, "shared-run");
        const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;
        await utimes(runPath, twoDaysAgo / 1000, twoDaysAgo / 1000);

        await mkdir(join(root, ".burr"));
        await writeFile(
          join(root, ".burr", "config.json"),
          JSON.stringify({
            memory: {
              archiveAfterDays: 1,
              maxCandidates: 1,
              runRetentionDays: 1,
            },
          }),
        );
        await writeFile(
          join(home, ".burr", "config.json"),
          JSON.stringify({
            memory: {
              archiveAfterDays: 60,
              maxCandidates: 2,
              runRetentionDays: 7,
            },
          }),
        );

        expect(await runMemoryCmd(["prune"], { home, root })).toBe(0);
        expect((await getMemory(memory.id, home))?.status).toBe("active");
        expect((await listCandidates(home)).map(({ id }) => id).sort()).toEqual(
          ["shared-candidate-2", "shared-candidate-3"],
        );
        expect(await readFile(runPath, "utf8")).toContain("shared-run");
      });
    });
  });

  it("burr doctor reports health and returns 0", async () => {
    await withTempDir(async (home) => {
      await ensureUserMemory(home);
      const code = await runDoctor({ home });
      expect(code).toBe(0);
    });
  });

  it("doctor reports missing storage without claiming hooks are installed", async () => {
    await withTempDir(async (home) => {
      const logs = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        expect(await runDoctor({ home })).toBe(1);
        const output = logs.mock.calls.flat().join("\n");
        expect(output).not.toMatch(/installed\s+✓|hooks\s+✓/);
        expect(output).toMatch(/not checked|not verified/i);
      } finally {
        logs.mockRestore();
      }
    });
  });
});

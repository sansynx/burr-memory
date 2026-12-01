import { once } from "node:events";
import type { Server } from "node:http";
import { get } from "node:http";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runDashboard } from "../../src/cli/dashboard.js";
import { saveMemoryItem } from "../../src/learning/consolidator.js";
import { recordAction } from "../../src/runtime/action-ledger.js";
import { withTempDir } from "../helpers.js";

const servers = vi.hoisted(() => [] as Server[]);
vi.mock("node:http", async (importOriginal) => {
  const http = await importOriginal<typeof import("node:http")>();
  return {
    ...http,
    createServer: (...args: Parameters<typeof http.createServer>) => {
      const server = http.createServer(...args);
      servers.push(server);
      return server;
    },
  };
});

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

interface DashboardHandle {
  origin: string;
  url: string;
  capability: string;
  fetch(path: string): ReturnType<typeof fetch>;
}

async function withDashboard(
  fn: (dashboard: DashboardHandle, home: string) => Promise<void>,
) {
  await withTempDir(async (home) => {
    const listeners = new Set(process.listeners("SIGINT"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      void runDashboard({ home, port: 0 });
      const server = servers.at(-1)!;
      await once(server, "listening");
      const message = log.mock.calls
        .map(([value]) => String(value))
        .find((value) => value.startsWith("Burr Dashboard running at "));
      if (!message) throw new Error("Dashboard URL was not logged");
      const url = message.slice("Burr Dashboard running at ".length);
      const parsed = new URL(url);
      const capability = parsed.searchParams.get("capability");
      if (!capability) throw new Error("Dashboard capability was not logged");
      expect(capability).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await fn(
        {
          origin: parsed.origin,
          url,
          capability,
          fetch: (path: string) =>
            fetch(new URL(path, parsed.origin), {
              headers: { Authorization: `Bearer ${capability}` },
            }),
        },
        home,
      );
    } finally {
      log.mockRestore();
      for (const listener of process.listeners("SIGINT")) {
        if (!listeners.has(listener))
          process.removeListener("SIGINT", listener);
      }
    }
  });
}

describe("local dashboard", () => {
  it("counts and displays only active memories", async () => {
    await withDashboard(async (dashboard, home) => {
      for (const status of ["active", "stale", "archived"] as const) {
        await saveMemoryItem(
          {
            id: `fixture-${status}`,
            title: "Synthetic fixture",
            statement: "Synthetic fixture",
            type: "knowledge",
            status,
            scope: { level: "global" },
            confidence: 0.8,
            evidence: {
              observed: 1,
              successfulReuse: 0,
              failedReuse: 0,
              lastUsed: new Date().toISOString(),
              sessionIds: [],
            },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          home,
        );
      }
      const stats = await (await dashboard.fetch("/api/stats")).json();
      expect(stats.memory.active).toBe(1);
      const memories = await (await dashboard.fetch("/api/memories")).json();
      expect(memories).toHaveLength(1);
      expect(memories[0].id).toBe("fixture-active");
    });
  });

  it("requires the launch capability without weakening origin checks", async () => {
    await withDashboard(async (dashboard) => {
      for (const path of [
        "/",
        "/api/stats",
        "/api/progression",
        "/api/memories",
        "/api/runs",
      ]) {
        expect((await fetch(`${dashboard.origin}${path}`)).status).toBe(401);
      }
      expect(
        (
          await fetch(`${dashboard.origin}/api/stats`, {
            headers: { Authorization: "Bearer incorrect" },
          })
        ).status,
      ).toBe(401);

      const page = await fetch(dashboard.url);
      expect(page.status).toBe(200);
      const response = await dashboard.fetch("/api/stats");
      expect(response.status).toBe(200);
      expect((await response.json()).memory.active).toBe(0);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      const post = await fetch(`${dashboard.origin}/api/stats`, {
        method: "POST",
        headers: { Authorization: `Bearer ${dashboard.capability}` },
      });
      expect(post.status).toBe(405);
      const foreign = await fetch(`${dashboard.origin}/api/stats`, {
        headers: {
          Authorization: `Bearer ${dashboard.capability}`,
          Origin: "https://example.com",
        },
      });
      expect(foreign.status).toBe(403);
    });
  });

  it("rejects foreign hosts used for DNS rebinding", async () => {
    await withDashboard(async (dashboard) => {
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          get(
            `${dashboard.origin}/api/memories`,
            {
              headers: {
                Authorization: `Bearer ${dashboard.capability}`,
                Host: "example.com",
              },
            },
            (response) => {
              response.resume();
              resolve(response.statusCode);
            },
          ).on("error", reject);
        },
      );
      expect(status).toBe(403);
    });
  });

  it("returns only fields required by the dashboard", async () => {
    await withDashboard(async (dashboard, home) => {
      await saveMemoryItem(
        {
          id: "visible-memory",
          title: "Visible title",
          statement: "Visible statement",
          type: "knowledge",
          status: "active",
          scope: { level: "repository", repository: "visible-repository" },
          confidence: 0.8,
          rootCause: "private root cause",
          fix: "private fix",
          verification: { command: "private verification command" },
          evidence: {
            observed: 1,
            successfulReuse: 2,
            failedReuse: 3,
            sessionIds: ["private-memory-session"],
          },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        home,
      );
      await recordAction(home, {
        sessionId: "visible-run",
        harness: "test",
        tool: "exec",
        normalizedArgs: { cmd: "private command" },
        inputFingerprint: "private-input-fingerprint",
        outputFingerprint: "private-output-fingerprint",
        outputSnippet: "private output snippet",
        error: "private error",
        status: "failed",
      });

      const memories = await (await dashboard.fetch("/api/memories")).json();
      expect(memories).toEqual([
        {
          id: "visible-memory",
          type: "knowledge",
          scope: "visible-repository",
          confidence: 0.8,
          statement: "Visible statement",
          successfulReuse: 2,
          failedReuse: 3,
        },
      ]);
      const runs = await (await dashboard.fetch("/api/runs")).json();
      expect(runs).toEqual([
        {
          sessionId: "visible-run",
          harness: "test",
          toolCalls: 1,
          failedCalls: 1,
          loopsDetected: 0,
          durationMs: 0,
          verified: false,
        },
      ]);
      const serialized = JSON.stringify({ memories, runs });
      for (const secret of [
        "private root cause",
        "private fix",
        "private verification command",
        "private-memory-session",
        "private command",
        "private-input-fingerprint",
        "private-output-fingerprint",
        "private output snippet",
        "private error",
      ]) {
        expect(serialized).not.toContain(secret);
      }
    });
  });

  it("renders untrusted memory and run fields as text", async () => {
    await withDashboard(async (dashboard) => {
      const html = await (await fetch(dashboard.url)).text();
      const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
      const elements = new Map<
        string,
        { innerHTML: string; innerText: string }
      >();
      const payload = '<img src=x onerror="alert(1)">';
      const stats = await (await dashboard.fetch("/api/stats")).json();
      const data: Record<string, unknown> = {
        "/api/stats": stats,
        "/api/progression": [],
        "/api/memories": [
          {
            id: payload,
            type: payload,
            scope: payload,
            confidence: 0.8,
            statement: payload,
            successfulReuse: 0,
            failedReuse: 0,
          },
        ],
        "/api/runs": [
          {
            sessionId: payload,
            harness: payload,
            toolCalls: 1,
            failedCalls: 0,
            loopsDetected: 0,
            durationMs: 10,
            verified: true,
          },
        ],
      };
      const requests: Array<{ path: string; authorization?: string }> = [];
      await runInNewContext(script + "; refreshDashboard();", {
        fetch: async (
          path: string,
          init?: { headers?: { Authorization?: string } },
        ) => {
          requests.push({
            path,
            authorization: init?.headers?.Authorization,
          });
          return {
            ok: true,
            json: async () => data[path],
          };
        },
        document: {
          getElementById: (id: string) => {
            if (!elements.has(id))
              elements.set(id, { innerHTML: "", innerText: "" });
            return elements.get(id);
          },
        },
        location: {
          host: new URL(dashboard.url).host,
          search: new URL(dashboard.url).search,
        },
        URLSearchParams,
        console,
        setInterval: () => 0,
      });
      expect(requests.length).toBeGreaterThan(0);
      expect(
        requests.every(
          ({ authorization }) =>
            authorization === `Bearer ${dashboard.capability}`,
        ),
      ).toBe(true);
      for (const id of ["memoriesTable", "runsTable"]) {
        expect(elements.get(id)!.innerHTML).not.toContain("<img");
        expect(elements.get(id)!.innerHTML).toContain("&lt;img");
      }
    });
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { findPackageRoot } from "../src/shared/package-root.js";

interface Action {
  uses?: string;
  with?: Record<string, unknown>;
}

interface Job extends Action {
  permissions?: Record<string, string>;
  steps?: Action[];
}

async function readWorkflow(file: string): Promise<{
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}> {
  const root = findPackageRoot();
  return parse(await readFile(join(root, ".github", "workflows", file), "utf8"));
}

describe("GitHub Actions policy", () => {
  it.each(["ci.yml", "release.yml"])("pins every action in %s", async (file) => {
    const workflow = await readWorkflow(file);
    const references = Object.values(workflow.jobs).flatMap((job) =>
      [job, ...(job.steps ?? [])].flatMap((action) =>
        action.uses === undefined ? [] : [action.uses],
      ),
    );

    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) {
      expect(reference).toMatch(/^[^@/\s]+\/[^@\s]+@[a-f0-9]{40}$/);
    }
  });

  it("limits publishing permissions and avoids cached state and persisted credentials", async () => {
    const { permissions, jobs } = await readWorkflow("release.yml");
    expect(permissions).toEqual({ contents: "read" });
    expect(jobs.publish?.permissions).toEqual({
      contents: "read",
      "id-token": "write",
    });

    const steps = jobs.publish?.steps ?? [];
    const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    const nodeSetups = steps.filter((step) => step.uses?.startsWith("actions/setup-node@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]?.with?.["persist-credentials"]).toBe(false);
    expect(nodeSetups).toHaveLength(1);
    expect(nodeSetups[0]?.with?.["package-manager-cache"]).toBe(false);
    expect(nodeSetups[0]?.with?.cache).toBeUndefined();
  });
});

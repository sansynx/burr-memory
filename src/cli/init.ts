import { codexHookCommand, mergeCodexHooks } from "../shared/codex.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  writeIfMissing,
  resolveProjectRoot,
  readInside,
  writeInside,
} from "../shared/fs.js";
import { ensureBurrGitignore } from "../shared/gitignore.js";
import {
  isLegacyOpenCodePlugin,
  mergeOpenCodePlugin,
} from "../shared/opencode.js";
import { findPackageRoot } from "../shared/package-root.js";

const SKILLS = [
  "burr",
  "burr-search",
  "burr-capture",
  "burr-resolve",
  "burr-promote",
  "burr-audit",
  "burr-help",
] as const;

const PLUGIN_PATH = "./.opencode/plugins/burr.mjs";
const CURSOR_FRONTMATTER = `---
description: Local debugging memory. Search shared Burr memory before non-trivial fixes.
alwaysApply: true
---

`;
const LEGACY_SEARCH_SKILL_HASHES = [
  "f635305eeb960f3890732e8212c5309afb8f5d9e3a46dcc85d6e47bb0c36947e",
];
const LEGACY_INSTRUCTION_HASHES: Record<string, string[]> = {
  ".burr/instructions.md": [
    "d6cb3f63aa9bf4f4d10aea00f8835db553755a901edac374407d23b454bd869a",
  ],
  ".cursor/rules/burr.mdc": [
    "08a104c1e3ea3afd5232f7937e00ffa0304c9f759fd2aecb9c11960b80c80c0c",
  ],
  ".windsurf/rules/burr.md": [
    "c09b726d0c710a8ce37b73c9caa090348eaf44a84eae0ea6c7abdde47c844ee4",
  ],
};

export interface InitResult {
  created: string[];
  skipped: string[];
  untouchedInstructions: true;
}

export interface InitOptions {
  log?: (line: string) => void;
}

function posix(path: string): string {
  return path.replaceAll("\\", "/");
}

export async function runInit(
  cwd: string,
  options: InitOptions = {},
): Promise<InitResult> {
  const log = options.log ?? (() => undefined);
  const root = await resolveProjectRoot(cwd);
  const pack = findPackageRoot();
  const created: string[] = [];
  const skipped: string[] = [];

  const note = (rel: string, result: "created" | "skipped") => {
    const path = posix(rel);
    if (result === "created") created.push(path);
    else skipped.push(path);
  };

  const write = async (
    rel: string,
    data: string,
    knownLegacy: string[] = LEGACY_INSTRUCTION_HASHES[rel] ?? [],
  ) => {
    if (rel === ".opencode/plugins/burr.mjs" || knownLegacy.length > 0) {
      const existing = await readInside(root, join(root, rel)).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        },
      );
      const existingHash = createHash("sha256")
        .update(existing.replace(/\r\n/g, "\n"))
        .digest("hex");
      const legacyPlugin =
        rel === ".opencode/plugins/burr.mjs" &&
        (existingHash ===
          "a5c7bb380666b9f1442b1c5b2aa631b1b05d38c7bfdc7b6f814464e90a2a8082" ||
          isLegacyOpenCodePlugin(existing));
      if (
        knownLegacy.includes(existingHash) ||
        legacyPlugin
      ) {
        await writeInside(root, join(root, rel), data);
        note(rel, "created");
        return;
      }
    }
    const result = await writeIfMissing(root, join(root, rel), data);
    note(rel, result);
  };

  const [instructions, config, plugin, skillsData] = await Promise.all([
    readFile(join(pack, "templates", "instructions.md"), "utf8"),
    readFile(join(pack, "templates", "config.json"), "utf8"),
    readFile(join(pack, ".opencode", "plugins", "burr.mjs"), "utf8"),
    Promise.all(
      SKILLS.map((name) =>
        readFile(join(pack, "skills", name, "SKILL.md"), "utf8"),
      ),
    ),
  ]);

  await write(
    ".burr/config.json",
    config.endsWith("\n") ? config : `${config}\n`,
  );
  await write(
    ".burr/instructions.md",
    instructions.endsWith("\n") ? instructions : `${instructions}\n`,
  );
  await write(".burr/usage.jsonl", "");
  note(".gitignore", await ensureBurrGitignore(root));

  for (let i = 0; i < SKILLS.length; i += 1) {
    const name = SKILLS[i]!;
    const skill = skillsData[i]!;
    for (const tree of [
      ".burr/skills",
      ".claude/skills",
      ".agents/skills",
      ".grok/skills",
      ".pi/skills",
    ]) {
      await write(
        `${tree}/${name}/SKILL.md`,
        skill,
        name === "burr-search" ? LEGACY_SEARCH_SKILL_HASHES : [],
      );
    }
    await write(
      `.opencode/command/${name}.md`,
      skill,
      name === "burr-search" ? LEGACY_SEARCH_SKILL_HASHES : [],
    );
  }

  await write(
    ".opencode/plugins/burr.mjs",
    plugin.replace(
      'new URL("../../dist/codex/index.js", import.meta.url).href',
      JSON.stringify(
        pathToFileURL(join(pack, "dist", "codex", "index.js")).href,
      ),
    ),
  );
  await write(".cursor/rules/burr.mdc", `${CURSOR_FRONTMATTER}${instructions}`);
  await write(
    ".windsurf/rules/burr.md",
    `---\ntrigger: always_on\n---\n\n${instructions.trimEnd()}\n`,
  );

  for (const file of ["opencode.json", ".opencode/opencode.json"]) {
    const result = await mergeOpenCodePlugin(
      root,
      file,
      file === "opencode.json" ? PLUGIN_PATH : "./plugins/burr.mjs",
    );
    await note(file, result);
  }

  note(
    ".codex/hooks.json",
    await mergeCodexHooks(root, ".codex/hooks.json", codexHookCommand(pack)),
  );
  log("Review and trust Burr hooks in Codex /hooks before their first run.");

  log("Created:");
  if (created.length === 0) log("  (none)");
  for (const path of created) log(`  ${path}`);
  if (skipped.length) {
    log("Skipped (exists):");
    for (const path of skipped) log(`  ${path}`);
  }
  log(
    "No existing instruction file was modified. Burr never edits AGENTS.md or CLAUDE.md.",
  );
  log("No key asked. No network used.");

  return { created, skipped, untouchedInstructions: true };
}

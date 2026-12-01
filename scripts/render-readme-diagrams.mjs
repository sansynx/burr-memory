import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const toolsDir = process.argv[2];
if (!toolsDir) throw new Error("Pass the directory where Pele was installed.");
const require = createRequire(resolve(toolsDir, "package.json"));
const { render } = await import(pathToFileURL(require.resolve("pele")).href);
const { version } = require("pele/package.json");

const diagrams = [
  {
    file: "burr-architecture.svg",
    title: "Burr system architecture",
    description: "A developer or agent uses skills and the CLI for Markdown memory and project usage, or an optional host adapter for scoped JSON lessons and run logs.",
    source: `---
config:
  flowchart:
    rankSpacing: 22
    nodeSpacing: 16
---
flowchart TB
  actor["Developer or coding agent"] --> cli["Skills and CLI"]
  actor --> runtime["Host adapter and runtime"]
  cli --> markdown[("Markdown memory")]
  cli --> usage[("Project usage")]
  runtime --> structured[("JSON lessons")]
  runtime --> runs[("Run and metric logs")]
  classDef store fill:#24160f,stroke:#fa8951,color:#ffd3bc
  class markdown,structured store`,
  },
  {
    file: "burr-how-it-works.svg",
    title: "Burr CLI data flow",
    description: "Search redacts and ranks a query against Markdown and returns quoted hits. Capture redacts and admits a signal. Resolve redacts a fix, checks verification text, and saves a playbook.",
    source: `---
config:
  flowchart:
    rankSpacing: 28
    nodeSpacing: 14
---
flowchart LR
  query["search query"] --> rank["Redact and rank"] --> hits["Quoted hits"]
  capture["capture input"] --> gate["Redact and admit"] --> signal["Signal .md"]
  resolve["resolve input"] --> verify["Redact and check evidence"] --> playbook["Playbook .md"]
  classDef out fill:#24160f,stroke:#fa8951,color:#ffd3bc
  class hits,signal,playbook out`,
  },
  {
    file: "burr-hook-payload.svg",
    title: "Codex tool hook payloads",
    description: "Codex sends tool input before execution. Burr reads recent actions and replies with an empty object, a warning, or a denial. After a permitted tool runs, Codex sends its response and Burr appends an action record.",
    source: `---
config:
  sequence:
    actorMargin: 46
    messageMargin: 20
    mirrorActors: false
---
sequenceDiagram
  participant H as Codex
  participant A as Burr adapter
  participant S as Local storage
  H->>A: PreToolUse: tool_input
  A->>S: Read recent actions
  A-->>H: Empty, warning, or deny
  opt Tool runs
    H->>A: PostToolUse: tool_response
    A->>S: Append action record
    A-->>H: Empty response
  end`,
  },
];

const palette = {
  _fg: "#f4eee7",
  _m: "#b0a9a3",
  _l: "#b0a9a3",
  _s: "#171717",
  _b: "#55514e",
  _r: "6",
  _hw: "bold",
};

function escapeXml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function portableSvg({ source, title, description }) {
  const { svg, width, height } = render(source, {
    padding: 14,
    fontSize: 15,
    links: false,
    images: false,
  });

  // Use concrete SVG presentation attributes so the asset renders on its own.
  const body = svg.slice(svg.indexOf(">") + 1, -"</svg>".length)
    .replace(/var\(--(_[a-z]+)\)/g, (match, key) => palette[key] ?? match)
    .replace(/<\w+\b[^>]* style="[^"]*"[^>]*>/g, (tag) => {
      const [, style] = tag.match(/ style="([^"]*)"/);
      let updated = tag.replace(/ style="[^"]*"/, "");
      for (const declaration of style.split(";").filter(Boolean)) {
        const [name, value] = declaration.split(":");
        if (!["rx", "fill", "stroke"].includes(name) || !value) {
          throw new Error(`Unsupported Pele style: ${declaration}`);
        }
        const original = new RegExp(` ${name}="[^"]*"`);
        const attribute = ` ${name}="${value}"`;
        updated = original.test(updated)
          ? updated.replace(original, attribute)
          : updated.replace(/\/?>$/, (end) => attribute + end);
      }
      return updated;
    });
  const unresolved = body.match(/var\([^)]+\)/);
  if (unresolved) throw new Error(`Unresolved SVG theme variable: ${unresolved[0]}`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="title desc" fill="${palette._fg}" font-family="Arial, sans-serif" font-size="15">
<title id="title">${escapeXml(title)}</title>
<desc id="desc">${escapeXml(description)}</desc>
<metadata>Generated with Obsidian Pele ${version}.
${escapeXml(source)}</metadata>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="#000000" stroke="#414141"/>
${body.replace(/></g, ">\n<")}
</svg>
`;
}

for (const diagram of diagrams) {
  const asset = new URL(`../assets/${diagram.file}`, import.meta.url);
  await writeFile(asset, portableSvg(diagram));
}

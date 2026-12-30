import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculateRank,
  escapeXml,
  formatCompactCount,
  renderStatsCardSvg,
  renderTopLanguagesCardSvg,
} from "./render-stats.mjs";

const REQUIRED_SVG_MARKERS = {
  "stats-light.svg": ['data-testid="rank-circle"', 'data-testid="commits"', 'fill="#ffffff"'],
  "stats-dark.svg": ['data-testid="rank-circle"', 'data-testid="commits"', 'fill="#0d1117"'],
  "top-langs-light.svg": ['data-testid="lang-name"', 'data-testid="lang-progress"', 'fill="#ffffff"'],
  "top-langs-dark.svg": ['data-testid="lang-name"', 'data-testid="lang-progress"', 'fill="#0d1117"'],
};

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "..");

function assertCleanSvgMarkup(fileName, content) {
  assert.ok(content.length > 0, `${fileName} must not be empty`);
  assert.ok(content.startsWith("<svg"), `${fileName} must start with <svg`);
  assert.ok(content.endsWith("</svg>\n"), `${fileName} must end with </svg> and a single newline`);
  assert.ok(!content.endsWith("\n\n"), `${fileName} must not end with trailing blank lines`);
  assert.ok(!/[ \t\r]$/m.test(content), `${fileName} must not contain trailing whitespace`);
  assert.ok(!content.includes('data-testid="message"'), `${fileName} must not be an error card`);
  assert.ok(!/Something went wrong/i.test(content), `${fileName} must not contain upstream error text`);
  assert.ok(/<title id="titleId">[^<]+<\/title>/.test(content), `${fileName} must include a non-empty <title>`);
  assert.ok(/<desc id="descId">[^<]+<\/desc>/.test(content), `${fileName} must include a non-empty <desc>`);
}

function verifyRuntimeVersion() {
  const majorVersion = Number(process.versions.node.split(".")[0]);
  assert.ok(majorVersion >= 24, `Node.js >= 24 required, received ${process.versions.node}`);
}

function verifyScriptSyntax() {
  for (const relativePath of ["scripts/render-stats.mjs", "scripts/verify-profile.mjs"]) {
    execFileSync(process.execPath, ["--check", path.join(repositoryRoot, relativePath)], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
}

function verifyRendererUnits() {
  assert.equal(escapeXml(`A & B <C> "D" 'E'`), "A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;");
  assert.equal(formatCompactCount(948), "948");
  assert.equal(formatCompactCount(4046), "4k");
  assert.equal(formatCompactCount(4150), "4.2k");

  const sampleStatistics = {
    displayName: "Archer & Team",
    stars: 5,
    commits: 950,
    pullRequests: 4046,
    issues: 12,
    reviews: 10,
    followers: 6,
    contributedTo: 9,
  };
  sampleStatistics.rank = calculateRank(sampleStatistics);
  assert.ok(["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C"].includes(sampleStatistics.rank.level));

  const sampleStatsSvg = renderStatsCardSvg(sampleStatistics, "dark");
  assertCleanSvgMarkup("sample-stats-dark.svg", sampleStatsSvg);
  assert.ok(sampleStatsSvg.includes("Archer &amp; Team&apos;s GitHub Stats"));

  const sampleLanguages = [
    { name: "TypeScript", color: "#3178c6", size: 600 },
    { name: "Rust", color: "#dea584", size: 300 },
    { name: "Shell", color: "#89e051", size: 100 },
  ];
  const sampleLanguagesSvg = renderTopLanguagesCardSvg(sampleLanguages, "headironc", "light");
  assertCleanSvgMarkup("sample-top-langs-light.svg", sampleLanguagesSvg);
  assert.ok(sampleLanguagesSvg.includes("TypeScript 60.00%"));
  assert.ok(sampleLanguagesSvg.includes("Rust 30.00%"));
  assert.ok(sampleLanguagesSvg.includes("Shell 10.00%"));
}

function validateWithXmllint(filePath) {
  try {
    execFileSync("xmllint", ["--noout", filePath], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
  return true;
}

async function verifyGeneratedAssets() {
  let xmllintRan = false;
  for (const [fileName, markers] of Object.entries(REQUIRED_SVG_MARKERS)) {
    const filePath = path.join(repositoryRoot, "assets", fileName);
    const content = await readFile(filePath, "utf8");
    assertCleanSvgMarkup(fileName, content);
    for (const marker of markers) {
      assert.ok(content.includes(marker), `${fileName} is missing required marker ${marker}`);
    }
    xmllintRan = validateWithXmllint(filePath) || xmllintRan;
  }
  return xmllintRan;
}

async function verifyLocalReferences() {
  const checkedReferences = new Set();
  for (const documentName of ["README.md", "AGENTS.md"]) {
    const documentPath = path.join(repositoryRoot, documentName);
    const content = await readFile(documentPath, "utf8");
    const htmlMatches = content.matchAll(/(?:src|srcset)="([^"]+)"/g);
    const markdownMatches = content.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g);

    for (const match of [...htmlMatches, ...markdownMatches]) {
      const target = match[1].trim();
      if (/^(?:https?:|mailto:|#)/.test(target)) {
        continue;
      }
      const resolvedPath = path.resolve(path.dirname(documentPath), target);
      assert.ok(
        resolvedPath.startsWith(`${repositoryRoot}${path.sep}`),
        `${documentName} references path outside repository: ${target}`,
      );
      const entry = await stat(resolvedPath);
      assert.ok(entry.isDirectory() || entry.size > 0, `${documentName} references empty file: ${target}`);
      checkedReferences.add(target);
    }
  }
  return checkedReferences.size;
}

async function main() {
  verifyRuntimeVersion();
  const toolVersions = (await readFile(path.join(repositoryRoot, ".tool-versions"), "utf8")).trim();
  assert.ok(toolVersions.startsWith("nodejs "), ".tool-versions must pin a nodejs version");
  verifyScriptSyntax();
  verifyRendererUnits();
  const xmllintRan = await verifyGeneratedAssets();
  const referenceCount = await verifyLocalReferences();
  execFileSync("git", ["diff", "--check"], { cwd: repositoryRoot, stdio: "inherit" });
  console.log(
    `verify-profile: OK (assets=4, refs=${referenceCount}, xmllint=${xmllintRan ? "passed" : "skipped"})`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

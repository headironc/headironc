import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rename, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const GITHUB_GRAPHQL_ENDPOINT = "https://api.github.com/graphql";
const DEFAULT_USERNAME = "headironc";
const DEFAULT_LANGUAGE_COLOR = "#858585";
const MAX_LANGUAGES = 6;
const BAR_WIDTH = 250;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_FETCH_ATTEMPTS = 3;

const THEMES = {
  light: { background: "#ffffff", border: "#d0d7de", title: "#2f80ed", text: "#434d58", icon: "#4c71f2", ring: "#2f80ed" },
  dark: { background: "#0d1117", border: "#30363d", title: "#58a6ff", text: "#c3d1d9", icon: "#1f6feb", ring: "#58a6ff" },
};

const ICON_PATHS = {
  stars: "M8 .25a.75.75 0 01.673.418l1.882 3.815 4.21.612a.75.75 0 01.416 1.279l-3.046 2.97.719 4.192a.75.75 0 01-1.088.791L8 12.347l-3.766 1.98a.75.75 0 01-1.088-.79l.72-4.194L.818 6.374a.75.75 0 01.416-1.28l4.21-.611L7.327.668A.75.75 0 018 .25zm0 2.445L6.615 5.5a.75.75 0 01-.564.41l-3.097.45 2.24 2.184a.75.75 0 01.216.664l-.528 3.084 2.769-1.456a.75.75 0 01.698 0l2.77 1.456-.53-3.084a.75.75 0 01.216-.664l2.24-2.183-3.096-.45a.75.75 0 01-.564-.41L8 2.694v.001z",
  commits: "M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z",
  pullRequests: "M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z",
  issues: "M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8zm9 3a1 1 0 11-2 0 1 1 0 012 0zm-.25-6.25a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5z",
  contributedTo: "M2 2.5A2.5 2.5 0 014.5 0h8.75a.75.75 0 01.75.75v12.5a.75.75 0 01-.75.75h-2.5a.75.75 0 110-1.5h1.75v-2h-8a1 1 0 00-.714 1.7.75.75 0 01-1.072 1.05A2.495 2.495 0 012 11.5v-9zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 011-1h8zM5 12.25v3.25a.25.25 0 00.4.2l1.45-1.087a.25.25 0 01.3 0L8.6 15.7a.25.25 0 00.4-.2v-3.25a.25.25 0 00-.25-.25h-3.5a.25.25 0 00-.25.25z",
};

const REPOSITORIES_FIELD = `
  repositories(first: 100, ownerAffiliations: OWNER, isFork: false, after: $after) {
    nodes {
      stargazers { totalCount }
      languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
        edges { size node { name color } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }`;

const INITIAL_QUERY = `
  query UserStatistics($login: String!, $after: String) {
    user(login: $login) {
      name
      login
      contributionsCollection { totalCommitContributions restrictedContributionsCount totalPullRequestReviewContributions }
      repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) { totalCount }
      pullRequests(first: 1) { totalCount }
      openIssues: issues(states: OPEN) { totalCount }
      closedIssues: issues(states: CLOSED) { totalCount }
      followers { totalCount }
      ${REPOSITORIES_FIELD}
    }
  }`;

const REPOSITORIES_PAGE_QUERY = `
  query UserRepositoriesPage($login: String!, $after: String) {
    user(login: $login) { ${REPOSITORIES_FIELD} }
  }`;

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function formatCompactCount(value) {
  const numericValue = Math.max(0, Number(value));
  return numericValue < 1000 ? String(Math.round(numericValue)) : `${Number((numericValue / 1000).toFixed(1))}k`;
}

function exponentialCdf(value) {
  return 1 - 2 ** -value;
}

function logNormalCdf(value) {
  return value / (1 + value);
}

export function calculateRank({
  allCommits = false,
  commits = 0,
  pullRequests = 0,
  issues = 0,
  reviews = 0,
  stars = 0,
  followers = 0,
}) {
  const commitsMedian = allCommits ? 1000 : 250;
  const thresholds = [1, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100];
  const levels = ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C"];
  const score =
    1 -
    (2 * exponentialCdf(commits / commitsMedian) +
      3 * exponentialCdf(pullRequests / 50) +
      1 * exponentialCdf(issues / 25) +
      1 * exponentialCdf(reviews / 2) +
      4 * logNormalCdf(stars / 50) +
      1 * logNormalCdf(followers / 10)) /
      12;
  const percentile = Math.min(100, Math.max(0, score * 100));
  const matchedIndex = thresholds.findIndex((threshold) => percentile <= threshold);
  return { level: levels[matchedIndex === -1 ? levels.length - 1 : matchedIndex], percentile };
}

function normalizeSvg(markup) {
  return `${markup.split("\n").map((line) => line.replace(/[ \t\r]+$/, "")).join("\n").trim()}\n`;
}

function resolveTheme(themeName) {
  const palette = THEMES[themeName];
  if (!palette) {
    throw new Error(`Unsupported theme: ${themeName}`);
  }
  return palette;
}

export function renderStatsCardSvg(statistics, themeName) {
  const palette = resolveTheme(themeName);
  const rank = statistics.rank ?? calculateRank(statistics);
  const circumference = 2 * Math.PI * 40;
  const strokeOffset = (rank.percentile / 100) * circumference;
  const titleText = `${statistics.displayName}'s GitHub Stats`;
  const descriptionText = [
    `Total Stars Earned: ${statistics.stars}`,
    `Total Commits (last year): ${statistics.commits}`,
    `Total PRs: ${statistics.pullRequests}`,
    `Total Issues: ${statistics.issues}`,
    `Contributed to (last year): ${statistics.contributedTo}`,
  ].join(", ");
  const rows = [
    { key: "stars", label: "Total Stars Earned:", value: formatCompactCount(statistics.stars), testId: "stars" },
    { key: "commits", label: "Total Commits (last year):", value: formatCompactCount(statistics.commits), testId: "commits" },
    { key: "pullRequests", label: "Total PRs:", value: formatCompactCount(statistics.pullRequests), testId: "prs" },
    { key: "issues", label: "Total Issues:", value: formatCompactCount(statistics.issues), testId: "issues" },
    { key: "contributedTo", label: "Contributed to (last year):", value: formatCompactCount(statistics.contributedTo), testId: "contribs" },
  ];
  const rowMarkup = rows
    .map(
      (row, index) => `
    <g transform="translate(25, ${index * 25})">
      <svg data-testid="icon" class="icon" viewBox="0 0 16 16" width="16" height="16"><path fill-rule="evenodd" d="${ICON_PATHS[row.key]}" /></svg>
      <text class="stat bold" x="25" y="12.5">${escapeXml(row.label)}</text>
      <text class="stat bold" x="219.01" y="12.5" data-testid="${row.testId}">${escapeXml(row.value)}</text>
    </g>`,
    )
    .join("");

  return normalizeSvg(`<svg width="467" height="195" viewBox="0 0 467 195" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="titleId descId">
  <title id="titleId">${escapeXml(titleText)}, Rank: ${escapeXml(rank.level)}</title>
  <desc id="descId">${escapeXml(descriptionText)}</desc>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }
    .stat { font: 600 14px 'Segoe UI', Ubuntu, 'Helvetica Neue', Sans-Serif; fill: ${palette.text}; }
    .rank-text { font: 800 24px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.text}; }
    .bold { font-weight: 700; }
    .icon { fill: ${palette.icon}; display: block; }
    .rank-circle-rim { stroke: ${palette.ring}; fill: none; stroke-width: 6; opacity: 0.2; }
    .rank-circle { stroke: ${palette.ring}; fill: none; stroke-width: 6; stroke-linecap: round; stroke-dasharray: ${circumference.toFixed(2)}; stroke-dashoffset: ${strokeOffset.toFixed(2)}; opacity: 0.8; transform-origin: -10px 8px; transform: rotate(-90deg); }
  </style>
  <rect data-testid="card-bg" x="0.5" y="0.5" rx="4.5" height="99%" width="466" stroke="${palette.border}" fill="${palette.background}" stroke-opacity="1" />
  <g data-testid="card-title" transform="translate(25, 35)">
    <text x="0" y="0" class="header" data-testid="header">${escapeXml(titleText)}</text>
  </g>
  <g data-testid="main-card-body" transform="translate(0, 55)">
    <g data-testid="rank-circle" transform="translate(390.5, 47.5)">
      <circle class="rank-circle-rim" cx="-10" cy="8" r="40" />
      <circle class="rank-circle" cx="-10" cy="8" r="40" />
      <text class="rank-text" x="-10" y="8" alignment-baseline="central" dominant-baseline="central" text-anchor="middle" data-testid="level-rank-icon">${escapeXml(rank.level)}</text>
    </g>${rowMarkup}
  </g>
</svg>`);
}

export function renderTopLanguagesCardSvg(languages, username, themeName) {
  const palette = resolveTheme(themeName);
  const selectedLanguages = languages.slice(0, MAX_LANGUAGES);
  const totalBytes = selectedLanguages.reduce((sum, language) => sum + language.size, 0);
  if (selectedLanguages.length === 0 || totalBytes <= 0) {
    throw new Error("Cannot render top languages card without non-empty language totals.");
  }
  let cursorX = 0;
  const barSegments = selectedLanguages.map((language, index) => {
    const isLast = index === selectedLanguages.length - 1;
    const rawWidth = isLast ? BAR_WIDTH - cursorX : (language.size / totalBytes) * BAR_WIDTH;
    const width = Number(Math.max(0, rawWidth).toFixed(2));
    const startX = Number(cursorX.toFixed(2));
    cursorX = Math.min(BAR_WIDTH, cursorX + width);
    return { ...language, startX, width, percentage: ((language.size / totalBytes) * 100).toFixed(2) };
  });
  const descriptionText = barSegments.map((item) => `${item.name} ${item.percentage}%`).join(", ");
  const progressMarkup = barSegments
    .map((item) => `    <rect mask="url(#rect-mask)" data-testid="lang-progress" x="${item.startX.toFixed(2)}" y="0" width="${item.width.toFixed(2)}" height="8" fill="${escapeXml(item.color)}" />`)
    .join("\n");
  const legendMarkup = barSegments
    .map((item, index) => `    <g transform="translate(${index < 3 ? 0 : 150}, ${(index % 3) * 25})"><circle cx="5" cy="6" r="5" fill="${escapeXml(item.color)}" /><text data-testid="lang-name" x="15" y="10" class="lang-name">${escapeXml(item.name)} ${item.percentage}%</text></g>`)
    .join("\n");

  return normalizeSvg(`<svg width="300" height="165" viewBox="0 0 300 165" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="titleId descId">
  <title id="titleId">${escapeXml(username)}'s Most Used Languages</title>
  <desc id="descId">${escapeXml(descriptionText)}</desc>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }
    .lang-name { font: 400 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.text}; }
  </style>
  <rect data-testid="card-bg" x="0.5" y="0.5" rx="4.5" height="99%" width="299" stroke="${palette.border}" fill="${palette.background}" stroke-opacity="1" />
  <g data-testid="card-title" transform="translate(25, 35)">
    <text x="0" y="0" class="header" data-testid="header">Most Used Languages</text>
  </g>
  <g data-testid="main-card-body" transform="translate(0, 55)">
    <svg data-testid="lang-items" x="25">
      <mask id="rect-mask"><rect x="0" y="0" width="${BAR_WIDTH}" height="8" fill="white" rx="5" /></mask>
${progressMarkup}
      <g transform="translate(0, 25)">
${legendMarkup}
      </g>
    </svg>
  </g>
</svg>`);
}

function resolveAccessToken() {
  const configuredToken = process.env.STATS_TOKEN?.trim();
  if (configuredToken) {
    return { token: configuredToken, source: "STATS_TOKEN" };
  }
  const isActionEnvironment = process.env.GITHUB_ACTIONS === "true";
  if (isActionEnvironment) {
    const publicToken = process.env.GITHUB_TOKEN?.trim();
    if (process.env.ALLOW_PUBLIC_ONLY === "true" && publicToken) {
      return { token: publicToken, source: "GITHUB_TOKEN" };
    }
    console.log("::notice::Skipping automatic stats refresh because repository secret STATS_TOKEN is not configured yet. Existing SVG cards were preserved.");
    return null;
  }
  const cliToken = execFileSync("gh", ["auth", "token", "--hostname", "github.com"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!cliToken) {
    throw new Error("No GitHub access token available from STATS_TOKEN or gh CLI.");
  }
  return { token: cliToken, source: "gh-cli" };
}

async function fetchGraphQl(query, variables, token) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(GITHUB_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "headironc-profile-renderer",
          Authorization: `bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        const message = `GitHub GraphQL returned HTTP ${response.status}`;
        if (response.status >= 500 && attempt < MAX_FETCH_ATTEMPTS) {
          lastError = new Error(message);
          continue;
        }
        throw new Error(message);
      }
      const payload = await response.json();
      if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        throw new Error(`GitHub GraphQL error: ${payload.errors[0].message}`);
      }
      if (!payload.data?.user) {
        throw new Error(`GitHub user '${variables.login}' was not found.`);
      }
      return payload.data.user;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("GitHub GraphQL request failed.");
}

async function collectProfileData(username, token) {
  let endCursor = null;
  let userSnapshot = null;
  let stars = 0;
  const languageTotals = new Map();
  while (true) {
    const query = userSnapshot ? REPOSITORIES_PAGE_QUERY : INITIAL_QUERY;
    const pageUser = await fetchGraphQl(query, { login: username, after: endCursor }, token);
    userSnapshot ??= pageUser;
    for (const repository of pageUser.repositories.nodes ?? []) {
      stars += repository.stargazers?.totalCount ?? 0;
      for (const edge of repository.languages?.edges ?? []) {
        const name = edge.node?.name;
        const size = edge.size ?? 0;
        if (!name || size <= 0) {
          continue;
        }
        const existing = languageTotals.get(name);
        languageTotals.set(name, { name, color: edge.node?.color || existing?.color || DEFAULT_LANGUAGE_COLOR, size: (existing?.size ?? 0) + size });
      }
    }
    if (!pageUser.repositories.pageInfo?.hasNextPage) {
      break;
    }
    endCursor = pageUser.repositories.pageInfo.endCursor;
  }
  const contributions = userSnapshot.contributionsCollection;
  const statistics = {
    displayName: userSnapshot.name || userSnapshot.login || username,
    stars,
    commits: (contributions?.totalCommitContributions ?? 0) + (contributions?.restrictedContributionsCount ?? 0),
    pullRequests: userSnapshot.pullRequests?.totalCount ?? 0,
    issues: (userSnapshot.openIssues?.totalCount ?? 0) + (userSnapshot.closedIssues?.totalCount ?? 0),
    reviews: contributions?.totalPullRequestReviewContributions ?? 0,
    followers: userSnapshot.followers?.totalCount ?? 0,
    contributedTo: userSnapshot.repositoriesContributedTo?.totalCount ?? 0,
  };
  statistics.rank = calculateRank({ ...statistics, allCommits: false });
  const languages = [...languageTotals.values()].sort((left, right) => right.size - left.size).slice(0, MAX_LANGUAGES);
  return { statistics, languages };
}

function validateWithXmllint(filePath) {
  try {
    execFileSync("xmllint", ["--noout", filePath], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

async function writeGeneratedCards(assetsDirectory, renderedCards) {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "headironc-stats-"));
  try {
    for (const [fileName, content] of Object.entries(renderedCards)) {
      const stagedPath = path.join(temporaryDirectory, fileName);
      await writeFile(stagedPath, content, "utf8");
      validateWithXmllint(stagedPath);
    }
    await mkdir(assetsDirectory, { recursive: true });
    for (const fileName of Object.keys(renderedCards)) {
      const stagedPath = path.join(temporaryDirectory, fileName);
      const targetPath = path.join(assetsDirectory, fileName);
      try {
        await rename(stagedPath, targetPath);
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "EXDEV") {
          const localTemporaryPath = `${targetPath}.tmp`;
          await copyFile(stagedPath, localTemporaryPath);
          await rename(localTemporaryPath, targetPath);
          await unlink(stagedPath);
        } else {
          throw error;
        }
      }
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function main() {
  const resolved = resolveAccessToken();
  if (!resolved) {
    return;
  }
  const username = process.env.GITHUB_USERNAME?.trim() || DEFAULT_USERNAME;
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { statistics, languages } = await collectProfileData(username, resolved.token);
  const renderedCards = {
    "stats-light.svg": renderStatsCardSvg(statistics, "light"),
    "stats-dark.svg": renderStatsCardSvg(statistics, "dark"),
    "top-langs-light.svg": renderTopLanguagesCardSvg(languages, username, "light"),
    "top-langs-dark.svg": renderTopLanguagesCardSvg(languages, username, "dark"),
  };
  await writeGeneratedCards(path.join(repositoryRoot, "assets"), renderedCards);
  console.log(`Rendered ${Object.keys(renderedCards).length} SVG cards for ${username} via ${resolved.source} (rank ${statistics.rank.level}).`);
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

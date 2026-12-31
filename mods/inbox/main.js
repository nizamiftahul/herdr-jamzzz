// Workspace overview styled after the "Lumina" 2026 layout specimen.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, agents, focused, window, props, exec, run, openOverlay, home, shared, setShared } from "herdr";

const P = {
  ink: "#171717",
  paper: "#fffdf5",
  yellow: "#ffdf38",
  purple: "#c4adff",
  lime: "#ceff75",
  orange: "#ff8d63",
  white: "#ffffff",
  gray: "#f2f2f2",
  line: "#d6d0c2",
};
const MONO = "monospace";

function signature() {
  return JSON.stringify([
    spaces().map((s) => [s.id, s.name, s.active, s.folder, s.branch, s.tabs?.length, s.status]),
    agents().map((a) => [a.address, a.status, a.title, a.space_name, a.tab_name, a.program?.name, a.app]),
    shared("agents.busy")?.key ?? "",
    shared("agents.busy")?.working ?? "",
  ]);
}

function busyWorktrees() {
  const sharedBusy = shared("agents.busy");
  const activeIds = new Set(Array.isArray(sharedBusy?.spaces) ? sharedBusy.spaces : []);
  const doneIds = new Set();
  const all = spaces();
  for (const s of all) {
    if (s.status === "working" || s.status === "blocked") activeIds.add(s.id);
    else if (s.status === "done") doneIds.add(s.id);
  }
  const map = {};
  const add = (s, mode) => {
    const segs = String(s.folder ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
    const leaf = segs[segs.length - 1] ?? "";
    const wi = segs.lastIndexOf("worktrees");
    const repos = new Set();
    if (wi >= 0 && segs[wi + 1]) repos.add(segs[wi + 1].toLowerCase());
    else {
      if (leaf) repos.add(leaf.toLowerCase());
      if (/(?:^|[-_])(?:issue|pr|docs)[-_]\d+/i.test(leaf) && segs.length >= 2) repos.add(segs[segs.length - 2].toLowerCase());
    }
    for (const repo of repos) {
      const holder = map[repo] ??= {
        working: { numbers: new Set(), branches: new Set() },
        done: { numbers: new Set(), branches: new Set() },
      };
      const target = holder[mode];
      for (const text of [leaf, s.name ?? "", s.branch ?? ""]) {
        for (const m of String(text).toLowerCase().matchAll(/(?:^|[\/_-])(?:issue|pr|docs)[-_]?(\d+)(?=$|[\/_-])/g)) {
          target.numbers.add(Number(m[1]));
        }
      }
      if (s.branch) target.branches.add(String(s.branch).toLowerCase());
    }
  };
  for (const s of all) {
    if (activeIds.has(s.id)) add(s, "working");
    else if (doneIds.has(s.id)) add(s, "done");
  }
  return map;
}

function runningWorktree(map, item, kind, linked, meta) {
  const repo = String(item?.repository?.name ?? item?.repository?.nameWithOwner?.split("/").pop() ?? "").toLowerCase();
  const slot = map[repo];
  if (!slot) return null;
  const branch = String((kind === "PR" ? meta?.headRefName : linked?.headRefName) ?? "").toLowerCase();
  const hits = (entry) => entry.numbers.has(item.number) || Boolean(linked && entry.numbers.has(linked.number))
    || Boolean(branch && entry.branches.has(branch));
  if (hits(slot.working)) return "working";
  return hits(slot.done) ? "done" : null;
}

function branchRefsIssue(branch, number) {
  const n = String(number);
  if (!branch) return false;
  return new RegExp(`(?:^|[\\/_-])(?:feat|fix|chore|docs|refactor|test|ci|build|perf|style|revert|issue|bug)[\\/_-]${n}(?=$|[\\/_-])`, "i").test(branch)
    || new RegExp(`(?:^|[\\/])${n}(?:$|[\\/_-])`).test(branch);
}

function textRefsIssue(text, number) {
  if (!text) return false;
  return new RegExp(`(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|references?|related(?:\\s+to)?)\\s*:?\\s*#${String(number)}(?![0-9])`, "i").test(text);
}

function linkOpenPullRequests(issues, prs, prMeta, linkedPrs) {
  const open = [];
  const seen = new Set();
  for (const pr of prs) {
    if (!pr?.repository?.nameWithOwner || typeof pr.number !== "number") continue;
    const key = issueKey(pr);
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = prMeta[key] ?? null;
    open.push({ pr, meta, branch: String(meta?.headRefName ?? pr.headRefName ?? "") });
  }
  const out = { ...linkedPrs };
  const seenIssues = new Set();
  for (const issue of issues) {
    if (!issue?.repository?.nameWithOwner || typeof issue.number !== "number") continue;
    const key = issueKey(issue);
    if (seenIssues.has(key)) continue;
    seenIssues.add(key);
    if (out[key]?.state === "OPEN") continue;
    const repo = issue.repository.nameWithOwner.toLowerCase();
    const hit = open.find(({ pr, branch }) => String(pr.repository?.nameWithOwner ?? "").toLowerCase() === repo
      && (branchRefsIssue(branch, issue.number) || textRefsIssue(pr.title, issue.number) || textRefsIssue(pr.body, issue.number)));
    if (!hit) continue;
    out[key] = {
      number: hit.pr.number,
      title: hit.pr.title,
      url: hit.pr.url,
      state: "OPEN",
      isDraft: Boolean(hit.pr.isDraft ?? hit.meta?.isDraft),
      headRefName: hit.branch || null,
      ci: hit.meta?.ci ?? null,
      ciProgress: hit.meta?.ciProgress ?? null,
    };
  }
  return out;
}

function recommendIssue(assignedIssues, createdIssues, linkedPrs, busy) {
  const candidates = new Map();
  const add = (item, assigned) => {
    if (!item || typeof item.number !== "number") return;
    const key = issueKey(item);
    if (candidates.has(key)) return;
    const linked = linkedPrs[key];
    if (linked && linked.state === "OPEN") return;
    const repo = String(item.repository?.name ?? "").toLowerCase();
    if (busy?.[repo]?.working?.numbers?.has(item.number)) return;
    const labels = (Array.isArray(item.labels) ? item.labels : [])
      .map((label) => String(label?.name ?? "").trim()).filter(Boolean);
    const urgent = labels.find((name) => /(?:^|[^a-z])(critical|urgent|high|p[01])(?:$|[^a-z])/i.test(name)) ?? null;
    const bug = labels.find((name) => /(?:^|[^a-z])(bug|security)(?:$|[^a-z])/i.test(name)) ?? null;
    const updated = Date.parse(item.updatedAt ?? "");
    const days = Number.isFinite(updated) ? Math.max(0, (Date.now() - updated) / 86400000) : 999;
    const score = (assigned ? 5 : 1) + (urgent ? 4 : 0) + (bug ? 2 : 0) + (days <= 3 ? 1 : days <= 14 ? 0.5 : 0);
    candidates.set(key, { item, assigned, urgent, bug, recent: days <= 3, score, updated: Number.isFinite(updated) ? updated : 0 });
  };
  for (const issue of assignedIssues ?? []) add(issue, true);
  for (const issue of createdIssues ?? []) add(issue, false);
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || b.updated - a.updated || a.item.number - b.item.number);
  const top = ranked[0];
  if (!top) return null;
  const reasons = [top.assigned ? "ditugaskan" : "issue saya"];
  if (top.urgent) reasons.push(top.urgent.toLowerCase());
  if (top.bug) reasons.push(top.bug.toLowerCase());
  reasons.push("belum ada PR");
  if (top.recent) reasons.push("baru update");
  return { ...top, reasons };
}

function hard(wrap, content, offset = 4) {
  return wrap.relative().pb(offset).pr(offset)
    .child(div().absolute().top(offset).left(offset).right(0).bottom(0).bg(P.ink))
    .child(div().relative().w_full().child(content));
}

function mono(text, size = 11, extra) {
  let el = div().font_family(MONO).text_size(size).child(text);
  return extra ? extra(el) : el;
}

function ghIcon(kind, size = 16) {
  return svg(`mods/inbox/${kind === "PR" ? "pr" : "issue"}.svg`).size(size).flex_none().text_color(P.ink);
}

function pulseDot() {
  return div().size(8).rounded(4).flex_none().bg("#35b948")
    .loop("opacity", { from: 0.35, to: 1, period: 1400 });
}

const GH_FIELDS = "number,title,repository,url,updatedAt,labels";
const PR_FIELDS = `${GH_FIELDS},isDraft,body`;
const GH_LIMIT = 50;
const GH_PREVIEW = 5;
const GH_REFRESH_MS = 120000;
const CODEX_REFRESH_MS = 60000;

function resetIn(ts) {
  if (!ts) return "";
  const ms = ts * 1000 - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 60000) return "sebentar";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 48) return `${hours}j${rest ? ` ${rest}m` : ""}`;
  const days = Math.floor(hours / 24);
  const rem = hours % 24;
  return `${days}h${rem ? ` ${rem}j` : ""}`;
}

function usageWindowLabel(win, fallback) {
  const mins = Number(win?.mins ?? 0);
  if (mins === 300) return "5J";
  if (mins === 10080) return "7H";
  if (mins >= 1440) return `${Math.round(mins / 1440)}H`;
  if (mins >= 60) return `${Math.round(mins / 60)}J`;
  return fallback;
}

function usageWindowName(win) {
  const mins = Number(win?.mins ?? 0);
  if (mins === 300) return "5 jam";
  if (mins === 10080) return "7 hari";
  if (mins >= 1440) return `${Math.round(mins / 1440)} hari`;
  if (mins >= 60) return `${Math.round(mins / 60)} jam`;
  return "batas";
}

function usageDetail(win, fallback) {
  if (!win || !Number.isFinite(Number(win.pct))) return null;
  const pct = Math.max(0, Math.min(100, Math.round(Number(win.pct))));
  const reset = win.resetsAt ? ` · reset ${resetIn(win.resetsAt)}` : "";
  return `${usageWindowName(win)} (${usageWindowLabel(win, fallback)}): ${pct}% terpakai · sisa ${100 - pct}%${reset}`;
}

function usageStrip(label, win) {
  if (!win || !Number.isFinite(Number(win.pct))) return div();
  const pct = Math.max(0, Math.min(100, Math.round(Number(win.pct))));
  const color = pct >= 90 ? P.orange : pct >= 70 ? P.yellow : P.lime;
  const segments = Number(win.mins) === 10080 ? 7 : 5;
  const filled = pct <= 0 ? 0 : Math.max(1, Math.min(segments, Math.round(segments * pct / 100)));
  const cellWidth = segments === 7 ? 5 : 6;
  return h_flex().items_center().gap(4)
    .child(h_flex().items_center().gap(2)
      .children(Array.from({ length: segments }, (_, i) =>
        div().w(cellWidth).h(8).border_1().border_color(P.ink).bg(i < filled ? color : P.gray))))
    .child(mono(`${label} ${pct}%`, 10.5, (el) => el.font_weight(700)));
}

function chip(text, bg, tip, surface) {
  const clash = Boolean(surface) && surface.toLowerCase() === bg.toLowerCase();
  const fill = clash ? P.ink : bg;
  let el = div().px(4).py(1).bg(fill).text_color(clash ? P.white : P.ink).border_2().border_color(P.ink)
    .font_family(MONO).font_weight(700).text_size(10);
  if (tip) el = el.tooltip(tip);
  return el.child(text);
}

function labelChip(label) {
  const name = String(label?.name ?? "").trim();
  if (!name) return div();
  const color = /^[0-9a-f]{6}$/i.test(label.color ?? "") ? `#${label.color}` : P.line;
  let el = h_flex().items_center().gap(4).px(4).py(1).bg(P.white)
    .border_1().border_color(P.line).text_color(P.ink)
    .font_family(MONO).font_weight(600).text_size(9)
    .child(div().size(6).rounded(3).flex_none().bg(color))
    .child(name);
  if (label.description) el = el.tooltip(`${name}: ${label.description}`);
  else el = el.tooltip(name);
  return el;
}

function linkedPrChip(pr, surface) {
  const clash = Boolean(surface) && surface.toLowerCase() === P.lime.toLowerCase();
  const fill = clash ? P.ink : P.lime;
  const ink = clash ? P.white : P.ink;
  return h_flex().items_center().gap(3).px(4).py(1).bg(fill).border_2().border_color(P.ink)
    .font_family(MONO).font_weight(700).text_size(10).text_color(ink)
    .tooltip(`${pr.isDraft ? "Draft PR" : "PR"} #${pr.number} (${pr.state}): ${pr.title}`)
    .child(svg("mods/inbox/pr.svg").size(11).flex_none().text_color(ink))
    .child(`${pr.isDraft ? "DRAFT " : ""}#${pr.number}`);
}

const CI_FAIL = new Set(["FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "CANCELLED", "STARTUP_FAILURE", "STALE"]);

function parseCiChecks(rollup) {
  const nodes = rollup?.contexts?.nodes ?? [];
  const checks = nodes.map((node) => {
    if (node?.__typename === "StatusContext") {
      const state = node.state ?? "PENDING";
      return { name: node.context ?? "status", state: state === "SUCCESS" ? "done" : state === "PENDING" || state === "EXPECTED" ? "queued" : "failed" };
    }
    const status = node?.status ?? "";
    const conclusion = node?.conclusion ?? "";
    let state = "queued";
    if (status === "COMPLETED") state = conclusion === "SKIPPED" ? "skipped" : CI_FAIL.has(conclusion) ? "failed" : "done";
    else if (status === "IN_PROGRESS") state = "running";
    return { name: node?.name ?? "check", state };
  });
  const active = checks.filter((check) => check.state !== "skipped");
  const done = active.filter((check) => check.state === "done").length;
  const failed = active.filter((check) => check.state === "failed").length;
  const running = active.filter((check) => check.state === "running").length;
  const finished = done + failed;
  return {
    checks,
    total: active.length,
    done: finished,
    finished,
    failed,
    running,
    queued: active.length - finished - running,
    skipped: checks.length - active.length,
    step: Math.min(active.length, finished + (running > 0 ? 1 : 0)),
  };
}

function ciTooltip(ci, progress) {
  const p = progress ?? { checks: [], total: 0, finished: 0, running: 0, queued: 0 };
  if (!p.total) return `CI: ${ci}`;
  const summary = [`${p.finished}/${p.total} selesai`, p.running ? `${p.running} jalan` : null, p.queued ? `${p.queued} antre` : null, p.skipped ? `${p.skipped} dilewati` : null].filter(Boolean).join(" · ");
  const lines = p.checks.map((check) => {
    const mark = check.state === "done" ? "✓" : check.state === "failed" ? "×" : check.state === "running" ? "◐" : check.state === "skipped" ? "–" : "·";
    return `${mark} ${check.name}: ${check.state}`;
  });
  return `CI ${ci} · ${summary}${lines.length ? `\n${lines.join("\n")}` : ""}`;
}

function ciBadge(ci, progress, surface) {
  if (!ci) return null;
  const ok = ci === "SUCCESS";
  const failed = ci === "FAILURE" || ci === "ERROR";
  const bg = ok ? P.lime : failed ? P.orange : P.yellow;
  const clash = Boolean(surface) && surface.toLowerCase() === bg.toLowerCase();
  const fill = clash ? P.ink : bg;
  const fg = clash ? P.white : P.ink;
  const p = progress ?? { checks: [], total: 0, finished: 0, running: 0 };
  const terminal = ok || failed;
  const number = terminal ? p.finished : p.step ?? 0;
  const label = p.total > 0
    ? `CI ${number}/${p.total}${ok ? " ✓" : failed ? " ×" : ""}`
    : `CI ${ok ? "✓" : failed ? "×" : "…"}`;
  const segs = p.checks.filter((check) => check.state !== "skipped").slice(0, 10).map((check) => {
    const seg = div().w(3).h(8).flex_none().border_1().border_color(P.ink);
    if (check.state === "done" || check.state === "failed") return seg.bg(fg);
    if (check.state === "running") return seg.bg(clash ? P.yellow : P.orange).loop("opacity", { from: 0.35, to: 1, period: 900 });
    return seg.bg(P.white);
  });
  const row = h_flex().items_center().gap(4).px(4).py(1).bg(fill).text_color(fg)
    .border_2().border_color(P.ink).font_family(MONO).font_weight(700).text_size(10)
    .tooltip(ciTooltip(ci, p));
  if (segs.length > 0) row.child(h_flex().items_center().gap(1).children(segs));
  return row.child(label);
}

function clockTime(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const dateShort = (iso) => (typeof iso === "string" ? iso.slice(0, 10) : "");
const issueNumberBranch = (branch, number) =>
  typeof branch === "string" && new RegExp(`(^|[\\/_-])#?${number}($|[\\/_-])`).test(branch);

const TITLE_PREFIX = /^\[?(feat|fix|bug|docs?|chore|refactor|tests?|ci|build|perf|style)\]?(?:\([^)]+\))?[:\s-]+/i;
function branchPrefix(title, labels) {
  const matched = TITLE_PREFIX.exec(String(title ?? "").trim());
  if (matched) {
    const kind = matched[1].toLowerCase();
    if (kind === "bug") return "fix";
    if (kind === "doc") return "docs";
    if (kind === "test") return "test";
    return kind;
  }
  const names = (Array.isArray(labels) ? labels : [])
    .map((label) => String(typeof label === "string" ? label : label?.name ?? "").toLowerCase())
    .join(" ");
  if (/\b(bug|fix)\b/.test(names)) return "fix";
  if (/\bdocs?\b|documentation/.test(names)) return "docs";
  if (/\brefactor\b/.test(names)) return "refactor";
  if (/\btests?\b/.test(names)) return "test";
  if (/(^|[^a-z])ci([^a-z]|$)|continuous/.test(names)) return "ci";
  if (/\bperf(ormance)?\b/.test(names)) return "perf";
  if (/\bbuild\b|dependenc|\bdeps\b/.test(names)) return "build";
  if (/\bchore\b|maintenance/.test(names)) return "chore";
  return "feat";
}
function branchTitleSlug(title) {
  const words = String(title ?? "").trim()
    .replace(TITLE_PREFIX, "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").split("-").filter(Boolean);
  const out = [];
  for (const word of words) {
    if (out.length >= 4) break;
    const next = [...out, word].join("-");
    if (out.length && next.length > 42) break;
    out.push(word);
  }
  while (out.length > 2 && /^(dan|atau|untuk|dengan|dari|yang|di|ke|and|or|for|with|from|the|to|in)$/.test(out[out.length - 1])) out.pop();
  return out.join("-").slice(0, 48) || "task";
}
const githubBranch = (number, info) => {
  const title = info?.title ?? "";
  return `${branchPrefix(title, info?.labels)}/${number}-${branchTitleSlug(title)}`;
};

function worktreePrompt(d) {
  const number = d.item?.number ?? d.info?.number ?? "";
  const url = d.info?.url ?? d.item?.url ?? "";
  const head = `${d.kind === "PR" ? "Review PR" : "Kerjakan issue"} #${number}`;
  return url ? `${head}\n${url}` : head;
}

async function listWorktrees(repoDir) {
  const r = await exec("git", ["-C", repoDir, "worktree", "list", "--porcelain"], { timeout: 10000 }).catch(() => null);
  if (!r || r.code !== 0) return [];
  const out = [];
  for (const block of (r.stdout ?? "").split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch });
  }
  return out;
}

async function fetchComments(repo, number) {
  const r = await exec("gh", ["api", `repos/${repo}/issues/${number}/comments?per_page=20&sort=created&direction=desc`,
    "--jq", "map({author: .user.login, body, createdAt: .created_at, url: .html_url})"], { timeout: 15000 }).catch(() => null);
  if (!r || r.code !== 0) return [];
  try {
    const list = JSON.parse(r.stdout || "[]");
    return Array.isArray(list) ? list.reverse() : [];
  } catch {
    return [];
  }
}

async function ghSearch(kind, extra, fields = GH_FIELDS) {
  const r = await exec("gh", ["search", kind, ...extra, "--state=open", `--limit=${GH_LIMIT}`, "--sort=updated", "--order=desc", `--json=${fields}`], { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || "gh gagal").trim().split("\n").pop() || "gh gagal");
  const rows = JSON.parse(r.stdout || "[]");
  return Array.isArray(rows) ? rows : [];
}

function issueKey(issue) {
  return `${issue.repository?.nameWithOwner?.toLowerCase() ?? ""}#${issue.number}`;
}

async function ghLinkedPrs(issues) {
  const unique = new Map();
  for (const issue of issues) {
    const repo = issue.repository?.nameWithOwner;
    if (!repo || typeof issue.number !== "number") continue;
    const key = issueKey(issue);
    if (!unique.has(key)) unique.set(key, { key, repo, number: issue.number });
  }
  if (unique.size === 0) return {};
  const fields = [...unique.values()].map((issue, i) => {
    const [owner, name] = issue.repo.split("/");
    return `i${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issue(number: ${issue.number}) { closedByPullRequestsReferences(first: 5) { nodes { number title url state isDraft headRefName baseRefName commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } } }`;
  });
  const r = await exec("gh", ["api", "graphql", "-f", `query=query { ${fields.join(" ")} }`], { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || "gh graphql gagal").trim().split("\n").pop() || "gh graphql gagal");
  const data = JSON.parse(r.stdout || "{}")?.data ?? {};
  const linked = {};
  let i = 0;
  for (const issue of unique.values()) {
    const nodes = data[`i${i}`]?.issue?.closedByPullRequestsReferences?.nodes ?? [];
    i += 1;
    const prs = nodes.filter((pr) => pr && typeof pr.number === "number").map((pr) => ({
      ...pr,
      ci: pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
    }));
    if (prs.length === 0) continue;
    prs.sort((a, b) => (a.state === "OPEN" ? 0 : 1) - (b.state === "OPEN" ? 0 : 1));
    linked[issue.key] = prs[0];
  }
  return linked;
}

async function ghPrMeta(prs) {
  const unique = new Map();
  for (const pr of prs) {
    const repo = pr.repository?.nameWithOwner;
    if (!repo || typeof pr.number !== "number") continue;
    const key = issueKey(pr);
    if (!unique.has(key)) unique.set(key, { key, repo, number: pr.number });
  }
  if (unique.size === 0) return {};
  const fields = [...unique.values()].map((pr, i) => {
    const [owner, name] = pr.repo.split("/");
    return `p${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequest(number: ${pr.number}) { reviewDecision isDraft mergeStateStatus headRefName baseRefName commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 50) { totalCount nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } } } }`;
  });
  const r = await exec("gh", ["api", "graphql", "-f", `query=query { ${fields.join(" ")} }`], { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || "gh graphql gagal").trim().split("\n").pop() || "gh graphql gagal");
  const data = JSON.parse(r.stdout || "{}")?.data ?? {};
  const meta = {};
  let i = 0;
  for (const pr of unique.values()) {
    const node = data[`p${i}`]?.pullRequest;
    i += 1;
    if (!node) continue;
    const rollup = node.commits?.nodes?.[0]?.commit?.statusCheckRollup ?? null;
    meta[pr.key] = {
      reviewDecision: node.reviewDecision ?? null,
      isDraft: Boolean(node.isDraft),
      mergeStateStatus: node.mergeStateStatus ?? null,
      ci: rollup?.state ?? null,
      ciProgress: parseCiChecks(rollup),
      headRefName: node.headRefName ?? null,
      baseRefName: node.baseRefName ?? null,
    };
  }
  return meta;
}

export default class Inbox extends View {
  init(_props, cx) {
    this.sig = signature();
    this.github = { issuesCreated: [], issuesAssigned: [], prs: [], reviews: [] };
    this.linkedPrs = {};
    this.prMeta = {};
    this.githubLoaded = false;
    this.githubError = null;
    this.githubLoading = false;
    this.githubAt = 0;
    this.codex = null;
    this.codexError = null;
    this.codexLoading = false;
    this.codexAt = 0;
    this.detail = null;
    this.detailSeq = 0;
    this.project = "all";
    this.expanded = new Set();
    this.repoCache = new Map();
    this.spaceId = spaces().find((s) => s.active)?.id ?? null;
    this.loadGithub(cx);
    this.loadCodex(cx);
    cx.timer.every(1000, (cx) => {
      if (window()?.active === false) return;
      const activeId = spaces().find((s) => s.active)?.id ?? null;
      if (activeId !== this.spaceId) {
        this.spaceId = activeId;
        if (this.detail) this.detail = null;
      }
      const next = signature();
      const changed = next !== this.sig;
      if (changed) this.sig = next;
      if (!this.githubLoading && Date.now() - this.githubAt >= GH_REFRESH_MS) {
        this.loadGithub(cx);
        cx.notify();
      }
      if (!this.codexLoading && Date.now() - this.codexAt >= CODEX_REFRESH_MS) {
        this.loadCodex(cx);
      }
      if (changed) cx.notify();
    });
  }

  loadCodex(cx) {
    if (this.codexLoading) return;
    this.codexLoading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", [`${home()}/.config/herdr-app/mods/inbox/codex_usage.py`], { timeout: 12000 });
        if (r.code !== 0) throw new Error((r.stderr || "codex usage gagal").trim().split("\n").pop() || "codex usage gagal");
        const data = JSON.parse(r.stdout || "null");
        if (!data?.primary) throw new Error("rate limit Codex kosong");
        this.codex = data;
        this.codexError = null;
      } catch (error) {
        this.codexError = String(error?.message || error);
      } finally {
        this.codexLoading = false;
        this.codexAt = Date.now();
        cx.notify();
      }
    });
  }

  loadGithub(cx) {
    if (this.githubLoading) return;
    this.githubLoading = true;
    cx.spawn(async (cx) => {
      try {
        const [issuesCreated, issuesAssigned, prs, reviews] = await Promise.all([
          ghSearch("issues", ["--author=@me"]),
          ghSearch("issues", ["--assignee=@me"]),
          ghSearch("prs", ["--author=@me"], PR_FIELDS),
          ghSearch("prs", ["--review-requested=@me"], PR_FIELDS),
        ]);
        const [baseLinked, prMeta] = await Promise.all([
          ghLinkedPrs([...issuesCreated, ...issuesAssigned]).catch(() => ({})),
          ghPrMeta([...prs, ...reviews]).catch(() => ({})),
        ]);
        const linkedPrs = linkOpenPullRequests([...issuesCreated, ...issuesAssigned], [...prs, ...reviews], prMeta, baseLinked);
        this.github = { issuesCreated, issuesAssigned, prs, reviews };
        this.linkedPrs = linkedPrs;
        this.prMeta = prMeta;
        this.githubError = null;
        this.publishInbox();
      } catch (error) {
        this.githubError = String(error?.message || error);
      } finally {
        this.githubLoaded = true;
        this.githubLoading = false;
        this.githubAt = Date.now();
        cx.notify();
      }
    });
  }

  publishInbox() {
    const repos = {};
    const running = (ci) => Boolean(ci) && ci !== "SUCCESS" && ci !== "FAILURE" && ci !== "ERROR";
    const add = (item, pr) => {
      const full = item?.repository?.nameWithOwner;
      if (!full || typeof item.number !== "number") return;
      const name = String(item.repository?.name ?? full.split("/").pop() ?? "").toLowerCase();
      const slot = repos[name] ??= { numbers: [], branches: [], ciNumbers: [], ciBranches: [] };
      slot.numbers.push(item.number);
      if (pr && typeof pr.number === "number") slot.numbers.push(pr.number);
      if (pr?.headRefName) slot.branches.push(String(pr.headRefName).toLowerCase());
      if (running(pr?.ci)) {
        slot.ciNumbers.push(item.number);
        if (pr && typeof pr.number === "number") slot.ciNumbers.push(pr.number);
        if (pr?.headRefName) slot.ciBranches.push(String(pr.headRefName).toLowerCase());
      }
    };
    for (const item of [...this.github.issuesCreated, ...this.github.issuesAssigned]) {
      add(item, this.linkedPrs[issueKey(item)] ?? null);
    }
    for (const item of [...this.github.prs, ...this.github.reviews]) {
      add(item, this.prMeta[issueKey(item)] ?? null);
    }
    for (const slot of Object.values(repos)) {
      slot.numbers = [...new Set(slot.numbers)];
      slot.branches = [...new Set(slot.branches)];
      slot.ciNumbers = [...new Set(slot.ciNumbers)];
      slot.ciBranches = [...new Set(slot.ciBranches)];
    }
    setShared("inbox.active", { at: Date.now(), repos });
  }

  toggleCard(key) {
    if (this.expanded.has(key)) this.expanded.delete(key);
    else this.expanded.add(key);
  }

  prState(item) {
    const meta = this.prMeta[issueKey(item)] ?? null;
    const draft = Boolean(meta?.isDraft ?? item.isDraft);
    const ci = meta?.ci ?? null;
    const ciProgress = meta?.ciProgress ?? null;
    const review = meta?.reviewDecision ?? null;
    return {
      draft,
      ci,
      ciProgress,
      review,
      ready: !draft && meta?.mergeStateStatus === "CLEAN" && ci === "SUCCESS" && (review === "APPROVED" || review === null),
    };
  }

  repoRoots() {
    if (!this.repoRootsPromise) {
      const skip = ["node_modules", ".cache", ".local", ".config", ".npm", ".nvm", ".gradle", ".rustup", ".cargo", ".vscode", ".codex", ".claude", ".pi"];
      const args = [home(), "-maxdepth", "5", "-type", "d", "("];
      skip.forEach((name, i) => {
        if (i) args.push("-o");
        args.push("-name", name);
      });
      args.push(")", "-prune", "-o", "-type", "d", "-name", ".git", "-print");
      this.repoRootsPromise = exec("find", args, { timeout: 12000 })
        .then((r) => String(r.stdout ?? "").split("\n").map((l) => l.replace(/\/\.git$/, "")).filter(Boolean))
        .catch(() => []);
    }
    return this.repoRootsPromise;
  }

  async resolveRepo(repo) {
    if (!repo) return null;
    if (this.repoCache.has(repo)) return this.repoCache.get(repo);
    const [, name] = repo.split("/");
    if (!name) return null;
    const dirs = [];
    const add = (p) => {
      if (typeof p === "string" && p && !dirs.includes(p)) dirs.push(p);
    };
    const f = focused();
    const fp = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
    add(fp?.cwd);
    for (const p of panes()) add(p.cwd);
    for (const s of spaces()) add(s.folder);
    add(`${home()}/Documents/${name}`);
    add(`${home()}/${name}`);
    let fallback = null;
    const wanted = repo.toLowerCase();
    const inspect = async (dirs) => {
      for (const dir of dirs) {
        const top = await exec("git", ["-C", dir, "rev-parse", "--show-toplevel"], { timeout: 8000 }).catch(() => null);
        if (!top || top.code !== 0) continue;
        const root = (top.stdout ?? "").trim();
        if (!root) continue;
        const remote = await exec("git", ["-C", root, "remote", "get-url", "origin"], { timeout: 8000 }).catch(() => null);
        const url = (remote?.stdout ?? "").trim().toLowerCase().replace(/\.git$/, "");
        if (url.endsWith(`/${wanted}`) || url === wanted) return root;
        if (!fallback && root.replace(/\\/g, "/").split("/").pop().toLowerCase() === name.toLowerCase()) fallback = root;
      }
      return null;
    };
    let found = await inspect(dirs);
    if (!found) found = await inspect(await this.repoRoots());
    this.repoCache.set(repo, found ?? fallback);
    return found ?? fallback;
  }

  openDetail(item, kind, cx) {
    const seq = ++this.detailSeq;
    const key = issueKey(item);
    const linked = kind === "ISSUE" ? this.linkedPrs[key] ?? null : null;
    const base = {
      kind, item, loading: true, error: null, info: null,
      repoDir: null, existing: null, suggestedBranch: null, comments: [],
      linked, ps: kind === "PR" ? this.prState(item) : null,
    };
    this.detail = base;
    cx.notify();
    cx.spawn(async (cx) => {
      let next;
      try {
        const repo = item.repository?.nameWithOwner;
        if (!repo) throw new Error("Repository item tidak diketahui.");
        const fields = kind === "PR"
          ? "number,title,body,state,url,author,createdAt,updatedAt,labels,assignees,isDraft,headRefName,baseRefName,reviewDecision,mergeStateStatus"
          : "number,title,body,state,url,author,createdAt,updatedAt,labels,assignees";
        const [r, comments] = await Promise.all([
          exec("gh", [kind === "PR" ? "pr" : "issue", "view", String(item.number), "--repo", repo, "--json", fields], { timeout: 30000 }),
          fetchComments(repo, item.number),
        ]);
        if (r.code !== 0) throw new Error((r.stderr || "gh gagal").trim().split("\n").pop() || "gh gagal");
        const info = JSON.parse(r.stdout || "{}");
        const repoDir = await this.resolveRepo(repo);
        let existing = null;
        const branch = kind === "PR"
          ? info.headRefName || this.prMeta[key]?.headRefName || null
          : linked?.headRefName || null;
        let suggestedBranch = branch || githubBranch(item.number, info);
        if (repoDir) {
          const checkouts = await listWorktrees(repoDir);
          const expected = `${kind === "PR" ? "pr" : "issue"}-${item.number}`;
          existing = checkouts.find((c) => c.branch && (
            (branch && c.branch === branch) ||
            c.branch === expected ||
            issueNumberBranch(c.branch, item.number)
          )) ?? null;
        }
        next = { ...base, loading: false, info, comments, repoDir, existing, suggestedBranch };
      } catch (error) {
        next = { ...base, loading: false, error: String(error?.message || error) };
      }
      if (seq !== this.detailSeq) return;
      this.detail = next;
      cx.notify();
    });
  }

  closeDetail(cx) {
    this.detailSeq += 1;
    this.detail = null;
    cx.notify();
  }

  createWorktree() {
    const d = this.detail;
    if (!d?.repoDir) return;
    openOverlay({
      mod: "worktree", kind: "dialog", width: 520, height: 500,
      props: {
        folder: d.repoDir, action: "new", initial: d.suggestedBranch || "",
        agentPicker: true, task: worktreePrompt(d),
      },
    });
  }

  openExistingWorktree(cx) {
    const path = this.detail?.existing?.path;
    if (!path) return;
    const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
    const target = norm(path);
    const allPanes = panes();
    const space = spaces().find((s) => {
      const tabs = new Set((s.tabs ?? []).map((t) => t.id));
      return allPanes.some((p) => {
        if (!tabs.has(p.tab)) return false;
        const cwd = norm(p.cwd);
        return cwd === target || cwd.startsWith(`${target}/`);
      });
    });
    if (space) run("space.select", { id: space.id });
    else run("space.new", { folder: path, machine: "" });
    this.closeDetail(cx);
  }

  renderDetail(cx) {
    const d = this.detail;
    if (!d) return div();
    const { kind, item, info } = d;
    const ps = kind === "PR" ? this.prState(item) : d.ps;
    const repo = info?.repository?.nameWithOwner ?? item.repository?.nameWithOwner ?? "—";
    const title = info?.title ?? item.title;
    const labels = Array.isArray(info?.labels)
      ? info.labels.filter((l) => String(l?.name ?? "").trim())
      : Array.isArray(item.labels)
        ? item.labels.filter((l) => String(l?.name ?? "").trim())
        : [];
    const button = (label, bg, tip, onPress, disabled = false) => h_flex().items_center().justify_center()
      .px(10).py(6).bg(disabled ? P.gray : bg).border_2().border_color(P.ink)
      .cursor_pointer().hover((s) => s.opacity(disabled ? 1 : 0.85)).tooltip(tip)
      .on_click((_e, cx) => {
        if (disabled) return;
        cx.stop_propagation();
        onPress(cx);
      })
      .child(mono(label, 12, (el) => el.font_weight(700)));
    const pill = (text, tip, bg = P.white) => {
      let el = div().px(5).py(1).bg(bg).border_1().border_color(P.line)
        .font_family(MONO).font_weight(600).text_size(10.5).child(text);
      if (tip) el = el.tooltip(tip);
      return el;
    };
    const stateBg = (state) => {
      const value = String(state ?? "").toUpperCase();
      if (value === "OPEN") return P.lime;
      if (value === "MERGED") return P.purple;
      return P.orange;
    };
    const header = h_flex().flex_none().px(10).py(9).gap(8).items_center().bg(P.yellow)
      .border_b(2).border_color(P.ink)
      .child(button("← KEMBALI", P.white, "Tutup detail", (cx) => this.closeDetail(cx)))
      .child(div().size(30).flex_none().flex().items_center().justify_center().bg(P.white)
        .border_2().border_color(P.ink).child(ghIcon(kind, 18)))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(mono(`${repo} #${item.number}`, 12.5, (el) => el.font_weight(700).truncate()))
        .child(mono(kind === "PR" ? "PULL REQUEST" : "ISSUE", 9.5, (el) => el.opacity(0.65))))
      .child(button("GITHUB ↗", P.white, "Buka di GitHub", (cx) => cx.open_url(info?.url || item.url)));

    const meta = v_flex().flex_none().px(12).py(11).gap(8).bg(P.white).border_b(2).border_color(P.ink)
      .child(div().font_weight(700).text_size(21).line_height("27px").child(title))
      .child(h_flex().flex_wrap().gap(5).items_center()
        .child(chip(kind === "PR" ? "PR" : "ISSUE", kind === "PR" ? P.orange : P.purple, null, P.white))
        .when(Boolean(info?.state), (el) => el.child(chip(String(info.state), stateBg(info.state), "State", P.white)))
        .when(Boolean(info?.author?.login), (el) => el.child(pill(`@${info.author.login}`, "Author")))
        .when(Boolean(info?.updatedAt), (el) => el.child(pill(`updated ${dateShort(info.updatedAt)}`, "Terakhir diperbarui")))
        .when(kind === "PR" && Boolean(info?.headRefName), (el) => el.child(pill(`${info.headRefName} → ${info.baseRefName ?? "?"}`, "Branch PR"))));
    if (kind === "PR" && ps) {
      const ci = ps.ci;
      const review = ps.review;
      const ciView = ciBadge(ci, ps.ciProgress, P.white);
      const reviewLabel = review === "APPROVED" ? "REVIEW ✓" : review === "CHANGES_REQUESTED" ? "REVIEW ×" : review === "REVIEW_REQUIRED" ? "REVIEW …" : null;
      const reviewBg = review === "APPROVED" ? P.lime : review === "CHANGES_REQUESTED" ? P.orange : P.yellow;
      const statusRow = h_flex().flex_wrap().gap(4).items_center()
        .when(ps.ready, (el) => el.child(chip("READY", P.lime, "Siap merge", P.white)))
        .when(ps.draft, (el) => el.child(chip("DRAFT", P.white, "Draft PR", P.white)))
        .when(Boolean(ciView), (el) => el.child(ciView))
        .when(Boolean(reviewLabel), (el) => el.child(chip(reviewLabel, reviewBg, `Review: ${review}`, P.white)));
      meta.child(statusRow);
    }
    if (labels.length > 0) {
      meta.child(h_flex().flex_wrap().gap(4).items_center().children(labels.map(labelChip)));
    }
    if (kind === "ISSUE" && d.linked) {
      meta.child(h_flex().flex_wrap().gap(4).items_center()
        .child(mono("LINKED", 12, (el) => el.opacity(0.75)))
        .child(chip(`${d.linked.isDraft ? "DRAFT " : ""}PR #${d.linked.number}`, P.lime, d.linked.title, P.white)
          .cursor_pointer().hover((s) => s.opacity(0.85))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            cx.open_url(d.linked.url);
          })));
    }

    if (!d.loading && !d.error) {
      if (!d.repoDir) {
        meta.child(h_flex().p(8).bg(P.white).border_2().border_color(P.ink)
          .child(mono("REPO LOKAL TIDAK DITEMUKAN", 10.5, (el) => el.font_weight(700).opacity(0.6))));
      } else if (d.existing) {
        meta.child(h_flex().gap(8).items_center().p(8).bg(P.white).border_2().border_color(P.ink)
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(mono("WORKTREE SUDAH ADA", 9.5, (el) => el.font_weight(700).opacity(0.65)))
            .child(mono(d.existing.branch ?? "detached", 12.5, (el) => el.font_weight(700).truncate())
              .tooltip(d.existing.path)))
          .child(button("OPEN WORKTREE", P.lime, `Buka ${d.existing.path}`, (cx) => this.openExistingWorktree(cx))));
      } else {
        meta.child(h_flex().gap(8).items_center().p(8).bg(P.white).border_2().border_color(P.ink)
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(mono("BUAT WORKTREE BARU", 9.5, (el) => el.font_weight(700).opacity(0.65)))
            .child(mono(d.suggestedBranch, 12.5, (el) => el.font_weight(700).truncate())
              .tooltip(`Buat worktree ${d.suggestedBranch}`)))
          .child(button("CREATE WORKTREE", P.yellow, `Buat worktree ${d.suggestedBranch}`, () => this.createWorktree())));
      }
    }

    const comments = Array.isArray(d.comments) ? d.comments : [];
    let body;
    if (d.loading) {
      body = v_flex().size_full().items_center().justify_center().gap(8)
        .child(pulseDot())
        .child(mono("MEMUAT DETAIL & KOMENTAR…", 12.5, (el) => el.font_weight(600).opacity(0.75)));
    } else if (d.error) {
      body = v_flex().p(10).bg(P.orange).border_2().border_color(P.ink).gap(5)
        .child(mono("GAGAL MEMUAT DETAIL", 11, (el) => el.font_weight(700)))
        .child(div().font_family(MONO).text_size(12.5).line_height("18px").child(d.error));
    } else {
      const raw = String(info?.body ?? "").trim();
      const text = raw.length > 8000 ? `${raw.slice(0, 8000)}\n\n… (deskripsi dipotong)` : raw || "Tidak ada deskripsi.";
      const description = v_flex().border_2().border_color(P.ink).bg(P.white)
        .child(h_flex().px(12).py(7).gap(6).items_center().bg(P.paper).border_b(1).border_color(P.ink)
          .child(mono("DESKRIPSI", 10.5, (el) => el.font_weight(700)))
          .when(raw.length > 8000, (el) => el.child(pill("DIPOTONG", "Deskripsi dipotong"))))
        .child(div().p(12).font_family(MONO).text_size(14).line_height("22px")
          .when(!raw, (el) => el.opacity(0.6)).child(text));
      const commentList = comments.length > 0 ? v_flex().border_2().border_color(P.ink).bg(P.white)
        .child(h_flex().px(12).py(7).gap(6).items_center().bg(P.paper).border_b(1).border_color(P.ink)
          .child(mono("KOMENTAR", 10.5, (el) => el.font_weight(700)))
          .child(pill(comments.length >= 20 ? "20 TERBARU" : String(comments.length), "Jumlah komentar")))
        .children(comments.map((c, i) => {
          const textRaw = String(c.body ?? "").trim();
          const shown = textRaw.length > 3000 ? `${textRaw.slice(0, 3000)}\n\n… (komentar dipotong)` : textRaw;
          const initial = String(c.author ?? "?").trim().charAt(0).toUpperCase() || "?";
          return v_flex().px(12).py(10).gap(6).border_b(1).border_color(P.line)
            .when(i === comments.length - 1, (el) => el.border_b(0))
            .when(Boolean(c.url), (el) => el.cursor_pointer().hover((s) => s.bg(P.gray))
              .tooltip("Buka komentar di GitHub").on_click((_e, cx) => cx.open_url(c.url)))
            .child(h_flex().gap(7).items_center()
              .child(div().size(22).flex_none().flex().items_center().justify_center().bg(P.yellow)
                .border_2().border_color(P.ink).font_family(MONO).font_weight(700).text_size(11).child(initial))
              .child(mono(`@${c.author ?? "?"}`, 12, (el) => el.font_weight(700)))
              .child(mono(dateShort(c.createdAt), 10.5, (el) => el.opacity(0.6)))
              .child(div().flex_1())
              .when(Boolean(c.url), (el) => el.child(mono("↗", 12, (el) => el.opacity(0.65)))))
            .child(div().font_family(MONO).text_size(12.5).line_height("19px")
              .when(!textRaw, (el) => el.opacity(0.6)).child(shown || "(kosong)"));
        })) : null;
      body = v_flex().gap(10).child(description).when(Boolean(commentList), (el) => el.child(commentList));
    }
    const bodyWrap = div().flex_1().min_h(0).relative().bg(P.paper)
      .child(v_flex().id("inbox-detail-body").absolute().inset_0().p(12).overflow_y_scroll().child(body))
      .child(Scrollbar.vertical("inbox-detail-body").absolute().inset_0());

    return v_flex().id("inbox-detail").absolute().inset_0().p(8).bg(P.paper)
      .on_click((_e, cx) => cx.stop_propagation())
      .child(v_flex().flex_1().min_h(0).bg(P.white).border_3().border_color(P.ink).overflow_hidden()
        .child(header)
        .child(meta)
        .child(bodyWrap));
  }

  render(cx) {
    const bare = props()?.bare === true;
    const allAgents = agents();
    const sharedBusy = shared("agents.busy");
    const working = Number.isFinite(sharedBusy?.working) ? sharedBusy.working : allAgents.filter((a) => a.status === "working").length;
    const gh = this.github;
    const busy = busyWorktrees();

    const repoKeyOf = (item) => item?.repository?.nameWithOwner || item?.repository?.name || "";
    const repoLabelOf = (key) => key.split("/").pop() || key;
    const projectSeen = new Map();
    for (const [items, kind] of [
      [gh.issuesCreated, "ISSUE"], [gh.issuesAssigned, "ISSUE"],
      [gh.prs, "PR"], [gh.reviews, "PR"],
    ]) {
      for (const item of items) {
        const key = repoKeyOf(item);
        if (!key) continue;
        const seen = projectSeen.get(key) ?? new Set();
        seen.add(`${kind}:${item.url ?? item.number}`);
        projectSeen.set(key, seen);
      }
    }
    const projectKeys = [...projectSeen.keys()].sort((a, b) =>
      (projectSeen.get(b)?.size ?? 0) - (projectSeen.get(a)?.size ?? 0)
      || repoLabelOf(a).localeCompare(repoLabelOf(b)) || a.localeCompare(b));
    const currentProject = projectKeys.includes(this.project) ? this.project : "all";
    const byProject = (item) => currentProject === "all" || repoKeyOf(item) === currentProject;
    const issuesCreated = gh.issuesCreated.filter(byProject);
    const issuesAssigned = gh.issuesAssigned.filter(byProject);
    const prs = gh.prs.filter(byProject);
    const reviews = gh.reviews.filter(byProject);
    const projectTab = (key, label) => {
      const active = currentProject === key;
      return h_flex().h(26).flex_none().items_center().px(9).gap(4)
        .bg(active ? P.yellow : P.white).border_2().border_color(P.ink)
        .cursor_pointer().hover((el) => { if (!active) el.bg(P.gray); })
        .tooltip(key === "all" ? "Tampilkan semua project" : `Filter issue & PR: ${key} · ${projectSeen.get(key)?.size ?? 0} item`)
        .on_click((_e, cx) => {
          if (this.project === key) return;
          this.project = key;
          this.expanded.clear();
          cx.notify();
        })
        .child(mono(label, 10, (el) => el.font_weight(700)));
    };
    const projectTabs = projectKeys.length > 0
      ? h_flex().flex_wrap().items_center().gap(6)
        .child(projectTab("all", "SEMUA"))
        .children(projectKeys.map((key) => projectTab(key, repoLabelOf(key))))
      : null;

    const nav = h_flex().h(44).flex_none().px(11).gap(8).items_center().bg(P.paper)
      .border_b(3).border_color(P.ink)
      .child(hard(div(), div().size(23).flex().items_center().justify_center().bg(P.yellow)
        .border_2().border_color(P.ink).font_weight(700).text_size(16).child("I"), 3))
      .child(div().font_weight(700).text_size(19).child("inbox."))
      .child(div().flex_1())
      .child(hard(div(), h_flex().px(8).py(4).gap(5).items_center().bg(P.yellow)
        .border_3().border_color(P.ink).child(pulseDot())
        .child(mono(`${working} WORKING`, 10, (el) => el.font_weight(700))), 3));

    const ghRow = (item, kind, cardBg) => {
      const linked = this.linkedPrs[issueKey(item)] ?? null;
      const meta = kind === "PR" ? this.prMeta[issueKey(item)] ?? null : null;
      const running = runningWorktree(busy, item, kind, linked, meta);
      const runningTip = running === "working" ? " · agent sedang berjalan" : running === "done" ? " · agent selesai, belum dibuka" : "";
      const iconPath = `mods/inbox/${kind === "PR" ? "pr" : "issue"}.svg`;
      const icon = running === "working"
        ? svg(iconPath).size(15).flex_none().text_color("#22c55e").loop("opacity", { from: 0.45, to: 1, period: 1500 })
        : running === "done" ? svg(iconPath).size(15).flex_none().text_color("#22c55e")
          : ghIcon(kind, 15);
      const { draft, ci, ciProgress, review, ready } = kind === "PR" ? this.prState(item) : { draft: false, ci: null, ciProgress: null, review: null, ready: false };
      const ciView = ciBadge(ci, ciProgress, cardBg);
      const reviewLabel = review === "APPROVED" ? "REVIEW ✓" : review === "CHANGES_REQUESTED" ? "REVIEW ×" : review === "REVIEW_REQUIRED" ? "REVIEW …" : null;
      const reviewBg = review === "APPROVED" ? P.lime : review === "CHANGES_REQUESTED" ? P.orange : P.yellow;
      const readyTip = `CI ✓ · ${review === "APPROVED" ? "Review ✓" : "Review tidak diperlukan"} · Siap merge`;
      const labels = Array.isArray(item.labels) ? item.labels.filter((label) => String(label?.name ?? "").trim()) : [];
      const shownLabels = labels.slice(0, 2);
      const moreLabels = labels.slice(2);
      return h_flex().id(`inbox-gh-${item.url}`).px(10).py(8).gap(8).items_start().flex_none()
        .border_b(1).border_color(P.ink).hover((s) => s.bg(P.gray)).cursor_pointer()
        .tooltip(`${item.url} · klik untuk detail${runningTip}`)
        .on_click((_e, cx) => this.openDetail(item, kind, cx))
        .child(div().flex_none().mt(1).w(16).flex().items_center().justify_center().child(icon))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().font_weight(700).text_size(14).line_height("18px").child(item.title))
          .child(h_flex().flex_wrap().gap(4).items_center()
            .child(mono(item.repository?.nameWithOwner ?? "—", 11.5, (el) => el.font_weight(600)))
            .child(mono(`#${item.number}`, 11.5, (el) => el.opacity(0.85)))
            .when(shownLabels.length > 0, (el) => el.children(shownLabels.map(labelChip)))
            .when(moreLabels.length > 0, (el) => el.child(h_flex().px(4).py(1).items_center()
              .border_1().border_color(P.line).font_family(MONO).font_weight(700).text_size(9)
              .tooltip(moreLabels.map((label) => label.name).join(", "))
              .child(`+${moreLabels.length}`)))
            .when(Boolean(linked), (el) => el.child(linkedPrChip(linked, cardBg)
              .cursor_pointer().hover((s) => s.opacity(0.85))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                cx.open_url(linked.url);
              })))
            .when(draft, (el) => el.child(chip("DRAFT", P.white, "Draft PR", P.white)))
            .when(Boolean(ciView) && !ready, (el) => el.child(ciView))
            .when(Boolean(reviewLabel) && !ready, (el) => el.child(chip(reviewLabel, reviewBg, `Review: ${review}`, cardBg)))
            .when(ready, (el) => el.child(chip("READY", P.lime, readyTip, cardBg)))));
    };

    const ghCard = (key, label, items, bg, kind, hint) => {
      const open = this.expanded.has(key);
      const shown = open ? items : items.slice(0, GH_PREVIEW);
      const more = items.length > GH_PREVIEW;
      return hard(div().flex_1().min_w(230),
        v_flex().bg(P.white).border_3().border_color(P.ink).overflow_hidden()
          .child(h_flex().bg(bg).px(9).py(8).gap(7).items_center().border_b(2).border_color(P.ink)
            .child(div().size(25).flex_none().flex().items_center().justify_center().bg(P.white).border_2().border_color(P.ink)
              .child(ghIcon(kind, 15)))
            .child(div().flex_1().min_w(0).font_weight(700).text_size(14).truncate().child(label))
            .child(div().flex_none().px(5).py(1).bg(P.white).border_2().border_color(P.ink)
              .font_family(MONO).font_weight(700).text_size(10.5).child(`${items.length}${items.length >= GH_LIMIT ? "+" : ""}`)))
          .when(Boolean(hint), (el) => el.tooltip(hint))
          .when(items.length === 0, (el) => el.child(div().p(10).font_family(MONO).text_size(11).child("TIDAK ADA ITEM TERBUKA")))
          .children(shown.map((item) => ghRow(item, kind, P.white)))
          .when(more, (el) => el.child(h_flex().px(10).py(7).gap(6).items_center().bg(P.paper)
            .border_t(1).border_color(P.ink).cursor_pointer().hover((s) => s.bg(P.yellow))
            .tooltip(open ? "Tampilkan 5 lagi" : `Tampilkan semua ${items.length}${items.length >= GH_LIMIT ? "+" : ""} item`)
            .on_click((_e, cx) => {
              this.toggleCard(key);
              cx.notify();
            })
            .child(mono(open ? "TAMPILKAN LEBIH SEDIKIT" : `LIHAT SEMUA (${items.length}${items.length >= GH_LIMIT ? "+" : ""})`, 9.5, (e) => e.font_weight(700)))
            .child(div().flex_1())
            .child(mono(open ? "↑" : "↓", 11, (e) => e.font_weight(700))))),
        5);
    };

    const syncLabel = this.githubLoading ? "MEMPERBARUI…" : this.githubAt ? `UPDATE TERAKHIR ${clockTime(this.githubAt)}` : "GITHUB BELUM SYNC";
    const codexTip = this.codex ? [
      `Codex${this.codex.plan ? ` · ${this.codex.plan}` : ""}`,
      usageDetail(this.codex.primary, "5J"),
      usageDetail(this.codex.secondary, "7H"),
    ].filter(Boolean).join("\n") : "";
    const codexPill = this.codex
      ? h_flex().items_center().gap(6).px(8).py(4).bg(P.white).border_2().border_color(P.ink).cursor_pointer().tooltip(codexTip)
        .child(mono("CODEX", 11, (el) => el.font_weight(700)))
        .child(usageStrip(usageWindowLabel(this.codex.primary, "5J"), this.codex.primary))
        .when(Boolean(this.codex.secondary), (el) => el.child(usageStrip(usageWindowLabel(this.codex.secondary, "7H"), this.codex.secondary)))
      : this.codexError
        ? h_flex().items_center().px(8).py(4).bg(P.white).border_2().border_color(P.orange).cursor_pointer().tooltip(`Codex: ${this.codexError}`)
          .child(mono("CODEX ?", 11, (el) => el.font_weight(700)))
        : null;

    const syncBar = h_flex().items_center().gap(7).flex_none()
      .when(this.githubLoading, (el) => el.child(pulseDot()))
      .child(mono(syncLabel, 9.5, (el) => el.font_weight(600).when(Boolean(this.githubError), (x) => x.tooltip(this.githubError))))
      .child(div().flex_1())
      .when(Boolean(codexPill), (el) => el.child(codexPill))
      .child(div().id("inbox-sync").px(7).py(3).bg(P.yellow).border_2().border_color(P.ink)
        .cursor_pointer().hover((s) => s.bg(P.lime)).tooltip("Refresh GitHub & Codex sekarang")
        .on_click((_e, cx) => {
          if (this.githubLoading) return;
          this.loadGithub(cx);
          this.loadCodex(cx);
          cx.notify();
        })
        .child(h_flex().gap(4).items_center()
          .child(mono("↻", 11.5, (el) => el.font_weight(700)))
          .child(mono("REFRESH", 9, (el) => el.font_weight(700)))));

    const nextIssue = this.githubLoaded && !this.githubError
      ? recommendIssue(issuesAssigned, issuesCreated, this.linkedPrs, busy)
      : null;

    let nextCard = null;
    if (nextIssue) {
      const nextMeta = h_flex().items_center().gap(5).min_w(0)
        .child(mono("NEXT ISSUE", 9.5, (el) => el.font_weight(700)))
        .child(mono(`${nextIssue.item.repository?.name ?? ""}#${nextIssue.item.number}`, 9.5, (el) => el.font_weight(600).text_color("#555555")))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(8.5).font_weight(600).text_color("#6b6458")
          .tooltip(nextIssue.reasons.join(" · "))
          .child(nextIssue.reasons.join(" · ")));
      const nextText = v_flex().flex_1().min_w(0).gap(2)
        .child(nextMeta)
        .child(div().font_weight(700).text_size(13.5).line_height("17px").truncate().child(nextIssue.item.title));
      const nextIcon = div().size(27).flex_none().flex().items_center().justify_center().bg(P.yellow).border_2().border_color(P.ink)
        .child(ghIcon("ISSUE", 15));
      const nextBody = h_flex().items_center().gap(9).px(9).py(8).bg(P.white).border_3().border_color(P.ink)
        .cursor_pointer().hover((s) => s.bg(P.gray))
        .tooltip(`Rekomendasi next issue: ${nextIssue.item.title}\nKlik untuk buka detail`)
        .on_click((_e, cx) => this.openDetail(nextIssue.item, "ISSUE", cx))
        .child(nextIcon)
        .child(nextText)
        .child(mono("BUKA →", 9, (el) => el.font_weight(700)));
      nextCard = hard(div().w_full(), nextBody, 5);
    }

    const features = v_flex().p(12).gap(10)
      .when(Boolean(projectTabs), (el) => el.child(projectTabs))
      .child(syncBar)
      .when(Boolean(this.githubError), (el) => el.child(hard(div(),
        div().p(9).bg(P.orange).border_3().border_color(P.ink).font_family(MONO).text_size(10)
          .child(`GITHUB: ${this.githubError}`), 4)))
      .when(!this.githubLoaded && !this.githubError, (el) => el.child(hard(div(),
        div().p(9).bg(P.white).border_3().border_color(P.ink).font_family(MONO).text_size(10)
          .child("MEMUAT ISSUE & PR…"), 4)))
      .when(this.githubLoaded && !this.githubError, (el) => el.child(v_flex().gap(8)
        .when(Boolean(nextCard), (x) => x.child(nextCard))
        .child(h_flex().flex_wrap().items_start().gap(9)
          .child(ghCard("issuesCreated", "Issue saya", issuesCreated, P.purple, "ISSUE"))
          .child(ghCard("issuesAssigned", "Issue ditugaskan", issuesAssigned, P.lime, "ISSUE"))
          .child(ghCard("prs", "PR saya", prs, P.orange, "PR"))
          .child(ghCard("reviews", "Perlu review PR", reviews, P.yellow, "PR", "PR yang meminta review saya")))));

    return v_flex().id("inbox").size_full().min_h(0).overflow_hidden()
      .bg(P.paper).text_color(P.ink).text_size(13.5)
      .when(!bare, (el) => el.border_3().border_color(P.ink))
      .child(nav)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("inbox-scroll").absolute().inset_0().overflow_y_scroll()
          .child(features))
        .child(Scrollbar.vertical("inbox-scroll").absolute().inset_0())
        .when(Boolean(this.detail), (el) => el.child(this.renderDetail(cx))));
  }
}

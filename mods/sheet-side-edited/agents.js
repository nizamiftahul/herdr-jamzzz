import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, exec, run, shared, setShared, setAgentOrder, window, layoutOptions } from "herdr";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
const tint = (color, alpha = "20") => /^#[0-9a-f]{6}$/i.test(color ?? "") ? `${color}${alpha}` : color;
const statusColor = (t, status) => status === "idle" ? (t.idle ?? t.dim) : (t[status] ?? t.dim);
export const groupedBySpace = () => shared("agents.sort") === "grouped";

function activeRecords(detail) {
  return Object.values(detail?.records ?? {}).filter(record =>
    record && (record.state === "working" || record.state === "blocked"));
}

function effectiveStatus(status, records) {
  if (status === "blocked" || records.some(record => record.state === "blocked")) return "blocked";
  if (status === "working" || records.length > 0) return "working";
  return status;
}

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

function parsePiMeta(raw) {
  const text = String(raw ?? "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");
  let provider = null;
  let model = null;
  let effort = null;
  for (const m of text.matchAll(/\(([a-zA-Z0-9_.-]+)\)\s+([a-zA-Z0-9_.:\/-]+)(?:\s*[•·]\s*([a-zA-Z0-9_.-]+))?/g)) {
    provider = m[1];
    model = m[2];
    effort = m[3] ?? null;
  }
  let ctxPct = null;
  let ctxLimit = null;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)%\/(\d+(?:\.\d+)?[kKmM]?)/g)) {
    ctxPct = Number(m[1]);
    ctxLimit = m[2];
  }
  if (!model && ctxPct === null) return null;
  return { provider, model, effort, ctxPct, ctxLimit };
}

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

function statusIcon(t, status, size = 13) {
  const color = statusColor(t, status);
  const slot = h_flex().size(size).flex_none().items_center().justify_center();
  if (status === "blocked") return slot.child(div().text_size(size).font_semibold().text_color(color).child("!"));
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(size).text_color(color).spin(900));
  if (status === "done") return slot.child(svg("mods/workspace-chrome/check.svg").size(size - 1).text_color(color));
  return slot.child(div().size(6).rounded_full().border(1.5).border_color(t.idle ?? t.dim));
}

function sectionIcon(t, id, state) {
  if (id === "pinned") return h_flex().w(14).flex_none().items_center().justify_center()
    .child(svg("mods/workspace-chrome/pin.svg").size(11).flex_none().text_color(t.dim));
  return statusIcon(t, state ?? "idle", 13);
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    this.meta = {};
    this.subagents = {};
    this.metaLoading = false;
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) {
      cx.timer.every(1000, cx => { if (window()?.visible && agents().length) this.publishBusy(); });
      cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
      cx.timer.every(15000, cx => { if (window()?.visible && agents().length) this.loadMeta(cx); });
      cx.timer.after(500, cx => this.loadMeta(cx));
    }
  }

  statusFor(agent) {
    return effectiveStatus(agent.status, this.subagents[agent.address] ?? []);
  }

  publishBusy() {
    const busy = new Set();
    let working = 0;
    for (const a of agents()) {
      const status = effectiveStatus(a.status, this.subagents[a.address] ?? []);
      if (status === "working") working++;
      if (status === "working" || status === "blocked") busy.add(a.space);
    }
    const spaces = [...busy].sort();
    const key = spaces.join(",");
    const prev = shared("agents.busy");
    if (prev?.key === key && prev?.working === working) return;
    setShared("agents.busy", { at: Date.now(), key, spaces, working });
  }

  loadMeta(cx) {
    this.publishBusy();
    if (this.metaLoading) return;
    const list = agents().filter(a => !a.address.includes("/")
      && (/^pi$/i.test(a.program?.key ?? "") || /^pi$/i.test(a.app ?? "")));
    if (!list.length) return;
    this.metaLoading = true;
    cx.spawn(async (cx) => {
      try {
        const entries = await Promise.all(list.map(async a => {
          const [r, g] = await Promise.all([
            exec("hc", ["read", a.address], { timeout: 4000 }).catch(() => null),
            exec("hc", ["get", a.address, "--json"], { timeout: 4000 }).catch(() => null),
          ]);
          const meta = r && r.code === 0 ? parsePiMeta(r.stdout ?? "") : null;
          let records = [];
          if (g && g.code === 0) {
            try { records = activeRecords(JSON.parse(g.stdout ?? "")); } catch {}
          }
          return [a.address, meta, records];
        }));
        let changed = false;
        for (const [address, meta, records] of entries) {
          if (meta && JSON.stringify(this.meta[address] ?? null) !== JSON.stringify(meta)) {
            this.meta[address] = meta;
            changed = true;
          }
          if (JSON.stringify(this.subagents[address] ?? []) !== JSON.stringify(records)) {
            if (records.length) this.subagents[address] = records;
            else delete this.subagents[address];
            changed = true;
          }
        }
        const live = new Set(agents().map(a => a.address));
        for (const address of Object.keys(this.meta)) {
          if (!live.has(address)) {
            delete this.meta[address];
            changed = true;
          }
        }
        for (const address of Object.keys(this.subagents)) {
          if (!live.has(address)) {
            delete this.subagents[address];
            changed = true;
          }
        }
        if (changed) cx.notify();
        this.publishBusy();
      } finally {
        this.metaLoading = false;
      }
    });
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  row(t, a, { label, detail }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 13, t);
    const meta = this.meta[a.address] ?? null;
    const subs = a.subagents ?? [];
    const metaLine = [meta?.model || a.program?.name || a.program?.key || "",
      subs.length ? `${subs.length} subagent${subs.length > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ");
    const status = a.status;
    const color = statusColor(t, status);
    const idle = status === "idle";
    const ctxPct = meta?.ctxPct != null ? Math.max(0, Math.min(100, Number(meta.ctxPct))) : null;
    const ctxColor = ctxPct == null ? t.dim : ctxPct >= 85 ? t.blocked : ctxPct >= 65 ? t.working : t.dim;
    const tip = [a.space_name, detail || a.tab_name, a.tab_index ? `tab ${a.tab_index}` : null, a.status,
      subs.length ? `subagent: ${subs.map(s => [s.title, s.msg].filter(Boolean).join(" — ")).join(", ")}` : null,
      meta?.provider && meta?.model ? `${meta.provider}/${meta.model}${meta.effort ? ` • ${meta.effort}` : ""}` : null,
      meta?.ctxPct != null ? `ctx ${meta.ctxPct}%/${meta.ctxLimit ?? "?"}` : null, machine].filter(Boolean).join(" · ");
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const monogram = clean(a.program?.name || a.space_name || "?").slice(0, 2).toUpperCase() || "AI";
    return h_flex().id(`agent-${a.address}`).h(43).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip(tip)
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().id(`agent-icon-${a.address}`).size(22).flex_none().rounded(6).items_center().justify_center()
        .bg(tint(color, idle ? "10" : "22"))
        .when(Boolean(pic), el => el.child(pic))
        .when(!pic, el => el.child(div().text_size(9.5).font_semibold().text_color(idle ? t.muted : color).child(monogram)))
        .when(members.length > 0 && !forced, el => el.on_click(toggle)))
      .child(v_flex().flex_1().min_w(0).gap(1).justify_center()
        .child(h_flex().min_w(0).items_center().gap(5)
          .when(Boolean(a.pinned), el => el.child(svg("mods/workspace-chrome/pin.svg").size(10).flex_none().text_color(t.dim)))
          .child(div().min_w(0).truncate().font_medium().text_size(12.5).text_color(idle && !a.focused ? t.muted : t.foreground).child(title)))
        .child(h_flex().min_w(0).items_center().gap(5)
          .child(div().flex_1().min_w(0).truncate().font_family("monospace").text_size(9).text_color(t.dim).child(metaLine))
          .when(ctxPct != null, el => el.child(div().flex_none().font_family("monospace").text_size(9).text_color(ctxColor).child(`ctx ${Math.round(ctxPct)}%`)))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length)))))
      .when(this.hovered === a.address, el => el.child(
        div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))))
      .when(this.hovered !== a.address, el => el.child(div().flex_none().font_family("monospace").text_size(9.5).text_color(t.dim).child(duration)))
      .child(statusIcon(t, status, 14));
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).h(26).pl(28).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(statusIcon(t, status, 13));
  }

  rows(t, rail) {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const subs = this.subagents[agent.address] ?? [];
      const decorated = { ...agent, subagents: subs, status: effectiveStatus(agent.status, subs) };
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return decorated;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return decorated;
      }
      return { ...decorated, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({ agent: a, state: status(a) }));
    const byPriority = !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(mark(t, a.status, true))));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, state } = item;
      const section = state ?? "idle";
      const id = byPriority ? `status-${section}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? sections[section] : agent.space_name, members: [item], state: byPriority ? section : null });
    }
    return groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const pinnedGroup = id === "pinned";
      const secColor = pinnedGroup || idle ? t.dim : (t[state] ?? t.dim);
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.reduce((top, { agent }) => urgency(agent.status) > urgency(top) ? agent.status : top, null);
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(6).flex_none().items_center().rounded(7).text_size(11.5)
        .hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(sectionIcon(t, id, state))
        .child(div().font_medium().truncate().text_color(idle ? t.muted : secColor).child(label))
        .when(byPriority || !open, el => el.child(div().font_family("monospace").text_size(10).text_color(t.dim).child(String(members.length))))
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(statusIcon(t, top, 12)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority)))];
      }) : [])];
    });
  }
}

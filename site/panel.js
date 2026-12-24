/* agent-harness left panel  ·  v0.2
 *   <link rel="stylesheet" href="panel.css">
 *   <script src="panel.js" data-base="data/" data-title="Recall Radar" defer></script>
 * Reads <base>sdlc.json, evals.json, telemetry.json, guardrails.json (same origin).
 * Keys: [ toggles, Esc closes. State kept in localStorage. No cookies, no trackers.
 * Text is set with textContent only; links are kept only if relative or https.
 * API: window.AgentHarnessPanel.open(section), .close(), .showTrace(spans, label)
 * Rail dots: a failing eval suite (unless meta.gate === false), or guardrails.json
 * "alert": true (falls back to any block). <html data-theme=dark|light> overrides the OS theme.
 */
(function () {
  "use strict";
  var me = document.currentScript;
  var BASE = (me && me.dataset.base) || "data/";
  var TITLE = (me && me.dataset.title) || "How this was built";
  var KEY = "ah-panel-v2";
  var SVGNS = "http://www.w3.org/2000/svg";
  var STAGE_ORDER = ["requirements", "design", "build", "testing", "review", "security"];
  var SECTIONS = [
    { id: "sdlc", label: "SDLC", file: "sdlc.json", icon: ["M4 6h16", "M4 12h10", "M4 18h6"] },
    { id: "evals", label: "Evals", file: "evals.json", icon: ["M5 13l4 4L19 7"] },
    { id: "telemetry", label: "Telemetry", file: "telemetry.json", icon: ["M3 12h4l3-8 4 16 3-8h4"] },
    { id: "guardrails", label: "Guardrails", file: "guardrails.json", icon: ["M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"] }
  ];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function svg(paths, cls) {
    var s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    if (cls) s.setAttribute("class", cls);
    paths.forEach(function (d) { var p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", d); s.appendChild(p); });
    return s;
  }
  function safeHref(h) {
    h = String(h || "");
    if (/^https:\/\//i.test(h)) return h;
    if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.indexOf("//") === 0) return null;
    return h;
  }
  function badge(b) { return b ? el("span", "ah-badge " + String(b).replace(/[^A-Z]/g, ""), b) : null; }
  function pct(x) { x = Number(x) || 0; return (x * 100).toFixed(x >= 0.995 || x === 0 ? 0 : 1) + "%"; }
  function ms(v) { v = Number(v) || 0; return v >= 1000 ? (v / 1000).toFixed(2) + " s" : v >= 10 ? v.toFixed(0) + " ms" : v.toFixed(1) + " ms"; }
  function quantile(arr, q) {
    if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; });
    var i = (a.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo);
  }
  function stageColor(s) { return "var(--ah-s-" + (STAGE_ORDER.indexOf(s) >= 0 ? s : "build") + ")"; }
  function row(dotCls, label, right, mono) {
    var r = el("div", "ah-row"); r.appendChild(el("span", "ah-dot " + (dotCls || "")));
    r.appendChild(el("span", "ah-grow" + (mono ? " ah-mono" : ""), label));
    if (right) r.appendChild(typeof right === "string" ? el("span", "ah-num", right) : right);
    return r;
  }
  function disclosure(dotCls, label, right, mono) {
    var d = el("details", "ah-disc"), s = el("summary"); s.appendChild(row(dotCls, label, right, mono));
    d.appendChild(s); var body = el("div", "ah-detail"); d.appendChild(body); return { root: d, body: body };
  }

  var data = {}, state = { open: false, sections: {} }, nodes = {}, flags = {};

  var render = {
    sdlc: function (box, d) {
      if (!d) return box.appendChild(el("p", "ah-muted", "Not published yet."));
      (d.stages || []).forEach(function (st, i) {
        var g = st.gates || [], ok = g.filter(function (x) { return x.passed; }).length;
        var right = g.length ? ok + "/" + g.length + " gates" : String(st.status || "").replace("_", " ");
        var dt = disclosure(st.status, (i + 1) + "  " + st.title, right);
        if (st.summary) dt.body.appendChild(el("p", null, st.summary));
        if ((st.artifacts || []).length) {
          var ul = el("ul"); st.artifacts.forEach(function (a) {
            var li = el("li"), h = safeHref(a.href);
            if (h) { var x = el("a", null, a.title); x.href = h; li.appendChild(x); } else li.textContent = a.title;
            ul.appendChild(li);
          }); dt.body.appendChild(ul);
        }
        g.forEach(function (x) { dt.body.appendChild(row(x.passed ? "pass" : "fail", x.name, x.detail || "")); });
        box.appendChild(dt.root);
      });
    },
    evals: function (box, d) {
      var suites = (d && d.suites) || [];
      if (!suites.length) return box.appendChild(el("p", "ah-muted", "No eval runs published."));
      suites.forEach(function (s) {
        var h = el("div", "ah-row"); h.appendChild(el("span", "ah-grow", s.suite)); var b = badge(s.badge); if (b) h.appendChild(b);
        box.appendChild(h);
        box.appendChild(el("div", "ah-small ah-muted ah-mono", s.run_id + " · " + String(s.git_sha).slice(0, 7) + " · " + String(s.timestamp).slice(0, 16).replace("T", " ") + "Z"));
        (s.cases || []).forEach(function (c) {
          var dt = disclosure(c.passed ? "pass" : "fail", c.name, pct(c.score));
          var bar = el("div", "ah-bar"), fill = el("i", c.passed ? "" : "fail"), mark = el("s");
          fill.style.width = Math.max(0, Math.min(100, c.score * 100)) + "%";
          mark.style.left = Math.max(0, Math.min(100, c.threshold * 100)) + "%";
          bar.appendChild(fill); bar.appendChild(mark); dt.root.insertBefore(bar, dt.body);
          dt.body.appendChild(el("p", null, (c.passed ? "Pass" : "Fail") + ". Threshold " + pct(c.threshold) + "."));
          if (c.description) dt.body.appendChild(el("p", null, c.description));
          if (c.detail) dt.body.appendChild(el("p", "ah-small", c.detail));
          box.appendChild(dt.root);
        });
      });
    },
    telemetry: function (box, d) {
      if (!d || !d.spans) return box.appendChild(el("p", "ah-muted", "No telemetry published."));
      var h = el("div", "ah-row"); h.appendChild(el("span", "ah-grow ah-mono", d.run_id || "run")); var b = badge(d.badge); if (b) h.appendChild(b); box.appendChild(h);
      var durs = d.spans.map(function (s) { return s.duration_ms; }), t = (d.summary && d.summary.totals) || {};
      var k = el("div", "ah-kpis");
      [["p50 step", ms(quantile(durs, .5))], ["p95 step", ms(quantile(durs, .95))], ["Steps", d.spans.length],
       ["Tokens", ((t.input_tokens || 0) + (t.output_tokens || 0)).toLocaleString()], ["Cost", "$" + Number(t.cost_usd || 0).toFixed(3)], ["Errors", t.errors || 0]]
        .forEach(function (p) { var c = el("div", "ah-kpi"); c.appendChild(el("b", null, p[1])); c.appendChild(el("span", null, p[0])); k.appendChild(c); });
      box.appendChild(k);
      box.appendChild(waterfall(d.spans));
    },
    guardrails: function (box, d) {
      if (!d) return box.appendChild(el("p", "ah-muted", "Not published yet."));
      (d.rails || []).forEach(function (r) {
        var c = r.counts || {}, cls = c.block ? "block" : c.warn ? "warn" : "pass";
        var dt = disclosure(cls, r.name, (c.pass || 0) + " · " + (c.warn || 0) + " · " + (c.block || 0), true);
        dt.body.appendChild(el("p", null, r.description));
        dt.body.appendChild(el("p", "ah-small", "Checks " + r.applies_to + ". Pass · warn · block counts above."));
        box.appendChild(dt.root);
      });
      var recent = (d.recent || []).slice(-8).reverse();
      if (recent.length) {
        box.appendChild(el("p", "ah-small ah-muted", "Latest warnings and blocks"));
        recent.forEach(function (e) {
          var dt = disclosure(e.verdict, e.rail, e.verdict, true);
          dt.body.appendChild(el("p", null, e.reason)); if (e.subject) dt.body.appendChild(el("p", "ah-small ah-mono", e.subject));
          box.appendChild(dt.root);
        });
      }
    }
  };

  function waterfall(spans, label) {
    var wrap = el("div", "ah-wf");
    if (label) wrap.appendChild(el("p", "ah-small ah-muted", label));
    if (!spans || !spans.length) { wrap.appendChild(el("p", "ah-muted", "No spans.")); return wrap; }
    var list = spans.slice().sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
    var t0 = Date.parse(list[0].start), t1 = t0;
    list.forEach(function (s) { t1 = Math.max(t1, Date.parse(s.end || s.start) || t0, (Date.parse(s.start) || t0) + (s.duration_ms || 0)); });
    var span = Math.max(t1 - t0, 1), depth = {}, byId = {};
    list.forEach(function (s) { byId[s.id] = s; });
    list.forEach(function (s) { var dd = 0, p = s.parent_id; while (p && byId[p] && dd < 6) { dd++; p = byId[p].parent_id; } depth[s.id] = dd; });
    var attrs = el("pre", "ah-attrs"); attrs.hidden = true; var used = {};
    var shown = list.slice(0, 60);
    shown.forEach(function (s) {
      used[s.stage] = 1;
      var r = el("button", "ah-wfrow"); r.type = "button"; r.setAttribute("aria-pressed", "false");
      var nm = el("span", "ah-wfname", s.name); nm.style.paddingLeft = (depth[s.id] * 8) + "px"; r.appendChild(nm);
      var tr = el("span", "ah-wftrack"), bar = el("span", "ah-wfbar");
      var st = (Date.parse(s.start) || t0) - t0;
      bar.style.left = (st / span * 100) + "%"; bar.style.width = Math.max((s.duration_ms || 0) / span * 100, .6) + "%";
      bar.style.background = s.status === "ok" ? stageColor(s.stage) : "var(--ah-block)";
      tr.appendChild(bar); r.appendChild(tr);
      r.title = s.name + " · " + s.stage + " · " + ms(s.duration_ms);
      r.addEventListener("click", function () {
        var on = r.getAttribute("aria-pressed") !== "true";
        wrap.querySelectorAll(".ah-wfrow").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
        r.setAttribute("aria-pressed", on ? "true" : "false"); attrs.hidden = !on;
        if (on) {
          var info = { stage: s.stage, status: s.status, duration: ms(s.duration_ms) };
          if (s.model) info.model = s.model;
          if (s.input_tokens || s.output_tokens) info.tokens = s.input_tokens + " in / " + s.output_tokens + " out";
          if (s.cost_usd) info.cost_usd = s.cost_usd;
          if (s.error) info.error = s.error;
          Object.keys(s.attrs || {}).forEach(function (kk) { info[kk] = s.attrs[kk]; });
          attrs.textContent = JSON.stringify(info, null, 2);
        }
      });
      wrap.appendChild(r);
    });
    if (list.length > shown.length) wrap.appendChild(el("p", "ah-small ah-muted", (list.length - shown.length) + " more steps not shown."));
    var lg = el("div", "ah-legend");
    STAGE_ORDER.forEach(function (s) { if (!used[s]) return; var x = el("span"); var sw = el("i"); sw.style.background = stageColor(s); x.appendChild(sw); x.appendChild(document.createTextNode(s)); lg.appendChild(x); });
    wrap.appendChild(lg); wrap.appendChild(attrs);
    return wrap;
  }

  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function load() { try { var s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s) state = s; else state.open = window.innerWidth > 1180; } catch (e) {} }

  function setOpen(open, focusSection) {
    state.open = !!open; save();
    document.body.classList.toggle("ah-open", state.open);
    nodes.toggle.setAttribute("aria-expanded", String(state.open));
    nodes.toggle.setAttribute("aria-label", state.open ? "Collapse panel ([)" : "Expand panel ([)");
    if (state.open && focusSection && nodes.sec[focusSection]) {
      setSection(focusSection, true);
      nodes.sec[focusSection].root.scrollIntoView({ block: "start" });
      nodes.sec[focusSection].head.focus({ preventScroll: true });
    }
  }
  function setSection(id, open) {
    state.sections[id] = open; save();
    nodes.sec[id].root.setAttribute("data-open", String(open));
    nodes.sec[id].head.setAttribute("aria-expanded", String(open));
  }

  function build() {
    load();
    document.body.classList.add("ah-has-panel");
    var panel = el("nav", "ah-panel"); panel.id = "ah-panel"; panel.setAttribute("aria-label", TITLE);
    var top = el("div", "ah-top");
    var toggle = el("button", "ah-iconbtn"); toggle.type = "button"; toggle.setAttribute("aria-controls", "ah-panel");
    toggle.appendChild(svg(["M4 5h16v14H4z", "M9 5v14"])); top.appendChild(toggle);
    var title = el("div", "ah-title"); var tb = el("b", null, TITLE); tb.title = TITLE; title.appendChild(tb); var sub = el("span", null, "AI SDLC · evals · telemetry · guardrails"); title.appendChild(sub);
    top.appendChild(title); panel.appendChild(top);
    var rail = el("div", "ah-rail"); panel.appendChild(rail);
    var scroll = el("div", "ah-scroll"); panel.appendChild(scroll);
    var foot = el("div", "ah-foot");
    foot.appendChild(document.createTextNode("Press ")); foot.appendChild(el("span", "ah-kbd", "["));
    foot.appendChild(document.createTextNode(" to toggle. Static files only, no trackers. MEASURED: real run on public data. SIMULATED: synthetic. LIVE: computed in your browser."));
    panel.appendChild(foot);
    nodes = { toggle: toggle, sec: {}, rail: {}, sub: sub };

    SECTIONS.forEach(function (s) {
      var rb = el("button", "ah-iconbtn"); rb.type = "button"; rb.setAttribute("aria-label", s.label); rb.title = s.label;
      rb.appendChild(svg(s.icon)); rb.addEventListener("click", function () { setOpen(true, s.id); });
      rail.appendChild(rb); nodes.rail[s.id] = rb;
      var sec = el("section", "ah-sec"); sec.id = "ah-sec-" + s.id;
      var head = el("button", "ah-sechead"); head.type = "button"; head.setAttribute("aria-controls", "ah-body-" + s.id);
      head.appendChild(el("h3", null, s.label)); var bslot = el("span"); head.appendChild(bslot);
      head.appendChild(svg(["M6 9l6 6 6-6"], "ah-chev"));
      var body = el("div", "ah-secbody"); body.id = "ah-body-" + s.id; body.appendChild(el("p", "ah-muted", "Loading…"));
      sec.appendChild(head); sec.appendChild(body); scroll.appendChild(sec);
      nodes.sec[s.id] = { root: sec, head: head, body: body, badge: bslot };
      head.addEventListener("click", function () { setSection(s.id, sec.getAttribute("data-open") === "false"); });
      setSection(s.id, state.sections[s.id] !== false);
    });

    toggle.addEventListener("click", function () { setOpen(!state.open); });
    document.addEventListener("keydown", function (e) {
      var t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "[") { e.preventDefault(); setOpen(!state.open); }
      else if (e.key === "Escape" && state.open && window.innerWidth <= 960) setOpen(false);
    });
    document.body.appendChild(panel);
    setOpen(state.open);

    Promise.all(SECTIONS.map(function (s) {
      return fetch(BASE + s.file, { credentials: "omit", cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    })).then(function (res) {
      SECTIONS.forEach(function (s, i) {
        data[s.id] = res[i]; var n = nodes.sec[s.id]; n.body.textContent = "";
        try { render[s.id](n.body, res[i]); } catch (err) { n.body.appendChild(el("p", "ah-muted", "Could not render " + s.file + ".")); }
        var bd = s.id === "evals" ? ((res[i] && res[i].suites && res[i].suites[0]) || {}).badge : res[i] && res[i].badge;
        var bb = badge(bd); if (bb) n.badge.appendChild(bb);
      });
      // Report-only suites (meta.gate === false) never raise the dot.
      var evalFail = ((data.evals && data.evals.suites) || []).some(function (s) { return s.passed === false && !(s.meta && s.meta.gate === false); });
      // guardrails.json may set a top-level "alert" boolean; otherwise any block raises the dot.
      var gd = data.guardrails || {};
      var blocked = typeof gd.alert === "boolean" ? gd.alert : (gd.rails || []).some(function (r) { return r.counts && r.counts.block > 0; });
      flags = { evals: evalFail, guardrails: blocked };
      Object.keys(flags).forEach(function (k) { if (flags[k]) nodes.rail[k].appendChild(el("span", "ah-alert")); });
      var g = data.sdlc && data.sdlc.generated; if (g) nodes.sub.textContent = "Built " + String(g).slice(0, 10) + " · AI SDLC, evals, telemetry";
    });
  }

  window.AgentHarnessPanel = {
    open: function (section) { setOpen(true, section); },
    close: function () { setOpen(false); },
    showTrace: function (spans, label) {
      var n = nodes.sec && nodes.sec.telemetry; if (!n) return;
      var old = n.body.querySelector(".ah-item-trace"); if (old) old.remove();
      var box = el("div", "ah-item-trace"); box.appendChild(waterfall(spans, label || "Selected item")); n.body.insertBefore(box, n.body.firstChild);
      setOpen(true, "telemetry");
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();

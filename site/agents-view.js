/* agent-harness agents view: the orchestrator and its agents as a constellation.
 *   <div data-agents-view data-base="data/" data-kind="runtime"></div>
 *   <link rel="stylesheet" href="agents-view.css"><script src="agents-view.js" defer></script>
 * Reads agents.json (and telemetry.json for traces). Text via textContent only.
 * Clicking an agent opens its trace in the side panel (AgentHarnessPanel.showTrace).
 */
(function () {
  "use strict";
  var SVG = "http://www.w3.org/2000/svg";
  var ENGINE = { deterministic: "code", ml: "ML model", llm: "LLM", human: "person" };
  function el(t, c, x) { var n = document.createElement(t); if (c) n.className = c; if (x !== undefined && x !== null) n.textContent = String(x); return n; }
  function s(t, a, x) { var n = document.createElementNS(SVG, t); for (var k in a) n.setAttribute(k, a[k]); if (x !== undefined) n.textContent = String(x); return n; }
  function ms(v) { v = Number(v) || 0; return v >= 60000 ? (v / 60000).toFixed(1) + " min" : v >= 1000 ? (v / 1000).toFixed(1) + " s" : Math.round(v) + " ms"; }
  function get(u) { return fetch(u, { credentials: "omit", cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function statusText(a) {
    if (a.status === "done") return Number(a.duration_ms) > 0 ? "Done, " + ms(a.duration_ms) : "Done";
    if (a.status === "working") return a.engine === "human" ? "Deciding now" : "Working now";
    if (a.status === "error") return "Error";
    return "Waiting";
  }

  function mount(root) {
    var base = root.getAttribute("data-base") || "data/", kind = root.getAttribute("data-kind") || "runtime";
    Promise.all([get(base + "agents.json"), get(base + "telemetry.json")]).then(function (r) {
      var d = r[0], tel = r[1]; root.textContent = "";
      if (!d) { root.appendChild(el("p", "av-empty", "No agent record published.")); return; }
      var agents = (d.agents || []).filter(function (a) { return a.kind === kind; });
      var spans = (tel && tel.spans) || [];
      var shell = el("div", "av"); root.appendChild(shell);

      var list = el("div", "av-list"); list.appendChild(el("h3", null, kind === "sdlc" ? "AI-SDLC agents" : "Agents"));
      shell.appendChild(list);
      var stage = el("div", "av-stage"); shell.appendChild(stage);

      var W = 640, H = 560, cx = W / 2, cy = H / 2 - 6, R = 205;
      var svg = s("svg", { viewBox: "0 -40 " + W + " " + (H + 40), role: "group", "aria-label": "Orchestrator and agents" });
      var defs = s("defs");
      var grad = s("radialGradient", { id: "av-glow" }); grad.appendChild(s("stop", { offset: "0%", "stop-color": "#2a6fdb", "stop-opacity": ".35" })); grad.appendChild(s("stop", { offset: "100%", "stop-color": "#2a6fdb", "stop-opacity": "0" }));
      defs.appendChild(grad); svg.appendChild(defs);
      [R + 60, R, R - 80, 92].forEach(function (rr) { svg.appendChild(s("circle", { cx: cx, cy: cy, r: rr, "class": "av-orbit" })); });
      svg.appendChild(s("circle", { cx: cx, cy: cy, r: 150, fill: "url(#av-glow)" }));

      var pos = {};
      agents.forEach(function (a, i) {
        var ang = -Math.PI / 2 + i * 2 * Math.PI / Math.max(agents.length, 1);
        pos[a.id] = { x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang), ang: ang };
      });
      var edges = s("g", { "class": "av-edges" }); svg.appendChild(edges);
      agents.forEach(function (a) {
        (a.depends_on || []).forEach(function (src) {
          var p = pos[src], q = pos[a.id]; if (!p || !q) return;
          var mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, k = 0.18;
          var c1x = mx + (cx - mx) * k, c1y = my + (cy - my) * k;
          edges.appendChild(s("path", { d: "M" + p.x + " " + p.y + " Q" + c1x + " " + c1y + " " + q.x + " " + q.y, "class": "av-edge " + (a.status === "done" ? "done" : "") }));
        });
      });
      // orchestrator
      var o = (kind === "sdlc" ? d.sdlc_orchestrator : d.orchestrator) || (kind === "sdlc" ? { name: "Build session", status: "done" } : {});
      var og = s("g", { "class": "av-orch" });
      og.appendChild(s("circle", { cx: cx, cy: cy, r: 54, "class": "av-orch-ring" }));
      og.appendChild(s("circle", { cx: cx, cy: cy, r: 42, "class": "av-orch-core" }));
      [[-14, -10], [10, -16], [16, 6], [-2, 14], [-18, 8], [0, 0]].forEach(function (p, i, arr) {
        if (i < arr.length - 1) og.appendChild(s("line", { x1: cx, y1: cy, x2: cx + p[0], y2: cy + p[1], "class": "av-orch-line" }));
        og.appendChild(s("circle", { cx: cx + p[0], cy: cy + p[1], r: 3, "class": "av-orch-dot" }));
      });
      og.appendChild(s("text", { x: cx, y: cy + 82, "class": "av-name", "text-anchor": "middle" }, o.name || "Orchestrator"));
      og.appendChild(s("text", { x: cx, y: cy + 100, "class": "av-sub", "text-anchor": "middle" }, kind === "sdlc" ? (o.status === "done" ? "All stages done" : "Building") : (o.status === "done" ? "Run complete, " : "Running, ") + ms(o.duration_ms)));
      svg.appendChild(og);

      var nodes = {};
      agents.forEach(function (a) {
        var p = pos[a.id], g = s("g", { "class": "av-node " + a.status, tabindex: "0", role: "button", "aria-label": a.name + ": " + statusText(a) });
        g.appendChild(s("circle", { cx: p.x, cy: p.y, r: 34, "class": "av-ring" }));
        g.appendChild(s("circle", { cx: p.x, cy: p.y, r: 28, "class": "av-core" }));
        g.appendChild(s("text", { x: p.x, y: p.y + 5, "class": "av-glyph", "text-anchor": "middle" }, a.glyph || a.name.slice(0, 2)));
        if (a.tool_calls) {
          g.appendChild(s("circle", { cx: p.x + 25, cy: p.y - 25, r: 10, "class": "av-badge" }));
          g.appendChild(s("text", { x: p.x + 25, y: p.y - 21.5, "class": "av-badge-t", "text-anchor": "middle" }, a.tool_calls > 99 ? "99+" : a.tool_calls));
        }
        var below = Math.sin(p.ang) > -0.3, ly = below ? p.y + 54 : p.y - 64;
        g.appendChild(s("text", { x: p.x, y: ly, "class": "av-name", "text-anchor": "middle" }, a.name));
        g.appendChild(s("text", { x: p.x, y: ly + 17, "class": "av-sub", "text-anchor": "middle" }, (ENGINE[a.engine] || a.engine) + " · " + statusText(a)));
        var mine = spans.filter(function (sp) { return sp.attrs && sp.attrs.agent === a.id; });
        function go() { select(a.id); if (window.AgentHarnessPanel && mine.length) window.AgentHarnessPanel.showTrace(mine, a.name); }
        g.addEventListener("click", go);
        g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
        svg.appendChild(g); nodes[a.id] = g;

        var card = el("button", "av-card " + a.status); card.type = "button";
        card.appendChild(el("b", null, a.name));
        card.appendChild(el("span", null, statusText(a) + (a.tool_calls ? ", " + a.tool_calls + (a.tool_calls === 1 ? " step" : " steps") : "")));
        card.addEventListener("click", go); list.appendChild(card); nodes[a.id].card = card;
      });
      function select(id) { Object.keys(nodes).forEach(function (k) { var on = k === id; nodes[k].classList.toggle("sel", on); nodes[k].card.setAttribute("aria-pressed", on ? "true" : "false"); }); }
      stage.appendChild(svg);
      var lg = el("div", "av-legend");
      [["done", "Done"], ["working", "Working now"], ["waiting", "Waiting"]].concat(agents.some(function (a) { return a.engine === "human"; }) ? [["human", "Person decides"]] : []).forEach(function (p) { var x = el("span"), i = el("i", p[0]); x.appendChild(i); x.appendChild(document.createTextNode(p[1])); lg.appendChild(x); });
      var bx = el("span"); var bi = el("i", "badge"); bx.appendChild(bi); bx.appendChild(document.createTextNode("Steps the agent ran")); lg.appendChild(bx);
      stage.appendChild(lg);
      stage.appendChild(el("p", "av-hint", "Lines show which agent's output feeds which. Select an agent to see its trace in the side panel."));
    });
  }
  function init() { document.querySelectorAll("[data-agents-view]").forEach(mount); }
  window.AgentsView = { mount: mount };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();

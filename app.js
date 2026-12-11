// 页面交互：读取拖入的文件、调用解析、画 SVG、展示统计。
(function () {
  "use strict";
  var P = window.ImportWeb;
  var state = { files: [], graph: null, selected: null, hidden: {} };

  var $ = function (id) { return document.getElementById(id); };
  var NODE_W = 220;
  var SVGNS = "http://www.w3.org/2000/svg";

  var TEXT_LIMIT = 2 * 1024 * 1024;

  function isInteresting(path) {
    return P.langOf(path) || /(^|\/)go\.mod$/.test(path);
  }

  // ---------- 读取文件 ----------
  function readEntry(entry, prefix, out) {
    return new Promise(function (resolve) {
      if (entry.isFile) {
        entry.file(function (file) {
          out.push({ file: file, path: prefix + entry.name });
          resolve();
        }, function () { resolve(); });
      } else if (entry.isDirectory) {
        var reader = entry.createReader();
        var all = [];
        (function next() {
          reader.readEntries(function (entries) {
            if (!entries.length) {
              Promise.all(all.map(function (e) { return readEntry(e, prefix + entry.name + "/", out); })).then(resolve);
              return;
            }
            all = all.concat(Array.prototype.slice.call(entries));
            next();
          }, function () { resolve(); });
        })();
      } else resolve();
    });
  }

  function fromFileList(list) {
    var arr = Array.prototype.slice.call(list);
    return Promise.all(arr.map(function (f) {
      var path = f.webkitRelativePath || f.name;
      return readText(f).then(function (t) { return { path: path, text: t }; });
    }));
  }

  function readText(file) {
    if (file.size > TEXT_LIMIT) return Promise.resolve("");
    return file.text().catch(function () { return ""; });
  }

  function onDrop(ev) {
    ev.preventDefault();
    $("drop").classList.remove("over");
    var items = ev.dataTransfer.items;
    var entries = [];
    if (items && items.length && items[0].webkitGetAsEntry) {
      for (var i = 0; i < items.length; i++) {
        var en = items[i].webkitGetAsEntry();
        if (en) entries.push(en);
      }
    }
    if (entries.length) {
      var out = [];
      Promise.all(entries.map(function (e) { return readEntry(e, "", out); })).then(function () {
        return Promise.all(out.map(function (o) {
          return readText(o.file).then(function (t) { return { path: o.path, text: t }; });
        }));
      }).then(load);
    } else {
      fromFileList(ev.dataTransfer.files).then(load);
    }
  }

  // 粘贴格式：每个文件以一行 “// file: 路径” / “# file: 路径” 开头
  function parsePaste(text) {
    var files = [];
    var cur = null;
    text.split("\n").forEach(function (line) {
      var m = /^\s*(?:\/\/|#|--|;)\s*file:\s*(.+?)\s*$/.exec(line);
      if (m) { cur = { path: m[1], text: "" }; files.push(cur); }
      else if (cur) cur.text += line + "\n";
    });
    return files;
  }

  function loadSample() {
    var data = window.SAMPLE_DATA || {};
    load(Object.keys(data).map(function (p) { return { path: p, text: data[p] }; }));
  }

  // ---------- 载入与渲染 ----------
  function load(files) {
    var usable = files.filter(function (f) { return isInteresting(f.path) && !P.shouldSkip(f.path); });
    if (!usable.some(function (f) { return P.langOf(f.path); })) {
      alert("没有找到支持的源码文件。支持 JS/TS、Python、Go、Java/Kotlin、Rust、C/C++。");
      return;
    }
    state.files = files;
    state.prefix = commonPrefix(files.map(function (f) { return f.path; }));
    state.graph = P.buildGraph(files);
    state.selected = null;
    state.hidden = {};
    $("result").hidden = false;
    $("drop").classList.add("compact");
    fillLangFilter();
    render();
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function fillLangFilter() {
    var sel = $("langFilter");
    var seen = {};
    state.graph.files.forEach(function (p) { seen[P.langOf(p)] = true; });
    sel.innerHTML = '<option value="">全部</option>';
    Object.keys(P.LANGS).forEach(function (k) {
      if (seen[k]) {
        var o = document.createElement("option");
        o.value = k; o.textContent = P.LANGS[k].label;
        sel.appendChild(o);
      }
    });
  }

  // 拖入文件夹时所有路径都带同一个顶层目录，显示时去掉
  function commonPrefix(paths) {
    if (paths.length < 2) return "";
    var first = paths[0].split("/")[0] + "/";
    return paths.every(function (p) { return p.indexOf(first) === 0; }) ? first : "";
  }

  function displayName(id) {
    var n = state.graph.nodes[id];
    if (n && n.external) return n.label;
    // 去掉拖入文件夹的顶层目录名，路径更短
    var s = id;
    var pre = state.prefix || "";
    return pre && s.indexOf(pre) === 0 ? s.slice(pre.length) : s;
  }

  function shortLabel(id) {
    var s = displayName(id);
    var max = Math.floor((NODE_W - 20) / 7.3);
    if (s.length <= max) return s;
    // 优先保留文件名，目录部分从前面省略
    var base = s.slice(s.lastIndexOf("/") + 1);
    if (base.length + 2 <= max) return "…/" + base;
    return "…" + base.slice(-(max - 1));
  }

  function currentView() {
    var g = state.graph;
    var lang = $("langFilter").value;
    var showExt = $("showExternal").checked;
    var hideIso = $("hideIsolated").checked;
    var ids = Object.keys(g.nodes).filter(function (id) {
      var n = g.nodes[id];
      if (n.external && !showExt) return false;
      if (lang && n.lang !== lang) return false;
      return true;
    });
    var set = {};
    ids.forEach(function (id) { set[id] = true; });
    var edges = g.edges.filter(function (e) { return set[e.from] && set[e.to]; });
    if (hideIso) {
      var linked = {};
      edges.forEach(function (e) { linked[e.from] = linked[e.to] = true; });
      ids = ids.filter(function (id) { return linked[id]; });
    }
    return { ids: ids, edges: edges };
  }

  function render() {
    var g = state.graph;
    var view = currentView();
    draw(view);
    renderStats(view);
    renderPanels();
    renderDetail();
  }

  var COLORS = { js: "#e0b400", py: "#3776ab", go: "#00a7c4", jvm: "#c76b1c", rs: "#a0522d", c: "#5b6b8c" };

  function draw(view) {
    var svg = $("graph");
    svg.innerHTML = "";
    var lay = P.layout(view.ids, view.edges);
    var nodeW = NODE_W, nodeH = 24;
    var width = 60 + Math.max(1, lay.cols) * lay.colW;
    var height = 60 + Math.max(1, lay.rows) * lay.rowH;
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);

    var defs = document.createElementNS(SVGNS, "defs");
    defs.innerHTML = '<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8a94a6"/></marker>' +
      '<marker id="arrowCycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#d64545"/></marker>';
    svg.appendChild(defs);

    var inCycle = {};
    lay.cycles.forEach(function (c, i) { c.forEach(function (n) { inCycle[n] = i; }); });

    var sel = state.selected;
    var near = {};
    if (sel) {
      near[sel] = true;
      view.edges.forEach(function (e) { if (e.from === sel) near[e.to] = true; if (e.to === sel) near[e.from] = true; });
    }
    var q = $("search").value.trim().toLowerCase();

    var eg = document.createElementNS(SVGNS, "g");
    view.edges.forEach(function (e) {
      var a = lay.pos[e.from], b = lay.pos[e.to];
      if (!a || !b) return;
      var path = document.createElementNS(SVGNS, "path");
      var x1, y1 = a.y + nodeH / 2, x2, y2 = b.y + nodeH / 2, d;
      var cyc = inCycle[e.from] !== undefined && inCycle[e.from] === inCycle[e.to];
      if (b.x > a.x) {
        x1 = a.x + nodeW; x2 = b.x;
        var mx = (x1 + x2) / 2;
        d = "M" + x1 + "," + y1 + " C" + mx + "," + y1 + " " + mx + "," + y2 + " " + x2 + "," + y2;
      } else if (b.x < a.x) {
        // 回边：从右侧绕出去再回来
        x1 = a.x + nodeW; x2 = b.x + nodeW;
        d = "M" + x1 + "," + y1 + " C" + (x1 + 40) + "," + y1 + " " + (x2 + 40) + "," + y2 + " " + x2 + "," + y2;
      } else {
        x1 = a.x + nodeW; x2 = b.x + nodeW;
        d = "M" + x1 + "," + y1 + " C" + (x1 + 50) + "," + y1 + " " + (x2 + 50) + "," + y2 + " " + x2 + "," + y2;
      }
      path.setAttribute("d", d);
      path.setAttribute("class", "edge" + (cyc ? " cycle" : "") + (e.kinds.indexOf("dynamic") >= 0 ? " dyn" : ""));
      path.setAttribute("marker-end", cyc ? "url(#arrowCycle)" : "url(#arrow)");
      if (sel) path.classList.add(e.from === sel || e.to === sel ? "hot" : "dim");
      var title = document.createElementNS(SVGNS, "title");
      title.textContent = displayName(e.from) + " → " + displayName(e.to) + "（" + e.kinds.join("、") + "）";
      path.appendChild(title);
      eg.appendChild(path);
    });
    svg.appendChild(eg);

    var ng = document.createElementNS(SVGNS, "g");
    view.ids.forEach(function (id) {
      var p = lay.pos[id];
      if (!p) return;
      var n = state.graph.nodes[id];
      var g = document.createElementNS(SVGNS, "g");
      var cls = "node";
      if (n.external) cls += " ext";
      if (inCycle[id] !== undefined) cls += " cycle";
      if (sel) cls += near[id] ? " hot" : " dim";
      if (id === sel) cls += " selected";
      if (q && displayName(id).toLowerCase().indexOf(q) >= 0) cls += " match";
      g.setAttribute("class", cls);
      g.setAttribute("transform", "translate(" + p.x + "," + p.y + ")");
      g.setAttribute("tabindex", "0");
      var rect = document.createElementNS(SVGNS, "rect");
      rect.setAttribute("width", nodeW);
      rect.setAttribute("height", nodeH);
      rect.setAttribute("rx", 5);
      g.appendChild(rect);
      var bar = document.createElementNS(SVGNS, "rect");
      bar.setAttribute("width", 5);
      bar.setAttribute("height", nodeH);
      bar.setAttribute("rx", 2);
      bar.setAttribute("fill", n.external ? "#b8bec9" : (COLORS[n.lang] || "#888"));
      g.appendChild(bar);
      var text = document.createElementNS(SVGNS, "text");
      text.setAttribute("x", 12);
      text.setAttribute("y", 16);
      text.textContent = shortLabel(id);
      g.appendChild(text);
      var title = document.createElementNS(SVGNS, "title");
      title.textContent = displayName(id);
      g.appendChild(title);
      g.addEventListener("click", function () { select(id === state.selected ? null : id); });
      g.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(id === state.selected ? null : id); } });
      ng.appendChild(g);
    });
    svg.appendChild(ng);
  }

  function select(id) {
    state.selected = id;
    render();
  }

  function counts() {
    var g = state.graph;
    var fanIn = {}, fanOut = {};
    g.files.forEach(function (f) { fanIn[f] = 0; fanOut[f] = 0; });
    g.edges.forEach(function (e) {
      if (fanOut[e.from] !== undefined) fanOut[e.from]++;
      if (!g.nodes[e.to].external && fanIn[e.to] !== undefined) fanIn[e.to]++;
    });
    return { fanIn: fanIn, fanOut: fanOut };
  }

  function renderStats(view) {
    var g = state.graph;
    var internal = g.edges.filter(function (e) { return !g.nodes[e.to].external; });
    var cycles = P.findCycles(g.files, g.edges);
    var langs = {};
    g.files.forEach(function (p) { var l = P.LANGS[P.langOf(p)].label; langs[l] = (langs[l] || 0) + 1; });
    var langText = Object.keys(langs).map(function (l) { return l + " " + langs[l]; }).join("、");
    $("stats").innerHTML = "";
    [
      ["源码文件", g.files.length],
      ["内部引用", internal.length],
      ["循环依赖", cycles.length],
      ["外部依赖", Object.keys(g.externals).length],
      ["当前显示节点", view.ids.length]
    ].forEach(function (s) {
      var d = document.createElement("div");
      d.className = "stat";
      d.innerHTML = "<b></b><span></span>";
      d.querySelector("b").textContent = s[1];
      d.querySelector("span").textContent = s[0];
      $("stats").appendChild(d);
    });
    var d = document.createElement("div");
    d.className = "stat wide";
    d.textContent = "语言：" + langText;
    $("stats").appendChild(d);
  }

  function linkBtn(id) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "linklike";
    b.textContent = displayName(id);
    b.title = displayName(id);
    b.addEventListener("click", function () { select(id); });
    return b;
  }

  function renderPanels() {
    var g = state.graph;
    var cycles = P.findCycles(g.files, g.edges);
    $("cycleCount").textContent = cycles.length;
    var box = $("cycles");
    box.innerHTML = "";
    if (!cycles.length) box.innerHTML = '<p class="muted">没有发现循环依赖。</p>';
    cycles.forEach(function (c) {
      var div = document.createElement("div");
      div.className = "cycleItem";
      c.forEach(function (id, i) {
        if (i) div.appendChild(document.createTextNode(" ↔ "));
        div.appendChild(linkBtn(id));
      });
      box.appendChild(div);
    });

    var c = counts();
    function fillRank(el, map) {
      el.innerHTML = "";
      var arr = Object.keys(map).filter(function (k) { return map[k] > 0; }).sort(function (a, b) { return map[b] - map[a] || (a < b ? -1 : 1); }).slice(0, 8);
      if (!arr.length) el.innerHTML = '<li class="muted">无</li>';
      arr.forEach(function (k) {
        var li = document.createElement("li");
        li.appendChild(linkBtn(k));
        var s = document.createElement("span");
        s.className = "num";
        s.textContent = map[k];
        li.appendChild(s);
        el.appendChild(li);
      });
    }
    fillRank($("fanIn"), c.fanIn);
    fillRank($("fanOut"), c.fanOut);

    var ext = $("externals");
    ext.innerHTML = "";
    var names = Object.keys(g.externals).sort(function (a, b) { return g.externals[b] - g.externals[a] || (a < b ? -1 : 1); });
    $("extCount").textContent = names.length;
    if (!names.length) ext.innerHTML = '<li class="muted">无</li>';
    names.forEach(function (n) {
      var li = document.createElement("li");
      var s = document.createElement("span");
      s.textContent = n;
      li.appendChild(s);
      var num = document.createElement("span");
      num.className = "num";
      num.textContent = g.externals[n];
      li.appendChild(num);
      ext.appendChild(li);
    });

    var un = $("unresolved");
    un.innerHTML = "";
    $("unresolvedCount").textContent = g.unresolved.length;
    if (!g.unresolved.length) un.innerHTML = '<li class="muted">无</li>';
    g.unresolved.forEach(function (u) {
      var li = document.createElement("li");
      li.appendChild(linkBtn(u.from));
      li.appendChild(document.createTextNode(" → " + u.spec));
      un.appendChild(li);
    });
  }

  function renderDetail() {
    var box = $("detail");
    var sel = state.selected;
    box.innerHTML = "<h2>详情</h2>";
    if (!sel || !state.graph.nodes[sel]) {
      var p = document.createElement("p");
      p.className = "muted";
      p.textContent = "点图里的文件，看它引用了谁、又被谁引用。";
      box.appendChild(p);
      return;
    }
    var g = state.graph;
    var h = document.createElement("p");
    h.className = "detailTitle";
    h.textContent = displayName(sel);
    box.appendChild(h);
    var outs = g.edges.filter(function (e) { return e.from === sel; });
    var ins = g.edges.filter(function (e) { return e.to === sel; });
    function list(title, arr, pick) {
      var h3 = document.createElement("h3");
      h3.textContent = title + "（" + arr.length + "）";
      box.appendChild(h3);
      var ul = document.createElement("ul");
      if (!arr.length) ul.innerHTML = '<li class="muted">无</li>';
      arr.forEach(function (e) {
        var li = document.createElement("li");
        li.appendChild(linkBtn(pick(e)));
        var k = document.createElement("span");
        k.className = "kind";
        k.textContent = e.kinds.join("、");
        li.appendChild(k);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    list("它引用了", outs, function (e) { return e.to; });
    list("引用它的", ins, function (e) { return e.from; });

    // 传递影响：改这个文件，顺着“引用它的”往上能波及哪些文件
    if (!g.nodes[sel].external) {
      var seen = {}, stack = [sel];
      while (stack.length) {
        var cur = stack.pop();
        g.edges.forEach(function (e) {
          if (e.to === cur && !seen[e.from] && e.from !== sel) { seen[e.from] = true; stack.push(e.from); }
        });
      }
      var deps = Object.keys(seen).sort();
      var h3 = document.createElement("h3");
      h3.textContent = "改动可能波及（" + deps.length + "）";
      box.appendChild(h3);
      var note = document.createElement("p");
      note.className = "muted small";
      note.textContent = "直接或间接引用了它的文件。";
      box.appendChild(note);
      var ul = document.createElement("ul");
      if (!deps.length) ul.innerHTML = '<li class="muted">无</li>';
      deps.forEach(function (d) { var li = document.createElement("li"); li.appendChild(linkBtn(d)); ul.appendChild(li); });
      box.appendChild(ul);
    }
  }

  function exportSvg() {
    var svg = $("graph");
    var clone = svg.cloneNode(true);
    var style = document.createElementNS(SVGNS, "style");
    style.textContent = Array.prototype.map.call(document.styleSheets, function (ss) {
      try { return Array.prototype.map.call(ss.cssRules, function (r) { return r.cssText; }).join("\n"); } catch (e) { return ""; }
    }).join("\n");
    clone.insertBefore(style, clone.firstChild);
    clone.setAttribute("xmlns", SVGNS);
    var blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "import-web.svg";
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ---------- 事件 ----------
  var drop = $("drop");
  ["dragenter", "dragover"].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add("over"); });
  });
  ["dragleave", "drop"].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove("over"); });
  });
  drop.addEventListener("drop", onDrop);
  document.addEventListener("dragover", function (e) { e.preventDefault(); });
  document.addEventListener("drop", function (e) { if (!drop.contains(e.target)) onDrop(e); });

  $("pickDir").addEventListener("change", function (e) { fromFileList(e.target.files).then(load); });
  $("pickFiles").addEventListener("change", function (e) { fromFileList(e.target.files).then(load); });
  $("loadSample").addEventListener("click", loadSample);
  $("pasteBtn").addEventListener("click", function () {
    var files = parsePaste($("paste").value);
    if (!files.length) { alert("没有识别到文件。每个文件前请加一行 // file: 路径"); return; }
    load(files);
  });
  ["langFilter", "showExternal", "hideIsolated"].forEach(function (id) { $(id).addEventListener("change", render); });
  $("search").addEventListener("input", render);
  $("exportSvg").addEventListener("click", exportSvg);
  if (/[?&]sample=1/.test(location.search)) loadSample();
  if (location.hash === "#sample") loadSample();

  $("reset").addEventListener("click", function () {
    $("result").hidden = true;
    $("drop").classList.remove("compact");
    state.graph = null;
  });
})();

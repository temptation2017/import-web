// 导入关系解析：从源码文本里找出 import / require / include，再对应到项目里的文件。
(function (root) {
  "use strict";

  var LANGS = {
    js: { label: "JS/TS", exts: ["js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "astro"] },
    py: { label: "Python", exts: ["py", "pyi"] },
    go: { label: "Go", exts: ["go"] },
    jvm: { label: "Java/Kotlin", exts: ["java", "kt", "kts"] },
    rs: { label: "Rust", exts: ["rs"] },
    c: { label: "C/C++", exts: ["c", "h", "cc", "cpp", "cxx", "hpp", "hh", "hxx"] }
  };

  var SKIP_DIRS = ["node_modules", ".git", "dist", "build", "out", "target", "vendor", ".venv", "venv", "__pycache__", ".next", "coverage", ".idea", ".vscode"];

  function extOf(p) {
    var m = /\.([A-Za-z0-9]+)$/.exec(p);
    return m ? m[1].toLowerCase() : "";
  }

  function langOf(p) {
    var e = extOf(p);
    for (var k in LANGS) if (LANGS[k].exts.indexOf(e) >= 0) return k;
    return null;
  }

  function shouldSkip(p) {
    var parts = p.split("/");
    for (var i = 0; i < parts.length - 1; i++) if (SKIP_DIRS.indexOf(parts[i]) >= 0) return true;
    if (/\.min\.(js|css)$/.test(p) || /\.d\.ts$/.test(p)) return true;
    return false;
  }

  function normPath(p) {
    var parts = p.replace(/\\/g, "/").split("/");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i];
      if (s === "" || s === ".") { if (i === 0 && s === "") out.push(""); continue; }
      if (s === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else out.push(".."); continue; }
      out.push(s);
    }
    return out.join("/");
  }

  function dirOf(p) {
    var i = p.lastIndexOf("/");
    return i < 0 ? "" : p.slice(0, i);
  }

  function join(a, b) {
    return normPath(a ? a + "/" + b : b);
  }

  // 去掉注释，保留字符串。逐字符扫描，避免把字符串里的 // 当注释。
  function stripComments(src, lang) {
    var out = "";
    var i = 0, n = src.length;
    var hash = lang === "py";
    while (i < n) {
      var c = src[i], d = src[i + 1];
      if (hash && (src.startsWith('"""', i) || src.startsWith("'''", i))) {
        var q3 = src.slice(i, i + 3);
        var e3 = src.indexOf(q3, i + 3);
        var end = e3 < 0 ? n : e3 + 3;
        out += src.slice(i, end);
        i = end;
        continue;
      }
      if (c === '"' || c === "'" || (c === "`" && lang === "js")) {
        var j = i + 1;
        while (j < n && src[j] !== c) { if (src[j] === "\\") j++; if (src[j] === "\n" && c !== "`") break; j++; }
        out += src.slice(i, Math.min(j + 1, n));
        i = j + 1;
        continue;
      }
      if (!hash && c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (!hash && c === "/" && d === "*") { var e = src.indexOf("*/", i + 2); var seg = src.slice(i, e < 0 ? n : e + 2); out += seg.replace(/[^\n]/g, " "); i = e < 0 ? n : e + 2; continue; }
      if (hash && c === "#") { while (i < n && src[i] !== "\n") i++; continue; }
      out += c;
      i++;
    }
    return out;
  }

  // 返回 [{ spec, kind, names? }]
  function extract(src, lang) {
    var text = stripComments(src, lang);
    var refs = [];
    var m;
    if (lang === "js") {
      // 字符串内容换成占位符，避免把字符串里的 import 当成引用；说明符之后再还原
      var lits = [];
      text = text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\`(?:\\.|[^\`\\])*\`/g, function (lit) {
        lits.push(lit.slice(1, -1));
        return "\u0001" + (lits.length - 1) + "\u0001";
      });
      if (/<script/i.test(text)) {
        var scripts = [];
        var re = /<script[^>]*>([\s\S]*?)<\/script>/gi;
        while ((m = re.exec(text))) scripts.push(m[1]);
        if (scripts.length) text = scripts.join("\n");
      }
      var r1 = /\bimport\s+(?:[^;]*?\bfrom\s*)?\u0001(\d+)\u0001/g;
      while ((m = r1.exec(text))) refs.push({ spec: lits[+m[1]], kind: "import" });
      var r2 = /\bexport\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*\u0001(\d+)\u0001/g;
      while ((m = r2.exec(text))) refs.push({ spec: lits[+m[1]], kind: "reexport" });
      var r3 = /\brequire\s*\(\s*\u0001(\d+)\u0001\s*\)/g;
      while ((m = r3.exec(text))) refs.push({ spec: lits[+m[1]], kind: "require" });
      var r4 = /\bimport\s*\(\s*\u0001(\d+)\u0001\s*\)/g;
      while ((m = r4.exec(text))) refs.push({ spec: lits[+m[1]], kind: "dynamic" });
    } else if (lang === "py") {
      var lines = text.split("\n");
      for (var li = 0; li < lines.length; li++) {
        var line = lines[li].trim();
        var pm = /^from\s+([.\w]+)\s+import\s+(\(|[\s\S]*)$/.exec(line);
        if (pm) {
          var names = pm[2];
          if (names.indexOf("(") === 0) {
            names = names.slice(1);
            while (names.indexOf(")") < 0 && li + 1 < lines.length) { li++; names += " " + lines[li]; }
            names = names.replace(/\).*$/, "");
          }
          var list = names.split(",").map(function (s) { return s.trim().split(/\s+as\s+/)[0].trim(); }).filter(function (s) { return /^\w+$/.test(s); });
          refs.push({ spec: pm[1], kind: "from", names: list });
          continue;
        }
        var im = /^import\s+(.+)$/.exec(line);
        if (im) {
          im[1].split(",").forEach(function (part) {
            var s = part.trim().split(/\s+as\s+/)[0].trim();
            if (/^[\w.]+$/.test(s)) refs.push({ spec: s, kind: "import" });
          });
        }
      }
    } else if (lang === "go") {
      var blk = /\bimport\s*\(([\s\S]*?)\)/g;
      while ((m = blk.exec(text))) {
        var ir = /"([^"]+)"/g, mm;
        while ((mm = ir.exec(m[1]))) refs.push({ spec: mm[1], kind: "import" });
      }
      var one = /^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm;
      while ((m = one.exec(text))) refs.push({ spec: m[1], kind: "import" });
    } else if (lang === "jvm") {
      var jr = /^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;?/gm;
      while ((m = jr.exec(text))) refs.push({ spec: m[1], kind: "import" });
    } else if (lang === "rs") {
      var mr = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm;
      while ((m = mr.exec(text))) refs.push({ spec: "mod:" + m[1], kind: "mod" });
      var ur = /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/gm;
      while ((m = ur.exec(text))) {
        expandRustUse(m[1].trim()).forEach(function (p) { refs.push({ spec: "use:" + p, kind: "use" }); });
      }
      var inc = /\binclude!\s*\(\s*"([^"]+)"\s*\)/g;
      while ((m = inc.exec(text))) refs.push({ spec: "inc:" + m[1], kind: "include" });
    } else if (lang === "c") {
      var cr = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/gm;
      while ((m = cr.exec(text))) refs.push({ spec: m[2], kind: m[1] === "<" ? "system" : "local" });
    }
    return refs;
  }

  function expandRustUse(s) {
    s = s.replace(/\s+/g, "");
    var i = s.indexOf("{");
    if (i < 0) return [s.replace(/as\w+$/, "")];
    var prefix = s.slice(0, i).replace(/::$/, "");
    var inner = s.slice(i + 1, s.lastIndexOf("}"));
    var parts = [], depth = 0, cur = "";
    for (var k = 0; k < inner.length; k++) {
      var c = inner[k];
      if (c === "{") depth++;
      if (c === "}") depth--;
      if (c === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += c;
    }
    if (cur) parts.push(cur);
    var out = [];
    parts.forEach(function (p) {
      if (!p) return;
      if (p === "self") { out.push(prefix); return; }
      expandRustUse(p).forEach(function (q) { out.push(prefix ? prefix + "::" + q : q); });
    });
    return out;
  }

  var JS_EXT = ["", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".json"];
  var JS_INDEX = ["/index.js", "/index.ts", "/index.jsx", "/index.tsx", "/index.mjs"];

  function makeIndex(files) {
    var set = {};
    files.forEach(function (f) { set[f.path] = f; });
    return set;
  }

  function resolveJs(from, spec, set) {
    if (!/^\.|^\//.test(spec) && !/^@\/|^~\//.test(spec)) return { external: spec.replace(/^((?:@[^/]+\/)?[^/]+).*$/, "$1") };
    var bases = [];
    if (/^\.\.?\//.test(spec) || spec === "." || spec === "..") bases.push(join(dirOf(from), spec));
    else if (/^@\/|^~\//.test(spec)) {
      // 常见别名 @/ 或 ~/ 指向 src/ 或项目根，逐个试
      var tail = spec.slice(2);
      var rootDir = commonRootHint(from);
      bases.push(join(rootDir, "src/" + tail), join(rootDir, tail), "src/" + tail, tail);
    } else bases.push(spec.slice(1));
    var cands = [];
    bases.forEach(function (b) {
      JS_EXT.forEach(function (e) { cands.push(b + e); });
      JS_INDEX.forEach(function (e) { cands.push(b + e); });
      // TS 里 './x.js' 实际指向 './x.ts'
      var mm = /^(.*)\.(js|mjs|cjs|jsx)$/.exec(b);
      if (mm) { cands.push(mm[1] + ".ts", mm[1] + ".tsx", mm[1] + ".mts", mm[1] + ".cts"); }
    });
    for (var i = 0; i < cands.length; i++) if (set[cands[i]] && langOf(cands[i]) === "js") return { target: cands[i] };
    for (var j = 0; j < cands.length; j++) if (set[cands[j]]) return { target: cands[j] };
    return { unresolved: true };
  }

  function commonRootHint(from) {
    // 取文件路径中最后一个 src/ 之前的部分作为项目根
    var i = from.lastIndexOf("/src/");
    if (from.indexOf("src/") === 0) return "";
    return i >= 0 ? from.slice(0, i) : "";
  }

  function pyModuleCandidates(modPath) {
    return [modPath + ".py", modPath + ".pyi", modPath + "/__init__.py"];
  }

  function resolvePy(from, ref, set, roots) {
    var spec = ref.spec;
    var targets = [];
    var modPaths = [];
    if (spec[0] === ".") {
      var dots = /^\.+/.exec(spec)[0].length;
      var base = dirOf(from);
      for (var d = 1; d < dots; d++) base = dirOf(base);
      var rest = spec.slice(dots).replace(/\./g, "/");
      modPaths.push(rest ? join(base, rest) : base);
    } else {
      var rel = spec.replace(/\./g, "/");
      roots.forEach(function (r) { modPaths.push(join(r, rel)); });
    }
    var found = null;
    for (var i = 0; i < modPaths.length && !found; i++) {
      var c = pyModuleCandidates(modPaths[i]);
      for (var k = 0; k < c.length; k++) if (set[c[k]]) { found = c[k]; break; }
    }
    if (found) targets.push(found);
    // from pkg import submodule：名字本身可能是子模块
    if (ref.kind === "from" && ref.names) {
      ref.names.forEach(function (nm) {
        for (var i = 0; i < modPaths.length; i++) {
          var c = pyModuleCandidates(join(modPaths[i], nm));
          for (var k = 0; k < c.length; k++) if (set[c[k]]) { if (targets.indexOf(c[k]) < 0) targets.push(c[k]); return; }
        }
      });
    }
    if (targets.length) return { targets: targets };
    if (spec[0] === ".") return { unresolved: true };
    return { external: spec.split(".")[0] };
  }

  function pyRoots(files) {
    var roots = { "": true };
    files.forEach(function (f) {
      if (langOf(f.path) !== "py") return;
      // 包目录向上走到没有 __init__.py 的地方，就是导入根
      var d = dirOf(f.path);
      while (d && files.some(function (g) { return g.path === d + "/__init__.py"; })) d = dirOf(d);
      roots[d] = true;
      var parts = f.path.split("/");
      for (var i = 0; i < parts.length - 1; i++) if (parts[i] === "src") roots[parts.slice(0, i + 1).join("/")] = true;
    });
    return Object.keys(roots);
  }

  function resolveGo(ref, goModule, goPkgs) {
    if (!goModule || (ref.spec !== goModule && ref.spec.indexOf(goModule + "/") !== 0)) {
      if (ref.spec.indexOf(".") < 0) return { external: ref.spec + "（标准库）" };
      return { external: ref.spec.split("/").slice(0, 3).join("/") };
    }
    var sub = ref.spec.slice(goModule.length).replace(/^\//, "");
    return { targets: goPkgs[sub] || [], pkg: true };
  }

  function resolveJvm(ref, classIndex) {
    var spec = ref.spec;
    if (/\.\*$/.test(spec)) {
      var pkg = spec.slice(0, -2).replace(/\./g, "/");
      var hits = classIndex.byPkg[pkg] || [];
      return hits.length ? { targets: hits } : { external: spec.split(".").slice(0, 2).join(".") };
    }
    var p = spec.replace(/\./g, "/");
    if (classIndex.byClass[p]) return { targets: [classIndex.byClass[p]] };
    // 内部类 / Kotlin 顶层函数：去掉最后一段再找
    var parent = p.replace(/\/[^/]+$/, "");
    if (parent !== p && classIndex.byClass[parent]) return { targets: [classIndex.byClass[parent]] };
    return { external: spec.split(".").slice(0, 2).join(".") };
  }

  function jvmIndex(files) {
    var byClass = {}, byPkg = {};
    files.forEach(function (f) {
      if (langOf(f.path) !== "jvm") return;
      var noExt = f.path.replace(/\.[^.]+$/, "");
      var keys = [noExt];
      var m = /(?:^|\/)src\/(?:main|test)\/(?:java|kotlin)\/(.+)$/.exec(noExt);
      if (m) keys.push(m[1]);
      keys.forEach(function (k) {
        byClass[k] = f.path;
        var pkg = dirOf(k);
        (byPkg[pkg] = byPkg[pkg] || []).push(f.path);
      });
    });
    return { byClass: byClass, byPkg: byPkg };
  }

  function resolveRust(from, ref, set) {
    var dir = dirOf(from);
    var stem = from.replace(/\.rs$/, "");
    var base = from.split("/").pop();
    var modDir = (base === "mod.rs" || base === "lib.rs" || base === "main.rs") ? dir : stem;
    function findMod(d, name) {
      var c = [join(d, name + ".rs"), join(d, name + "/mod.rs")];
      for (var i = 0; i < c.length; i++) if (set[c[i]]) return c[i];
      return null;
    }
    if (ref.spec.indexOf("inc:") === 0) {
      var t = join(dir, ref.spec.slice(4));
      return set[t] ? { targets: [t] } : { unresolved: true };
    }
    if (ref.spec.indexOf("mod:") === 0) {
      var t2 = findMod(modDir, ref.spec.slice(4));
      return t2 ? { targets: [t2] } : { unresolved: true };
    }
    var segs = ref.spec.slice(4).split("::").filter(Boolean);
    if (!segs.length) return { skip: true };
    var head = segs[0];
    if (head === "std" || head === "core" || head === "alloc") return { external: head };
    var crateRoots = [];
    ["src/lib.rs", "src/main.rs"].forEach(function (s) {
      var idx = from.indexOf("/" + s);
      if (from.indexOf(s) === 0) crateRoots.push("src");
      else if (idx >= 0) crateRoots.push(from.slice(0, idx + 1) + "src");
    });
    if (!crateRoots.length) crateRoots.push(dirOf(from));
    var startDirs = [], rest = segs.slice(1);
    if (head === "crate") startDirs = crateRoots;
    else if (head === "self") startDirs = [modDir];
    else if (head === "super") {
      var sd = modDir, k = 0;
      while (segs[k] === "super") { sd = dirOf(sd); k++; }
      startDirs = [sd];
      rest = segs.slice(k);
    } else {
      // 2018 风格：先当本 crate 顶层模块，再当外部 crate
      startDirs = crateRoots;
      rest = segs;
    }
    for (var s = 0; s < startDirs.length; s++) {
      var d = startDirs[s];
      var last = null;
      var chain = [];
      for (var r = 0; r < rest.length; r++) {
        var f = findMod(d, rest[r]);
        if (!f) break;
        chain.push(f);
        last = f;
        d = join(d, rest[r]);
      }
      if (last) return { targets: [last] };
      if (head === "self" || head === "super") return { targets: [], skip: true };
    }
    if (head === "crate") return { unresolved: true };
    return { external: head };
  }

  function resolveC(from, ref, set, files) {
    if (ref.kind === "system") {
      var t0 = files.filter(function (f) { return f.path === ref.spec || f.path.endsWith("/" + ref.spec); });
      if (!t0.length) return { external: ref.spec };
    }
    var t = join(dirOf(from), ref.spec);
    if (set[t]) return { targets: [t] };
    var hits = files.filter(function (f) { return f.path === ref.spec || f.path.endsWith("/" + ref.spec) || f.path.endsWith("/include/" + ref.spec); });
    if (hits.length) return { targets: [hits[0].path] };
    return ref.kind === "system" ? { external: ref.spec } : { unresolved: true };
  }

  // files: [{ path, text }]
  function buildGraph(input) {
    var files = input
      .map(function (f) { return { path: normPath(f.path).replace(/^\/+/, ""), text: f.text }; })
      .filter(function (f) { return langOf(f.path) && !shouldSkip(f.path); });
    // 拖入文件夹时第一段是文件夹名，保留原样即可
    var set = makeIndex(files);
    var roots = pyRoots(files);
    var jvm = jvmIndex(files);
    var goModule = null;
    input.forEach(function (f) {
      if (/(^|\/)go\.mod$/.test(f.path) && !goModule) {
        var m = /^\s*module\s+(\S+)/m.exec(f.text || "");
        if (m) goModule = m[1];
      }
    });
    var goPkgs = {};
    var goRoot = "";
    input.forEach(function (f) { if (/(^|\/)go\.mod$/.test(f.path)) goRoot = dirOf(normPath(f.path)); });
    files.forEach(function (f) {
      if (langOf(f.path) !== "go" || /_test\.go$/.test(f.path)) return;
      var d = dirOf(f.path);
      var sub = goRoot ? (d === goRoot ? "" : d.slice(goRoot.length + 1)) : d;
      (goPkgs[sub] = goPkgs[sub] || []).push(f.path);
      if (!goRoot) {
        // 没有 go.mod 时，也按每一级目录后缀匹配
      }
    });

    var nodes = {};
    files.forEach(function (f) { nodes[f.path] = { id: f.path, lang: langOf(f.path), external: false }; });
    var edges = {};
    var unresolved = [];
    var externals = {};

    function addEdge(a, b, kind) {
      if (a === b) return;
      var key = a + "\u0000" + b;
      if (!edges[key]) edges[key] = { from: a, to: b, kinds: [] };
      if (edges[key].kinds.indexOf(kind) < 0) edges[key].kinds.push(kind);
    }

    function addExternal(name, from, lang) {
      var id = "ext:" + name;
      if (!nodes[id]) nodes[id] = { id: id, label: name, lang: lang, external: true };
      externals[name] = (externals[name] || 0) + 1;
      addEdge(from, id, "external");
    }

    files.forEach(function (f) {
      var lang = langOf(f.path);
      var refs = extract(f.text || "", lang);
      refs.forEach(function (ref) {
        var r;
        if (lang === "js") {
          r = resolveJs(f.path, ref.spec, set);
          if (r.target) r = { targets: [r.target] };
        } else if (lang === "py") r = resolvePy(f.path, ref, set, roots);
        else if (lang === "go") r = resolveGo(ref, goModule, goPkgs);
        else if (lang === "jvm") r = resolveJvm(ref, jvm);
        else if (lang === "rs") r = resolveRust(f.path, ref, set);
        else if (lang === "c") r = resolveC(f.path, ref, set, files);
        if (!r || r.skip) return;
        if (r.targets) {
          r.targets.forEach(function (t) {
            // Go 按包引用：同包文件之间不算，引用包里每个文件
            if (lang === "go" && dirOf(t) === dirOf(f.path)) return;
            addEdge(f.path, t, ref.kind);
          });
        } else if (r.external) addExternal(r.external, f.path, lang);
        else if (r.unresolved) unresolved.push({ from: f.path, spec: ref.spec.replace(/^(mod|use|inc):/, "") });
      });
    });

    return {
      files: files.map(function (f) { return f.path; }),
      nodes: nodes,
      edges: Object.keys(edges).map(function (k) { return edges[k]; }),
      unresolved: unresolved,
      externals: externals,
      goModule: goModule
    };
  }

  // Tarjan 强连通分量，找出循环依赖
  function findCycles(nodeIds, edges) {
    var adj = {};
    nodeIds.forEach(function (n) { adj[n] = []; });
    edges.forEach(function (e) { if (adj[e.from] && adj[e.to]) adj[e.from].push(e.to); });
    var index = 0, stack = [], onStack = {}, idx = {}, low = {}, comps = [];
    function strong(v) {
      idx[v] = low[v] = index++;
      stack.push(v); onStack[v] = true;
      adj[v].forEach(function (w) {
        if (idx[w] === undefined) { strong(w); low[v] = Math.min(low[v], low[w]); }
        else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
      });
      if (low[v] === idx[v]) {
        var comp = [];
        var w;
        do { w = stack.pop(); onStack[w] = false; comp.push(w); } while (w !== v);
        comps.push(comp);
      }
    }
    nodeIds.forEach(function (n) { if (idx[n] === undefined) strong(n); });
    return comps.filter(function (c) { return c.length > 1; }).map(function (c) { return c.sort(); });
  }

  // 分层布局：按最长依赖深度分列，列内用重心法减少交叉
  function layout(nodeIds, edges, opts) {
    opts = opts || {};
    var colW = opts.colW || 260, rowH = opts.rowH || 34;
    var ids = nodeIds.slice();
    var inSet = {};
    ids.forEach(function (n) { inSet[n] = true; });
    var es = edges.filter(function (e) { return inSet[e.from] && inSet[e.to]; });
    var cycles = findCycles(ids, es);
    var group = {};
    ids.forEach(function (n) { group[n] = n; });
    cycles.forEach(function (c, i) { c.forEach(function (n) { group[n] = "cycle#" + i; }); });
    var succ = {}, preds = {};
    var groups = {};
    ids.forEach(function (n) { groups[group[n]] = true; succ[group[n]] = {}; preds[group[n]] = {}; });
    es.forEach(function (e) {
      var a = group[e.from], b = group[e.to];
      if (a !== b) { succ[a][b] = true; preds[b][a] = true; }
    });
    // 深度：从入口（没人引用的）开始，depth = max(pred)+1
    var depth = {};
    var order = [];
    var indeg = {};
    Object.keys(groups).forEach(function (g) { indeg[g] = Object.keys(preds[g]).length; depth[g] = 0; });
    var queue = Object.keys(groups).filter(function (g) { return indeg[g] === 0; });
    while (queue.length) {
      var g = queue.shift();
      order.push(g);
      Object.keys(succ[g]).forEach(function (s) {
        depth[s] = Math.max(depth[s], depth[g] + 1);
        if (--indeg[s] === 0) queue.push(s);
      });
    }
    var cols = {};
    ids.forEach(function (n) { var d = depth[group[n]] || 0; (cols[d] = cols[d] || []).push(n); });
    var colKeys = Object.keys(cols).map(Number).sort(function (a, b) { return a - b; });
    colKeys.forEach(function (d) { cols[d].sort(); });
    var outAdj = {}, inAdj = {};
    ids.forEach(function (n) { outAdj[n] = []; inAdj[n] = []; });
    es.forEach(function (e) { outAdj[e.from].push(e.to); inAdj[e.to].push(e.from); });
    var pos = {};
    function place() {
      colKeys.forEach(function (d) { cols[d].forEach(function (n, i) { pos[n] = { col: d, row: i }; }); });
    }
    place();
    for (var it = 0; it < 6; it++) {
      var forward = it % 2 === 0;
      var ks = forward ? colKeys : colKeys.slice().reverse();
      ks.forEach(function (d) {
        var neigh = forward ? inAdj : outAdj;
        cols[d].sort(function (a, b) {
          function bary(n) {
            var ns = neigh[n].filter(function (x) { return pos[x]; });
            if (!ns.length) return pos[n].row;
            return ns.reduce(function (s, x) { return s + pos[x].row; }, 0) / ns.length;
          }
          return bary(a) - bary(b) || (a < b ? -1 : 1);
        });
        cols[d].forEach(function (n, i) { pos[n].row = i; });
      });
    }
    var maxRows = 0;
    colKeys.forEach(function (d) { maxRows = Math.max(maxRows, cols[d].length); });
    var result = {};
    colKeys.forEach(function (d, ci) {
      var offset = (maxRows - cols[d].length) / 2;
      cols[d].forEach(function (n, i) {
        result[n] = { x: 30 + ci * colW, y: 30 + (i + offset) * rowH, col: ci, row: i };
      });
    });
    return { pos: result, cols: colKeys.length, rows: maxRows, colW: colW, rowH: rowH, cycles: cycles };
  }

  var api = {
    LANGS: LANGS,
    langOf: langOf,
    shouldSkip: shouldSkip,
    extract: extract,
    stripComments: stripComments,
    buildGraph: buildGraph,
    findCycles: findCycles,
    layout: layout
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ImportWeb = api;
})(typeof window !== "undefined" ? window : globalThis);

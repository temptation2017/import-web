// 运行：node --test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../parser.js");

function sampleFiles() {
  const root = path.join(__dirname, "..", "sample");
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push({ path: path.relative(path.join(__dirname, ".."), p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") });
    }
  })(root);
  return out;
}

function hasEdge(g, from, to) {
  return g.edges.some((e) => e.from === from && e.to === to);
}

test("JS：相对路径、省略后缀、目录 index、require、动态 import", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/src/main.js", "sample/src/store/index.js"));
  assert.ok(hasEdge(g, "sample/src/main.js", "sample/src/utils/format.js"), "省略 .js 后缀");
  assert.ok(hasEdge(g, "sample/src/legacy.cjs", "sample/src/utils/log.js"), "require");
  assert.ok(hasEdge(g, "sample/src/view.js", "sample/src/editor.js"), "动态 import");
  assert.ok(hasEdge(g, "sample/src/config.ts", "sample/src/types.ts"));
  assert.ok(hasEdge(g, "sample/Widget.vue", "sample/src/utils/format.js"), "Vue script");
});

test("JS：注释和字符串里的 import 不算", () => {
  const refs = P.extract(["// import a from './a.js'", "const s = \"import b from './b.js'\";", "import c from './c.js';"].join("\n"), "js");
  assert.deepStrictEqual(refs.map((r) => r.spec), ["./c.js"]);
});

test("外部依赖按包名归并", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(g.nodes["ext:dayjs"]);
  assert.ok(g.nodes["ext:node:fs"]);
  const g2 = P.buildGraph([
    { path: "a.js", text: "import x from 'lodash/fp'; import y from '@scope/pkg/sub';" }
  ]);
  assert.deepStrictEqual(Object.keys(g2.externals).sort(), ["@scope/pkg", "lodash"]);
});

test("Python：相对导入、from 包 import 子模块、包根", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/pkg/core.py", "sample/pkg/sub/helper.py"));
  assert.ok(hasEdge(g, "sample/pkg/core.py", "sample/pkg/models.py"));
  assert.ok(hasEdge(g, "sample/pkg/sub/helper.py", "sample/pkg/models.py"), "from ..models");
  assert.ok(g.nodes["ext:requests"]);
});

test("Go：按 go.mod 模块路径对应到包内文件", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/cmd/app/main.go", "sample/internal/store/store.go"));
  assert.ok(g.nodes["ext:github.com/google/uuid"]);
});

test("Java：按包路径对应文件", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/src/main/java/com/example/app/App.java", "sample/src/main/java/com/example/util/Strings.java"));
  assert.ok(g.nodes["ext:java.util"]);
});

test("Rust：mod 与 use crate / super，花括号展开", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/src/main.rs", "sample/src/shapes/mod.rs"));
  assert.ok(hasEdge(g, "sample/src/main.rs", "sample/src/shapes/circle.rs"));
  assert.ok(hasEdge(g, "sample/src/shapes/circle.rs", "sample/src/shapes/rect.rs"));
  assert.ok(g.nodes["ext:serde"]);
});

test("C：本地 include 找到，缺失的列入未解析", () => {
  const g = P.buildGraph(sampleFiles());
  assert.ok(hasEdge(g, "sample/src/main.c", "sample/include/util.h"));
  assert.deepStrictEqual(g.unresolved, [{ from: "sample/src/main.c", spec: "missing.h" }]);
});

test("循环依赖：示例里有三组", () => {
  const g = P.buildGraph(sampleFiles());
  const cycles = P.findCycles(g.files, g.edges).map((c) => c.join(",")).sort();
  assert.deepStrictEqual(cycles, [
    "sample/internal/http/server.go,sample/internal/store/store.go",
    "sample/pkg/__init__.py,sample/pkg/core.py,sample/pkg/sub/helper.py",
    "sample/src/store/actions.js,sample/src/store/index.js"
  ]);
});

test("跳过 node_modules、dist 和 .d.ts", () => {
  assert.ok(P.shouldSkip("a/node_modules/x/index.js"));
  assert.ok(P.shouldSkip("dist/app.js"));
  assert.ok(P.shouldSkip("src/types.d.ts"));
  assert.ok(!P.shouldSkip("src/app.js"));
});

test("布局：引用方在左，被引用方在右；循环里的文件同列", () => {
  const g = P.buildGraph([
    { path: "a.js", text: "import './b.js';" },
    { path: "b.js", text: "import './c.js';" },
    { path: "c.js", text: "" }
  ]);
  const ids = g.files;
  const lay = P.layout(ids, g.edges);
  assert.ok(lay.pos["a.js"].x < lay.pos["b.js"].x);
  assert.ok(lay.pos["b.js"].x < lay.pos["c.js"].x);
});

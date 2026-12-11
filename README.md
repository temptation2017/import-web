# import-web · 代码导入关系图

把一个源码文件夹拖进浏览器，画出文件之间**谁 import 谁**。纯前端，文件不会上传。

在线使用：https://temptation2017.github.io/import-web/

![示例项目的导入关系图](screenshot.png)

起因：HN 上的「Visualizing code helps a lot」提到，看一堆文字解释代码很累，真正想看的是模块之间的容器和关系。import-web 只做其中一件小事：不借助 AI，直接从 import 语句算出文件级依赖图。

## 能做什么

- 拖入文件夹（或选择文件夹 / 多个文件），自动识别源码并画图。
- 按依赖深度从左到右分层：左边是引用别人的入口文件，右边是被引用的底层文件。
- **循环依赖**用红色标出，并在下方列出每一组。
- 点一个文件，右侧显示它引用了谁、谁引用了它，以及顺着引用链**改动可能波及**的文件。
- 统计被引用最多（扇入）和引用最多（扇出）的文件，以及外部依赖（第三方包、标准库）的使用次数。
- 按语言筛选、查找文件名、显示/隐藏外部依赖、隐藏没有引用关系的文件。
- 导出当前图为 SVG。
- 也可以粘贴代码：每个文件前加一行 `// file: 路径`（或 `# file: 路径`）。

## 支持的语言

| 语言 | 识别的写法 | 如何对应到文件 |
| --- | --- | --- |
| JS / TS / JSX / TSX / Vue / Svelte | `import`、`export … from`、`require()`、动态 `import()` | 相对路径，自动补后缀和 `/index.*`；TS 里写 `.js` 会对应到 `.ts`；`@/`、`~/` 别名按 `src/` 或根目录尝试 |
| Python | `import a.b`、`from .x import y`、括号多行导入 | 相对导入按点号层级；绝对导入从包根、`src/` 或项目根查找，`from pkg import submodule` 也会连到子模块 |
| Go | `import "…"` 和分组导入 | 读 `go.mod` 的 `module`，把模块内的包对应到该目录下的 `.go` 文件 |
| Java / Kotlin | `import a.b.C`、`import a.b.*` | 按包路径对应文件，兼容 `src/main/java` 等源码根 |
| Rust | `mod x;`、`use crate::…`、`use super::…`、`include!` | 按 `x.rs` / `x/mod.rs` 查找，支持 `use a::{b, c}` 展开 |
| C / C++ | `#include "…"`、`#include <…>` | 先按当前目录，再按路径后缀（如 `include/`）查找 |

会跳过 `node_modules`、`.git`、`dist`、`build`、`target`、`vendor`、虚拟环境、`__pycache__`、压缩文件和 `.d.ts`。

## 怎么用

线上直接打开即可。本地使用：

```bash
git clone https://github.com/temptation2017/import-web.git
cd import-web
python3 -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/
```

也可以直接双击 `index.html`。示例已经内嵌在页面里，点「加载示例项目」就能看到效果；地址后加 `?sample=1` 会自动加载示例。

然后把源码文件夹拖到页面上，或点「选择文件夹」。

## 示例

`sample/` 是一个虚构的混合语言小项目，里面故意放了三组循环依赖：

- JS：`src/store/index.js` 与 `src/store/actions.js` 互相引用
- Python：`pkg/__init__.py` → `pkg/core.py` → `pkg/sub/helper.py` → `pkg/core.py`
- Go：`internal/store` 与 `internal/http` 两个包互相引用

另外 `src/main.c` 里有一个 `#include "missing.h"`，会出现在「未能对应到项目文件的相对引用」里。

## 测试

```bash
node --test
```

解析和布局逻辑在 `parser.js`，不依赖浏览器，测试直接用 Node 跑。

## 限制

- 只做静态文本匹配，不执行代码。运行时拼接出来的路径、变量形式的 `require` 识别不到。
- JS 的路径别名只处理常见的 `@/` 和 `~/`，不读取 `tsconfig.json`、webpack 或 Vite 的别名配置。
- Go 依赖 `go.mod`；没有 `go.mod` 时，模块内导入会被当作外部依赖。
- Rust 的 `use` 只连到最后一个能对应上的模块文件，不区分导入的是函数还是类型。
- 文件很多时图会比较宽，可以先按语言筛选，或在图里横向滚动。
- 拖放文件夹依赖浏览器的 `webkitGetAsEntry`，Chrome、Edge、Firefox、Safari 的较新版本都支持；不行时用「选择文件夹」。

## 后续可以改进

- 读取 `tsconfig.json` 的 `paths` 别名。
- 目录级聚合视图，大项目先看目录之间的关系。
- 导出 JSON / Graphviz DOT。
- 支持更多语言（PHP、Ruby、Swift）。

## 许可

MIT

# PDF 万能工具箱（纯浏览器端 PDF 工具）

一个**纯前端**的 PDF 万能工具箱：15 个核心工具 + 45 个「更多」工具，所有文件处理都在你的浏览器内通过 WebAssembly/JS 完成，
**文件字节绝不发送到任何服务器**。部署方只需提供静态资源服务，服务器上不留任何用户文件。

> 🌐 **在线使用：<https://pdftools.isam.top/>** —— 已上线（Vercel 静态托管，`push` main 自动部署，1-2 分钟生效）

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FSam5440%2Fpdf-toolkit&project-name=pdf-toolkit)

![主界面（浅色）](docs/screenshots/home-light.png)

![主界面（深色）](docs/screenshots/home-dark.png)

## 隐私与安全模型

- **文件不出浏览器**：合并、拆分、水印、压缩、OCR、加密……全部在浏览器内的
  WASM/JS 引擎（pdf-lib、pdf.js、mupdf-wasm、Tesseract.js）中完成；后台仅为静态站点。
- **密码不落盘**：密码仅存在于当前标签页内存，用于处理后即丢弃；不写入
  localStorage / IndexedDB / 历史记录 / 网络（历史记录保存前会剔除含
  pass/password/secret/token 字样的选项键）。
- **历史记录在本地**：处理历史与输出文件引用保存在浏览器 IndexedDB（有配额管理），
  可随时在「历史」页删除或清空；清除浏览器数据即彻底清除。
- **任务历史与一键复原**：每个生成任务自动存档完整参数（敏感键剔除）+ 输入/输出文件 +
  表单快照，「历史」页对任意记录一键复原（文件与参数自动回填工具页）。
- **工作流**：把历史任务参数任意拼接成流水线，运行时选择起始文件后依序自动执行，
  每步产物自动作为下一步输入（顶栏「工作流」）。
- **本地数据库**：历史、暂存区、外挂字体、设置与工作流集中管理（`#/data`），
  一键整库导出为 ZIP 备份 / 从备份恢复——换设备、清浏览器数据前先导出。
- **断网可用（PWA）**：Service Worker 预缓存应用壳与全部启动资产，断网后整页重载、
  关闭重开、安装为桌面/手机应用（manifest + 独立窗口）都能完整启动；OCR 语言包、
  中文字体、pdf.js 资源、pandoc/typst 引擎用过的即持久缓存，之后处理过程零网络。
  已通过两条严格 e2e 验证：进程级断网（服务真被杀）后整页重载并完成真实处理；
  SPA 内导航与文件处理零网络请求。
- **匿名访问统计**：线上站点接入百度统计（仅 `pdftools.isam.top` 域名注入 `hm.js`；
  本地开发/部署预览环境不加载），只上报页面路径、访问时段等匿名浏览数据（SPA 的
  hash 路由转为虚拟路径计入，可区分各工具页）；**不含任何文件内容、表单输入或密码**。
  广告拦截器拦截后其余功能完全不受影响。

## 功能总览（15 个核心工具）

| 分组 | 工具 | 说明 |
|---|---|---|
| 优化 | PDF 压缩 | 三种模式寻优：智能图像重压 / 栅格化重建 / 结构无损；目标体积 + SSIM 质量评估 + 候选列表与推荐 |
| 页面 | 合并 PDF | 多文件按顺序合并，可各自选择页范围 |
| 页面 | 拆分 PDF | 按每 N 页 / 自定义范围拆分，ZIP 批量下载 |
| 页面 | 页面整理 | 缩略图工作台：拖拽重排、旋转、删除、复制、插入空白页、撤销重做 |
| 页面 | 页面编辑 | 添加文字/图片/形状（高亮/矩形/椭圆），拖动缩放删除，导出真实 PDF |
| 内容 | 添加水印 | 批量添加文字或图片水印，切换文件预览、改名、拖动定位、全屏铺满、设置页范围与模板变量。可导出图片型 PDF，打包 ZIP 或分别下载 |
| 内容 | PDF 叠加 | 底稿×覆盖稿逐页配对，缩放/位置/透明度/前后层 |
| 内容 | OCR 文字识别 | Tesseract.js 本地识别（简/繁/英，可多选），输出可搜索 PDF（图像页+不可见文字层）与 .txt；扫描页自动回退 |
| 内容 | 提取文本 | 按页范围提取原生文字为 .txt |
| 转换 | Word/PPT 转 PDF | 浏览器端**近似转换**（见下方限制） |
| 转换 | 图片转 PDF | 多图排序、纸张/边距/适应方式、EXIF 方向识别 |
| 转换 | PDF 转图片 | 按范围导出 PNG/JPEG，可调 DPI 与质量 |
| 转换 | 提取图片 | 提取 PDF 内嵌图像（区分原图提取与页面渲染，SMask 透明合成） |
| 安全 | 密码保护 | AES-256 打开密码 + 权限控制；凭密码解锁移除；错误密码明确反馈 |
| 检查 | PDF 比较 | 逐页像素差异（阈值可控）+ 文本行级 diff，并排/叠加/差异高亮/联动缩放，报告导出 |

### 水印工具页一览

添加多份 PDF 后可以逐份预览，同一组图层会应用到全部文件。列表中的重命名会同步到本地暂存区，不修改磁盘原件。导出名采用 `文档名_水印_文字前10个字符.pdf`，取第一个生效的文字层并展开变量。只有图片层时使用水印图片名称，重名文件自动编号。

默认保留原 PDF 文字。勾选「导出为图片型 PDF」后，各页会连同水印一起栅格化，文字将无法直接选择或搜索，链接和表单也不再可交互。批量任务支持打包 ZIP、分别下载、仅生成三种方式。浏览器若拦截多个下载，可在结果区选择 ZIP。

![水印工具页](docs/screenshots/tool-watermark-light.png)

## 更多工具（45 个，对齐 PDF24）

在 15 个核心工具之外，另有一组「更多」工具，集中在**「更多工具页」**（侧边栏「更多 → 更多工具页」，
或首页底部入口）。**收藏系统**：首页只显示已收藏的工具（默认 = 15 个核心工具 +
Markdown 转 PDF、裁剪 PDF、万能格式转换、图片拼接/裁剪/加文字等 17 个常用扩展工具（「实用工具」
分组整组默认收藏且排在最前），共 32 个），每张卡片右上角
有 ★ 星标——白色为未收藏、黄色为已收藏，点击即收藏/取消并保存在本机浏览器；「更多工具页」按
7 个功能分类展示全部扩展工具（核心工具也列在页尾目录，方便随时调整收藏），首页与专项页均按
分类分区显示。设置里可一键恢复默认收藏。与 PDF24（tools.pdf24.org/zh）的完整功能对照见
[docs/pdf24-comparison.md](docs/pdf24-comparison.md)。

| 分类 | 工具 |
|---|---|
| 页面 | 旋转 PDF · 删除 PDF 页面 · 提取 PDF 页面 · 每页页面数（2/4/6/9/16 合 1）· 页面切半 · 裁剪 PDF · 更改页面大小 · 添加页码 · 添加书签 |
| 信息与安全 | 修改文档信息 · 移除元数据 · 查看器偏好 · PDF 涂黑（真删除文字）· PDF 签署 · 填写 PDF 表单 · 创建可填写表单 · 密码生成器 |
| 优化与修复 | 扁平化 PDF（表单/栅格双模式）· 栅格化 PDF · 修复 PDF |
| 查看与检查 | PDF 查看器 · PDF 搜索 |
| 创建与转换 | 生成 PDF · 文本/Markdown 转 PDF · 网页转 PDF · 扫描件转 PDF · 发票生成 |
| 实用工具 | **格式转换**（万能互转：PDF 与 Word/PPT/Excel/HTML/Markdown/RTF/EPUB/ODF/图片/TIFF/SVG/HEIC/WebP，上传自动识别源格式、目标随源联动；含 PDF 转图片/多页 TIFF/SVG、图片型 PPT、WebP/HEIC 转 JPG/PNG、RTF/EPUB/ODF/Excel/SVG/TIFF/HEIC 转 PDF 等原 20 个「xx 转 xx」工具全部能力）· 识别二维码（本地解码）· 哈希计算（MD5/SHA-1/SHA-256/SHA-512）· 文本加解密（AES/DES/3DES/RC4/Base64/URL）· 图片文字识别（OCR）· 文件床（上传生成分享链接：内置可直传自动取链的 onlyfiles/tmpfiles，yohuo 稳定直链需按 docs/filebed-proxy.md 自部署 Worker 中转，支持自定义端点）· 图床（上传图片一键生成 URL/Markdown/HTML/BBCode 外链：GitHub 仓库稳定直链可嵌入，token 仅存本页内存；上传记录本地永久保存，支持失效检测与一键重传）· 文本床（文本/代码一键生成分享链接，6 个免费服务：rentry 永久可编辑 / dpaste / paste.gg / GitHub Gist / 文件床文本快传；编辑码存本机，记录永久保存可检测失效与重传）· 文件剪贴板（任意文件一键复制到系统剪贴板、从剪贴板粘贴/读取文件：图片转 PNG 全平台通用，其它文件走 Chromium 自定义格式可跨窗口互贴，全程本地）· 移除字体嵌入限制（TTF/OTF/WOFF 的 fsType→0 解锁嵌入，可选改名版与原字体并存，zip 内 GBK 文件名自动修复，文件名/后缀可自定义）· 代码截图（源码渲染为精美分享图：40+ 语言语法高亮、10 种配色主题、行号与起始行号、指定行高亮、macOS/Windows 窗口栏、纯色/渐变/透明背景与投影，Canvas 直绘零网络，导出 PNG/SVG，可从文件导入自动识别语言） |

> **Markdown 转 PDF/Word/图片（双栏工作台 + 多引擎，默认收藏）**：左编辑器 + 右双模式
> 预览（「即时」HTML 排版预览 /「PDF 版式」页面画布，滚动同步、全屏、加载示例），
> 上传的 .md 载入编辑器可继续修改，内容与参数自动暂存本机（刷新不丢）。渲染支持
> KaTeX 数学公式（`$…$` / `$$…$$` / `\(…\)` / `\[…\]`，行内/跨行块级定界符均可）、
> Mermaid（```mermaid）、思维导图（```mindmap）、
> GFM 表格/任务列表/脚注、代码块语法高亮（highlight.js，25 种常用语言，GitHub 色板，
> PDF/Word/预览三端一致），全部离线渲染，无需联网。表格上下留白对齐 GitHub 规范
> （margin-bottom 16px≈12pt 视觉白隙）。输出格式可选「图片」：逐页 PNG/JPEG
>（96–300 DPI）或整篇拼接长图，公式/表格所见即所得。
>
> **格式转换（万能互转，默认收藏）**：上传自动识别源格式（可手动改），目标列表随源
> 联动，参数按「源>目标」组合切换——合并原 20 个「xx 转 xx」扩展工具的全部能力：
> PDF 转 Word/PPT/Excel/HTML/Markdown/RTF/EPUB/ODF（文本级）、PDF 转图片/多页
> TIFF/SVG/图片型 PPT（幻灯片比例可跟随 PDF 首页或 16:9 / 4:3，观感 1:1），
> RTF/EPUB/ODF/Excel/SVG/TIFF/HEIC/WebP 转 PDF，WebP/HEIC 转 JPG/PNG（方向自动纠正）。
>
> **多引擎输出**（全部浏览器内完成，文件不出浏览器）：
> - PDF：①内置文本引擎（嵌入 Noto Sans SC，可框选/搜索/复制，公式图形高清混排）；
>   ②Typst 排版引擎（pandoc→typst + typst.ts WASM 编译，专业排版、公式原生矢量，
>   首次加载 28MB）；③浏览器打印引擎（Chrome 打印排版，打印对话框另存为 PDF）。
> - Word：①内置轻量引擎（直构 OOXML，毫秒级，真 Word 结构非 HTML 壳）；
>   ②Pandoc 高保真引擎（pandoc-wasm，脚注/任务列表/完整样式，首次加载 58MB）。
> - 重型 WASM 引擎二进制不进 git，用 `node scripts/fetch-engines.mjs` 重建到
>   `public/engines/`（构建 dist 时随 public/ 拷贝，之后完全离线可用）。
>
> **网页转 PDF**：粘贴 HTML 源码 / 输入网址抓取 / 上传 .html 三种来源进同一编辑器，
> 一键产出 **HTML 文件 + PDF** 双产物；内置引擎正文重排（文字可选中），可选「打印引擎」
> 走浏览器打印排版。粘贴源码在沙箱 iframe 中安全预览（全禁脚本）。
>
> 文本转 PDF、生成 PDF 与格式转换（RTF/EPUB/ODF/Excel→PDF）等全部文本类工具同样输出文本型
> PDF。字库再生成见 `scripts/build_text_fonts.py`。

## 界面与交互

### 三套图标方案

界面图标默认使用 **85 个**按统一规范手工绘制的单色线描 SVG（`src/assets/icons/`，
viewBox 48、2.5 线宽、currentColor 随主题）。设置页提供「图标方案」切换，三套语义一一对应：

| 方案 | 说明 |
|---|---|
| **手绘线描 SVG**（默认） | 单色线描，currentColor 随明暗主题 |
| **多彩手绘 SVG** | 85 个同构图多彩版本（固定 10 色调色板、微倾手绘技法） |
| **原版 emoji** | 系统 emoji 字符 |

规范与「新功能必须三套齐备」的硬性细则见 [docs/ICON-GUIDELINES.md](docs/ICON-GUIDELINES.md)。

### 壳层功能

- **首页收藏制**：首页只显示已收藏的工具（默认 32 个），卡片右上角 ★ 收藏/取消；
  左上角「PDF」品牌与侧边栏「首页」随时回到首页。
- **⌘K 全局搜索**：任意页面按 `⌘K` / `Ctrl+K`（或点顶栏「搜索工具…」）唤起命令面板，
  覆盖全部 60 个工具的名称/介绍/关键词，含主题切换、历史、设置等快捷操作；
  多关键词 AND 匹配、命中高亮、↑↓/Enter 键盘导航。
- **右侧 PDF 暂存区**：可直接在暂存区上传 PDF（「上传」按钮 / 空态点击 / 把文件
  拖到面板上），工具页上传与处理生成的 PDF 也会自动入架（跨工具持久，内存态）；
  可拖回左侧编辑区继续处理，列表/封面双视图，支持单件预览与一键预览全部；
  窄屏自动变为右侧抽屉（点外部关闭）。
- **本地历史记录**：处理完成后自动存档完整任务（IndexedDB，有配额管理，可关闭改手动），
  「历史」页随时查看参数详情/重新下载/一键复原/删除，设置里可调配额。
- **移动端适配**：窄屏下侧边栏收为图标栏、顶栏按钮图标化、弹窗转为底部贴边面板，
  手机浏览器可直接使用；输入框字号已规避 iOS 聚焦缩放。
- **PWA 安装**：支持安装为独立应用（桌面 Chrome/Edge「安装」、iOS「添加到主屏幕」），
  安装后离线可用；标题栏颜色跟随明暗主题。
- **开场动画**：启动时展示纸张扇形 + Logo 动画（纯 CSS，包体加载前即播），
  可在设置中关闭全部界面动效。

### 设置

主题（浅色/深色/跟随系统）· 主题色（中性/蓝/紫/绿/琥珀/红）· 圆角档位 · 动效开关 ·
图标方案 · 单文件大小上限 · 历史配额 · OCR DPI · 引擎状态（WASM）。

**引擎状态（WASM）**面板列出全部本地引擎（pdf-lib / pdf.js / MuPDF / Tesseract.js /
Pandoc / Typst / 中文字体包）的实时加载状态与体积，可手动「加载/重新检测」——
全部引擎按需加载、首次使用对应功能时才下载，之后走浏览器缓存，面板让这一过程可见可控。

## 快速开始

```bash
npm install
npm run dev          # 开发（Vite）
npm run build        # 产出纯静态 dist/
python3 scripts/serve.py dist 8137   # 本地预览（也可用任意静态服务器）
./start.sh           # 一键启动已构建站点并打开浏览器（默认 8137，被占用自动顺延）
```

macOS 可双击 `启动PDF工具箱.command`；旧版命令行压缩工具用 `启动PDF寻优工具.command`。

运行资产分两类：**字体/OCR 语言包/pdf.js 资源已随仓库分发**（`public/fonts`、
`public/tessdata`、`public/pdfjs`，约 40 MB，克隆即用）；**重型 WASM 引擎不进 git**，
首次构建前需重建到 `public/engines/`（缺了它只有 Markdown 转 PDF 的 Typst/Pandoc
引擎会 404，其余 53 个工具不受影响）：

```bash
node scripts/fetch-engines.mjs       # pandoc.wasm 58MB + typst wasm 28MB
python3 scripts/fetch_assets.py      # 可选：重下字体/语言包等运行资产
bash scripts/build_fonts.sh          # 可选：从 Google Fonts 可变字体生成中文字体子集
```

> 想参与开发？AI 编码代理请先读 [AGENTS.md](AGENTS.md)（架构/契约/踩坑清单），
> 引擎 op 协议见 [docs/CONTRACTS.md](docs/CONTRACTS.md)。

## 部署（任意静态托管）

### Vercel 一键部署

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FSam5440%2Fpdf-toolkit&project-name=pdf-toolkit)

点击按钮 → 用 GitHub 账号授权 → 确认即可。仓库内置 `vercel.json`：构建前先跑
`node scripts/fetch-engines.mjs` 下载重型 WASM 引擎（pandoc / Typst，`public/engines/`
不进 git），再 `vite build` —— 缺了这一步 md2pdf 的 Typst / Pandoc 引擎会 404。
`.wasm` / `.ttf` 等静态资源 Vercel 自带正确 MIME。

### 其他托管

`dist/` 是纯静态站点，支持子目录部署（相对路径 base）。注意为以下类型配置正确 MIME：

- `.wasm` → `application/wasm`（mupdf/pdf.js 引擎与 Tesseract）
- `.ttf` → `font/ttf`（Noto Sans SC 子集）
- `.traineddata` → `application/octet-stream`（OCR 语言包）
- `.mjs` → `application/javascript`（pdf.js worker）

nginx 参考：

```nginx
location /pdftool/ {
    alias /var/www/pdftool/dist/;
    types {
        application/wasm wasm;
        font/ttf ttf;
        application/octet-stream traineddata;
        text/html html; text/css css;
        application/javascript js mjs;
        image/png png; image/svg+xml svg;
    }
}
```

Caddy 更简单：静态文件服务默认带正确 MIME，直接 `pdftool.example.com { root * /var/www/pdftool/dist; file_server }`。

## 项目结构

```
压缩PDF/
  index.html + src/            Vite + 原生 ES modules（无框架，内联开场动画）
    main.js                    应用壳：路由/侧边栏/顶栏/首页/历史页/设置（含引擎状态面板）
    core/                      engine.js ↔ engine-worker.js（引擎池与全部 PDF op，Web Worker 执行）
                               engine-more.js（扩展 op）/ md*.*（Markdown→PDF/Word 多引擎链路）
                               wasm-registry.js（引擎加载状态中心）/ geometry/pagerange/ssim/
                               history(IndexedDB)/settings/fonts/files/download 等纯逻辑模块
    components/                ui.js（shadcn 风格基件）/ shadcn.js（控件自动增强）/ search.js（⌘K）/
                               tray.js（暂存区）/ input.js / icons.js（三套图标装载器）等
    tools/                     15 个核心工具控制器 + registry 注册表
    tools/more/                45 个扩展工具 + common.js / convert-core.js 公共件
    assets/icons/              85 个手绘单色 SVG（构建期内联；icons-color/ 为多彩版）
  public/engines/              重型 WASM 引擎（不进 git，fetch-engines.mjs 重建）
  public/fonts/                中文字体子集（水印/编辑/Typst 用）
  public/tessdata/             Tesseract 语言包（本地分发，处理不联网）
  public/pdfjs/                pdf.js cmaps / standard fonts / wasm
  scripts/                     构建/服务/测试/图标脚本（serve.py、fetch-engines.mjs 等）
  tests/                       unit(vitest 168) / e2e(Playwright 151) / verify(pytest 112 独立校验)
  pdf_optimizer.py             旧版 Python 压缩工具（独立保留可用）
```

## 测试

```bash
bash scripts/run_tests.sh
```

三层架构（详见 [tests/README.md](tests/README.md)）：

1. **vitest 单元测试（325 条）**：页范围/几何/平铺与全屏布局/模板变量/SSIM/文本 diff/
   收藏/搜索数据/引擎状态注册表等；
2. **Playwright 真实浏览器 e2e（226 条）**：全部工具的成功与关键失败链路 + 严格断网套件
   （真实 filechooser 上传、真实下载捕获，禁止 DOM 注入伪造）；
3. **pytest 独立校验（120 条）**：pypdf / PyMuPDF / Pillow 用不同引擎交叉验证浏览器产物
   （页数/顺序/加密/文字层/图像像素），「浏览器生产、Python 独立验证」。

另保留旧版压缩工具 `pdf_optimizer.py` 及其回归测试。

## 能力与限制（如实说明）

| 能力 | 现状与限制 |
|---|---|
| Office 转 PDF | **近似转换**：浏览器端渲染（docx-preview/pptx-preview）→ 图像 → PDF。复杂排版（页眉页脚、复杂表格、图表、艺术字）保真度有限；产物为页面图像、文字不可选中。需要高保真请用 Office/WPS 导出 PDF。界面内有醒目警告 |
| 旧版 .doc / .ppt | 浏览器无法解析旧二进制格式，**不支持**；请先另存为 .docx / .pptx（界面会明确提示） |
| 栅格化压缩 | 整页转为图像：文字不可选中、可放大查看但非矢量 |
| 加密密码 | 引擎限制：密码不能包含英文逗号 `,` 与等号 `=`；密码丢失无法找回（无后门，这同样是隐私保证） |
| 提取嵌入图像 | 输出的是 PDF 内嵌的原始图像（与「页面截图」不同）；CMYK 图像做近似 RGB 转换 |
| 大文件 | 浏览器内存受限。上传体积、渲染像素有可配置上限（设置弹窗），超限会警告或拒绝 |
| 水印/编辑 | 页面级编辑：添加/移动/删除所添加的内容，不修改既有段落文字；中文水印文字以高分辨率位图嵌入（规避浏览器引擎 CJK 字体内嵌缺陷，视觉无损、文字层不可选中） |

## 旧版工具

`pdf_optimizer.py`（Python 版 PDF 体积寻优）保留可用：
`python3 pdf_optimizer.py --cli 文件.pdf --target 20`（详见 `python3 pdf_optimizer.py --help`）。
新版浏览器工具箱与其互相独立。

## 许可证

[MIT](LICENSE)

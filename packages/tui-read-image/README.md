# @brightmeows/pi-tui-read-image

给 pi 的 Read 工具结果补内联图片渲染：Windows 链路上图片一律显示占位卡，本包接管 read 结果的渲染槽位，把图变成终端里直接可看的形态。

## 背景

pi 的内联图片只支持 kitty graphics 与 iTerm2 OSC 1337 两种协议（上游拒绝 sixel，见 earendil-works/pi PR #3603，理由是依赖外部工具）。
herdr 只实现 kitty graphics 并转发给外层终端，Windows Terminal 1.22 起只渲染 sixel，kitty graphics 至今未实现（microsoft/terminal #8389）。
传输层不是瓶颈：系统自带的 conhost 会丢弃 kitty APC 与 sixel DCS，微软随 Windows Terminal 1.22+ 分发、herdr 的 Windows 包也自带的 ConPTY 运行时逐字节透传。
herdr 0.9.5 起 pane 内带 TERM_PROGRAM=herdr，pi-tui 上游据此无条件判 kitty 能手且不分平台，外层终端不支持 kitty 时探测结果不可采信。
于是 WT 加 herdr 加 pi 的组合下两端协议对不上，read 读回的图片永远是一张占位卡。
pi 1.10.0 起图片占位改由工具行组件按终端能力直接挂载，不经 read 的渲染槽位；本包在 win32 进程内关掉 pi 的内联图片能力，再在 read 结果下方补自己的渲染。

Linux 侧没有 ConPTY 这一层，herdr 透传 kitty 到 Ghostty 等 kitty 系宿主全链路是活的，缺的只是探测：在环境里强设 `PI_IMAGE_PROTOCOL=kitty` 即可让 pi 原生渲染，本包在这些环境零行为。

## 行为

- 显式声明原生协议时整体让位：`PI_IMAGE_PROTOCOL` 或 settings 的 `terminal.images` 为 `kitty`、`iterm2` 时，本包不改协议、不关内建能力、不画字符画，交给 pi 原生渲染
- win32 下关闭 pi 内联图片能力：进程内默认 `PI_IMAGE_PROTOCOL=none` 并清探测缓存，pi 不再为画不出来的 kitty 图片预留空行；内建 read 渲染器对图片结果本就不输出文字，画面只剩本包的预览
- 接管 read 工具 renderResult 槽位，call 行由 pi 的通用 fallback 绘制（工具名加参数摘要）；结果 content 里的 image block 生成可显示形态后追加在内建输出之下
- 默认渲染 ANSI half-block 真彩色字符画，纯文本形态，herdr、ConPTY、nushell 全部透明放行
- 字符画下方附外部查看器入口：read 的路径还原成绝对路径并以 OSC 8 链接呈现，单击交给系统关联程序打开；Windows Terminal 下请单击，Ctrl+点击会由终端与 pi 各开一次；终端不支持超链接时只显示路径
- 非 herdr 会话先尝试 sixel（真像素，需 PowerShell Sixel 模块），模块缺失或转换失败自动落 half-block；Sixel 模块可用性进程内缓存，失败后不再重试
- 启动时在底部状态栏显示渲染模式提示，约 5 秒自动消失
- 生成异步进行，完成后触发本行重绘，首帧显示生成占位；转换结果按图片内容缓存，展开收起与会话分支重建复用

## 配置

| 环境变量 | 作用 |
|---|---|
| `PI_READ_IMAGE=off` | 完全禁用本包渲染，回到内建占位 |
| `PI_READ_IMAGE_SIXEL=1` | 在 herdr 会话内也尝试 sixel。herdr 官方只实现 kitty，sixel 透传没有实现依据，此开关仅作实验位 |
| `PI_IMAGE_PROTOCOL` | pi 的公开变量：win32 下未设置时由本包在进程内默认为 `none`；设为 `kitty` 或 `iterm2` 时本包整体让位；其余取值原样尊重 |

pi settings 的 `terminal.images` 优先于环境变量：指定具体协议时以 settings 为准并触发让位，设为 `false` 是明确的否决，本包照常接管。

真像素 sixel 的已证实路径是 Windows Terminal 直连（不经 herdr）加 `Install-Module Sixel -Scope CurrentUser`。

## 平台矩阵

| 环境 | 形态 |
|---|---|
| Windows Terminal 直连，装 Sixel 模块 | sixel 真像素 |
| Windows Terminal 直连，无 Sixel 模块 | half-block |
| Windows Terminal 加 herdr 加 nushell | half-block。WT 不实现 kitty，herdr 不实现 sixel，两端没有共同协议 |
| Windows 加 herdr 加 kitty 系外层终端，显式 `PI_IMAGE_PROTOCOL=kitty` | 本包让位，pi 原生 kitty |
| Linux 加 kitty 系宿主 | 本包零行为，走 `PI_IMAGE_PROTOCOL=kitty` 原生渲染 |

## 安装

```bash
pi install npm:@brightmeows/pi-tui-read-image
```

## 版本敏感性

本包依赖 pi 的公开扩展面（registerToolRenderer 责任链、renderResult 的 lastComponent、context.showImages、context.args、context.cwd 与 invalidate 语义，以及 TUI 对 OSC 8 链接的单击打开）与 pi-tui 导出（getCellDimensions、getImageDimensions、resetCapabilitiesCache、getCapabilities、hyperlink、Container、Text、Spacer），对渲染管线行为敏感。
pi 1.10.0 的内建 read 渲染器按 lastComponent 原地复用 Text，本包返回的容器因此自持内建 Text，详见 `index.ts` 头注释。
实测组合：pi 1.10.0、herdr 0.9.5、Windows Terminal 1.25、nushell 0.113.1、Windows PowerShell 5.1。
升级 pi 后须在真实 TUI 会话（herdr 或 tmux）实测渲染。

## 致谢

sixel 序列处理与 half-block 生成模式借自 pi-imgcat 0.3.6（MIT，GelArria；其 sixel helpers 源自 pi-image-tools 1.4.0，MIT，MasuRii）。

## License

MIT

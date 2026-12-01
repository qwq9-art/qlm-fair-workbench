# 强流明照明展会采集 Agent

首版按配置读取展会官网、主办方平台和商务局公告，包括有文本层的 PDF 及 DOCX 附件。报告列出展期、报名截止、参展材料、布展条件和逐项依据。当前覆盖 5 场展会。

## 展会工作台

[在线工作台](https://qwq9-art.github.io/qlm-fair-workbench/) 的「报名结果」列支持手动选择未报名、已报名或报名成功。结果保存在当前浏览器，并随网页导出的 JSON 一起导出。

同事可以导入这份 JSON 更新匹配届次的报名结果。导入和导出由浏览器处理，团队实时同步需要另行接入有权限控制的后台。

时间安排使用 FullCalendar 6.1.22。来源库使用 Lensmor 的公开数据作为待核实线索。两个项目的 MIT 许可证均随第三方文件保留。[FullCalendar](https://github.com/fullcalendar/fullcalendar) · [Lensmor](https://github.com/LensmorOfficial/trade-show-calendar)

GitHub Actions 使用 changedetection.io 0.71.1 核对六个公开官网页面。任务配置于每天北京时间 09:17 运行，结果显示在来源库「官网变更监测」。首次成功时建立基线。检测到文字变更后保留原始来源链接，供经办人回到官网核对具体改动。[changedetection.io](https://github.com/dgtlmoon/changedetection.io)

在项目目录运行 `python .\fair_platform.py`，再打开 [本地工作台](http://127.0.0.1:8765/)。网页可以搜索和筛选展会、查看时间安排、打开逐项依据和导出 JSON。启动后先展示核对快照。点击「联网刷新」会用原采集器核对配置中的 12 个来源，联网读取 PDF 仍需 pypdf。

运行 `python .\fair_platform.py --export .\展会工作台.html` 可生成离线工作台，再用浏览器打开《展会工作台.html》。

来源库收录公司文档里的 11 个入口，并列出三场已由主办方核对展期的候选展会。来源库的网址和候选项由 `platform/source-library.json` 维护。候选展会需要补齐适用的报名规则后再加入 `sources.json`。

## 运行

在项目目录打开 PowerShell，使用 Python 3.10 或以上版本。联网读取 PDF 需要 pypdf。已有 pypdf 的环境可以直接运行。

```powershell
python -m pip install pypdf
python .\fair_agent.py
```

默认生成《展会跟踪.md》。联网访问受限时，可用离线模式生成《展会跟踪快照.md》。如需把数据接到内部表格或其他工具，可额外导出 JSON。

```powershell
python .\fair_agent.py --offline
python .\fair_agent.py --json .\展会跟踪.json
```

可通过 `--as-of 2026-12-01` 复现该日的截止状态。联网且所有字段均未取得时，程序仍写出带核对状态的报告，退出码为 1。

## 来源维护

- 在 `sources.json` 中维护来源、展会届次、字段匹配规则、证据位置及核对快照。换届时加入当届链接和字段规则，旧届记录可以保留。
- 日期由来源正文提取。同一来源同一字段匹配到多个不同日期时，列为待复核。材料采用人工整理的摘要，运行时用出处里的关键字句核对。条款改版要核对整段并更新摘要。
- 如果官网改版、出现访问验证或只有扫描版附件，报告会保留待复核状态及原链接。程序只读公开信息，适用本届的展商申请和公司文件由企业经办人处理。
- 当前通过命令手动刷新配置中的来源。新增展会可从主办方日历、官方公众号或行业平台发现，核实当届报名依据后纳入配置。

PDF 文本提取使用开源 pypdf（BSD-3-Clause）。[pypdf 项目](https://github.com/py-pdf/pypdf)

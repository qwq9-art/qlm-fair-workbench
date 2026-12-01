"use strict";

const byId = (id) => document.getElementById(id);
let data = JSON.parse(byId("initial-data").textContent);
const titles = {dashboard: "展会总览", calendar: "时间安排", library: "来源库"};
const registrationLabels = {open: "未到截止日", closed: "已过截止日", unknown: "截止待确认"};
const applicationLabels = {unregistered: "未报名", submitted: "已报名", accepted: "报名成功"};
const applicationKeyPrefix = "qlm-fair-workbench:application:";
const applicationNote = "报名结果由人工填写，保存在当前浏览器。";
let calendar;
let monitorLoaded = false;

if (!data.serverEnabled) {
  const todayChina = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  data.report.date = todayChina;
  for (const fact of data.report.fairs.flatMap((fair) => fair.facts)) {
    if (fact.kind !== "截止" || !fact.value) continue;
    const note = fact.value < todayChina ? "（日期已过）" : fact.value === todayChina ? "（今天）" : "";
    fact.display = fact.value + note;
  }
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function link(title, url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") return element("span", title);
  const node = element("a", title);
  node.href = parsed.href;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

function appendTextWithLinks(parent, text) {
  const pattern = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    parent.append(text.slice(from, match.index), link(match[1], match[2]));
    from = match.index + match[0].length;
  }
  parent.append(text.slice(from));
}

function stateOf(fair) {
  const registration = fair.facts.find((fact) => fact.registration);
  if (!registration?.value) return "unknown";
  return registration.value >= data.report.date ? "open" : "closed";
}

function applicationKey(fair) {
  return applicationKeyPrefix + (fair.id || fair.name);
}

function storedApplicationResult(fair) {
  try {
    const stored = localStorage.getItem(applicationKey(fair));
    if (Object.hasOwn(applicationLabels, stored)) return stored;
  } catch {
    // Browser privacy settings may disable local storage.
  }
  return null;
}

function applicationResult(fair) {
  return storedApplicationResult(fair) || "unregistered";
}

function applicationSelect(fair) {
  const select = element("select", null, "application-select");
  const status = applicationResult(fair);
  select.setAttribute("aria-label", fair.name + "的报名结果");
  select.replaceChildren(...Object.entries(applicationLabels).map(([value, label]) => new Option(label, value)));
  select.value = status;
  select.dataset.result = status;
  select.addEventListener("change", () => {
    try {
      localStorage.setItem(applicationKey(fair), select.value);
      select.dataset.result = select.value;
      byId("application-note").textContent = applicationNote;
    } catch {
      select.value = select.dataset.result;
      byId("application-note").textContent = "浏览器未能保存报名结果。请检查是否允许保存网站数据。";
    }
  });
  return select;
}

function openDetail(fair) {
  byId("detail-title").textContent = fair.name;
  byId("detail-region").textContent = fair.region;
  const fit = element("p", null, "detail-note");
  const review = element("p", null, "detail-note");
  appendTextWithLinks(fit, fair.fit);
  appendTextWithLinks(review, fair.review);
  const facts = fair.facts.map((fact) => {
    const row = element("article", null, "detail-row");
    const heading = element("div");
    const tone = fact.status === "本次抓取" ? "live" : fact.status.includes("复核") || fact.status.includes("显示快照") ? "unknown" : "";
    heading.append(element("h3", fact.label), element("span", fact.status, "pill " + tone));
    const evidence = element("p", null, "evidence");
    evidence.append(link(fact.issuer, fact.url), " · " + fact.locator);
    row.append(heading, element("p", fact.display), evidence);
    return row;
  });
  byId("detail-body").replaceChildren(fit, review, ...facts);
  const dialog = byId("detail");
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function fairButton(fair) {
  const button = element("button", fair.name, "text-button fair-link");
  button.type = "button";
  button.addEventListener("click", () => openDetail(fair));
  return button;
}

function dates() {
  const items = [];
  for (const fair of data.report.fairs) {
    for (const fact of fair.facts) {
      if (fact.value && (fact.kind === "展期" || fact.kind === "截止")) {
        items.push({fair, fact, date: fact.kind === "展期" ? fact.value[0] : fact.value});
      }
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

function dateText(date) {
  return Number(date.slice(5, 7)) + " 月 " + Number(date.slice(8, 10)) + " 日";
}

function timeline(items, brief) {
  if (!items.length) return element("p", "当前没有符合条件的日期。", "empty");
  const list = element("div", null, "timeline");
  for (const item of items) {
    const row = element("article", null, "timeline-item");
    const time = element("time", brief ? item.date.slice(5).replace("-", "/") : item.date, "day");
    time.dateTime = item.date;
    const description = element("div");
    description.append(fairButton(item.fair), element("p", brief ? item.fact.label : item.fact.label + " · " + item.fact.display));
    row.append(time, description);
    list.append(row);
  }
  return list;
}

function renderFairs() {
  const query = byId("search").value.trim().toLowerCase();
  const region = byId("region").value;
  const status = byId("registration").value;
  const fairs = data.report.fairs.filter((fair) =>
    (!region || fair.region === region) &&
    (!status || stateOf(fair) === status) &&
    (fair.name + " " + fair.fit + fair.facts.map((fact) => fact.display).join(" ")).toLowerCase().includes(query)
  );
  const rows = fairs.map((fair) => {
    const row = element("tr");
    const name = element("td");
    name.append(fairButton(fair), element("small", fair.region));
    const period = fair.facts.find((fact) => fact.kind === "展期")?.value;
    const date = element("td", period ? dateText(period[0]) + " – " + dateText(period[1]) : "展期待确认", "date-range");
    if (period) date.append(element("small", period[0].slice(0, 4)));
    const tag = element("td");
    const state = stateOf(fair);
    tag.append(element("span", registrationLabels[state], "pill " + state));
    const result = element("td", null, "application-cell");
    const mobileLabel = element("span", "报名结果", "application-mobile-label");
    mobileLabel.setAttribute("aria-hidden", "true");
    result.append(mobileLabel, applicationSelect(fair));
    row.append(name, date, tag, result);
    return row;
  });
  byId("result-count").textContent = "显示 " + fairs.length + " 场，共 " + data.report.fairs.length + " 场";
  byId("fair-rows").replaceChildren(...rows);
  byId("empty-fairs").hidden = Boolean(fairs.length);
}

function renderSummary() {
  const fair = data.report.fairs[0];
  const period = fair.facts.find((fact) => fact.kind === "展期");
  const application = fair.facts.find((fact) => fact.registration);
  byId("focus-label").textContent = "优先跟踪 · " + fair.region;
  byId("focus-name").textContent = fair.name;
  byId("focus-date").textContent = [period?.display, application?.display && "展位申请 " + application.display].filter(Boolean).join("　｜　");
  byId("focus-action").onclick = () => openDetail(fair);
  const metrics = [
    [data.report.fairs.length, "已跟踪展会"],
    [data.report.fairs.filter((item) => stateOf(item) === "open").length, "未到报名截止日"],
    [data.report.fairs.filter((item) => stateOf(item) === "closed").length, "已过报名截止日"],
    [data.sourceCount, "已配置采集来源"],
  ].map(([number, label]) => {
    const card = element("div", null, "metric");
    card.append(element("strong", number), element("p", label));
    return card;
  });
  byId("metrics").replaceChildren(...metrics);
  const upcoming = dates().filter((item) => item.fact.kind === "截止" && item.date >= data.report.date);
  byId("next-deadlines").replaceChildren(timeline(upcoming.slice(0, 4), true));
}

function renderSchedule() {
  const filter = byId("schedule-kind").value;
  const schedule = dates().filter((item) => !filter || item.fact.kind === filter);
  byId("schedule-list").replaceChildren(timeline(schedule, false));
  if (byId("calendar").hidden || !window.FullCalendar) return;
  if (!calendar) {
    calendar = new FullCalendar.Calendar(byId("fair-calendar"), {
      initialView: "dayGridMonth",
      initialDate: schedule.find((item) => item.date >= data.report.date)?.date || data.report.date,
      firstDay: 1,
      locale: {code: "zh-cn", buttonText: {today: "今天"}, moreLinkText: "更多"},
      headerToolbar: {left: "prev,next today", center: "title", right: ""},
      height: "auto",
      dayMaxEvents: 3,
      eventClick: ({event}) => openDetail(event.extendedProps.fair),
    });
    calendar.render();
  }
  calendar.batchRendering(() => {
    for (const source of calendar.getEventSources()) source.remove();
    calendar.addEventSource(schedule.map(({fair, fact, date}) => ({
      title: fact.kind === "展期" ? fair.name : fact.label + " · " + fair.name,
      start: date,
      end: fact.kind === "展期"
        ? new Date(Date.parse(fact.value[1]) + 86400000).toISOString().slice(0, 10)
        : undefined,
      allDay: true,
      color: fact.kind === "展期" ? "#3656b9" : "#9a5b14",
      extendedProps: {fair},
    })));
  });
  calendar.updateSize();
}

function renderLensmor() {
  const showAll = byId("lensmor-all").checked;
  const relevant = new Set(["Construction & Building Materials", "Manufacturing & Industrial"]);
  const entries = data.catalog.lensmor.filter((event) => event.end_date >= data.report.date &&
    (showAll || relevant.has(event.industry)));
  entries.sort((a, b) => a.start_date.localeCompare(b.start_date));
  const cards = entries.map((event) => {
    const card = element("article", null, "candidate");
    const links = element("div", null, "candidate-links");
    links.append(link("主办方网站", event.website));
    card.append(
      element("h3", event.name),
      element("p", event.start_date + " 至 " + event.end_date, "candidate-date"),
      element("p", event.city + " · " + event.country),
      links,
    );
    return card;
  });
  byId("lensmor-list").replaceChildren(...(cards.length ? cards : [element("p", "目前没有符合条件的近期线索。", "empty")]));
}

async function loadMonitor() {
  if (monitorLoaded) return;
  monitorLoaded = true;
  const status = byId("monitor-status");
  try {
    const response = await fetch("https://raw.githubusercontent.com/qwq9-art/qlm-fair-workbench/monitor-data/status.json",
      {signal: AbortSignal.timeout(8000), cache: "no-store"});
    if (!response.ok) throw new Error("No monitor data");
    const {checked_at: checkedAt, sources} = await response.json();
    status.textContent = "最近一次运行 " + new Date(checkedAt).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai"}) + "（北京时间）。";
    const cutoff = Date.now() - 7 * 86400000;
    const changedCount = sources.filter((source) => Date.parse(source.changed_at) >= cutoff).length;
    byId("monitor-alert-text").textContent = "近 7 天有 " + changedCount + " 个官网页面出现变更。";
    byId("monitor-alert").hidden = changedCount === 0;
    const labels = {baseline: "已建立基线", unchanged: "未发现变更", changed: "发现变更", unavailable: "本次未能核对"};
    byId("monitor-list").replaceChildren(...sources.map((source) => {
      const row = element("li");
      const tag = element("span", labels[source.status], "pill " + (source.status === "changed" ? "unknown" : ""));
      row.append(link(source.name, source.url), tag);
      if (source.changed_at) {
        row.append(element("small", " 最近发现变更 " +
          new Date(source.changed_at).toLocaleDateString("zh-CN", {timeZone: "Asia/Shanghai"})));
      }
      return row;
    }));
  } catch {
    status.textContent = "暂无可显示的监测结果。";
    monitorLoaded = false;
  }
}

function renderSources() {
  const candidates = data.catalog.candidates.map((candidate) => {
    const card = element("article", null, "candidate");
    const links = element("div", null, "candidate-links");
    links.append(link("主办方展期", candidate.official), link("发现来源", candidate.lead));
    card.append(element("h3", candidate.name), element("p", candidate.date + " · " + candidate.place, "candidate-date"), element("p", candidate.fit), links);
    return card;
  });
  byId("candidate-list").replaceChildren(...candidates);
  const groups = data.catalog.groups.map((group) => {
    const section = element("section", null, "source-group");
    const list = element("ul");
    for (const site of group.sites) {
      const item = element("li");
      item.append(link(site.name, site.url));
      if (site.tracked) item.append(element("span", "部分展会已接入", "pill live"));
      item.append(element("p", site.role));
      if (site.topic) {
        const topic = link("照明展会目录", site.topic);
        topic.classList.add("sources-extra");
        item.append(topic);
      }
      list.append(item);
    }
    section.append(element("h3", group.name), list);
    return section;
  });
  byId("source-count").textContent = "来自公司常用清单的 " + data.catalog.groups.reduce((total, group) => total + group.sites.length, 0) + " 个网站";
  byId("source-groups").replaceChildren(...groups);
  const sources = new Map();
  for (const fair of data.report.fairs) {
    for (const fact of fair.facts) sources.set(fact.url.split("#")[0], fact.issuer);
  }
  byId("tracked-list").replaceChildren(...Array.from(sources, ([url, issuer]) => {
    const item = element("li");
    item.append(link(issuer, url));
    return item;
  }));
  const methods = element("ul");
  for (const explanation of data.report.method) {
    const item = element("li");
    appendTextWithLinks(item, explanation);
    methods.append(item);
  }
  byId("methods").replaceChildren(methods);
  renderLensmor();
}

function render() {
  const region = byId("region");
  const previousRegion = region.value;
  region.replaceChildren(new Option("所有地区", ""), ...Array.from(
    new Set(data.report.fairs.map((fair) => fair.region)), (name) => new Option(name, name)
  ));
  if (Array.from(region.options).some((option) => option.value === previousRegion)) region.value = previousRegion;
  renderSummary();
  renderFairs();
  renderSchedule();
  renderSources();
  const liveCount = data.report.fairs.flatMap((fair) => fair.facts).filter((fact) => fact.status === "本次抓取").length;
  byId("report-status").textContent = data.report.online
    ? "联网核对 " + data.report.date + " · 当次核对 " + liveCount + " 项"
    : "资料快照 " + data.report.snapshot_date + " · 截止状态按 " + data.report.date + " 计算";
}

function showView(view) {
  for (const id of Object.keys(titles)) byId(id).hidden = id !== view;
  for (const tab of document.querySelectorAll("nav button[data-view]")) {
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  byId("view-title").textContent = titles[view];
  byId("view-title").focus();
  window.scrollTo({top: 0});
  if (view === "calendar") renderSchedule();
  if (view === "library") loadMonitor();
}

function notify(message) {
  byId("notice").textContent = message;
  byId("notice").hidden = false;
}

for (const button of document.querySelectorAll("button[data-view]")) {
  button.addEventListener("click", () => showView(button.dataset.view));
}
byId("search").addEventListener("input", renderFairs);
byId("region").addEventListener("change", renderFairs);
byId("registration").addEventListener("change", renderFairs);
byId("schedule-kind").addEventListener("change", renderSchedule);
byId("lensmor-all").addEventListener("change", renderLensmor);
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key.startsWith(applicationKeyPrefix)) renderFairs();
});
byId("export-button").addEventListener("click", () => {
  const report = {
    ...data.report,
    fairs: data.report.fairs.map((fair) => {
      const savedResult = storedApplicationResult(fair);
      return {
        ...fair,
        application_result: applicationLabels[savedResult || "unregistered"],
        application_result_recorded: savedResult !== null,
      };
    }),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: "application/json"}));
  const download = element("a");
  download.href = url;
  download.download = "展会跟踪-" + data.report.date + ".json";
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
byId("application-import").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fileInput = byId("application-file");
  const status = byId("import-status");
  const file = fileInput.files[0];
  if (!file || file.size > 2 * 1024 * 1024) {
    status.textContent = "请选择小于 2 MB 的工作台 JSON 文件。";
    return;
  }
  const results = new Map(Object.entries(applicationLabels).map(([value, label]) => [label, value]));
  const fairs = new Map(data.report.fairs.map((fair) => [fair.id || fair.name, fair]));
  try {
    const report = JSON.parse(await file.text());
    if (!Array.isArray(report.fairs)) throw new Error("Invalid report");
    const updates = new Map();
    for (const row of report.fairs) {
      if (!row || !fairs.has(row.id || row.name) || !results.has(row.application_result)) continue;
      if (row.application_result_recorded === false) continue;
      if (row.application_result_recorded !== true && row.application_result === applicationLabels.unregistered) continue;
      const key = applicationKey(fairs.get(row.id || row.name));
      updates.set(key, results.get(row.application_result));
    }
    if (!updates.size) {
      status.textContent = "文件中没有匹配的展会报名结果。";
      return;
    }
    for (const [key, value] of updates) localStorage.setItem(key, value);
    renderFairs();
    status.textContent = "已更新 " + updates.size + " 场展会的报名结果。";
    fileInput.value = "";
  } catch {
    status.textContent = "无法导入报名结果，请检查文件和浏览器存储设置。";
  }
});
byId("refresh-button").hidden = !data.serverEnabled;
if (!data.serverEnabled) byId("workspace-mode").textContent = "资料快照";
byId("refresh-button").addEventListener("click", async () => {
  const button = byId("refresh-button");
  button.disabled = true;
  notify("正在核对已配置的公开来源。");
  try {
    const response = await fetch("/api/refresh", {method: "POST", headers: {"X-Fair-Platform": "refresh"}});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "暂时无法联网刷新");
    data = {...result, serverEnabled: true};
    render();
    const facts = data.report.fairs.flatMap((fair) => fair.facts);
    const live = facts.filter((fact) => fact.status === "本次抓取").length;
    const pending = facts.length - live;
    notify(pending ? "核对完成，共 " + live + " 项。另有 " + pending + " 项待复核，详情保留已核对快照。" : "核对完成，共 " + live + " 项。");
  } catch (error) {
    notify("刷新失败，已保留当前内容。" + error.message);
  } finally {
    button.disabled = false;
  }
});
render();
loadMonitor();

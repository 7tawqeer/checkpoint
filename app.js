/* ==========================================================================
   checkpoint — app.js
   Single-page layout. State lives in localStorage; the whole page re-renders
   in place whenever data changes. No routing, no sidebar — just today, and
   a rolling window of days after it.
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEY = "checkpoint-data-v1";
  const WINDOW_DAYS = 13;
  const THEMES = ["dark", "light"];
  const THEME_META = {
    dark: { color: "#0b0607", label: "dark" },
    light: { color: "#eaf6fb", label: "light" },
  };
  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  /* ---------------------------------------------------------------------
     State
     --------------------------------------------------------------------- */

  function uid(prefix) {
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function addDays(d, n) {
    const nd = new Date(d);
    nd.setDate(nd.getDate() + n);
    return nd;
  }
  function todayStr() { return dateStr(new Date()); }
  function dateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function defaultState() {
    const now = Date.now();
    const cat = (name, subjects) => ({ id: uid("cat"), name, createdAt: now, subjects });
    const sub = (name, type, extra) => ({ id: uid("sub"), name, type, unit: "", max: null, createdAt: now, ...(extra || {}) });

    return {
      version: 2,
      theme: "light",
      categories: [
        cat("Academics", [
          sub("Maths", "check"),
          sub("Computer Science", "check"),
          sub("Networking", "check"),
          sub("Python", "check"),
        ]),
        cat("Add-ons", [
          sub("TryHackMe: Pre Security", "check"),
          sub("Linux Fundamentals", "check"),
          sub("Maths Foundations for Programming", "check"),
        ]),
        cat("Prayers", [
          sub("Fajr", "check"),
          sub("Dhuhr", "check"),
          sub("Asr", "check"),
          sub("Maghrib", "check"),
          sub("Isha", "check"),
        ]),
        cat("Daily Habits", [
          sub("Sleep", "number", { unit: "hrs", max: 8 }),
          sub("Water", "number", { unit: "glasses", max: 8 }),
          sub("Junk Food Avoided", "check"),
          sub("Exercise", "check"),
        ]),
      ],
      entries: {},
    };
  }

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.categories) || typeof parsed.entries !== "object") {
        return defaultState();
      }
      return parsed;
    } catch (e) {
      console.error("checkpoint: failed to load state, starting fresh.", e);
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error("checkpoint: failed to save state.", e);
      showToast("Couldn't save — your browser storage may be full.");
    }
  }

  function entryKey(subjectId, dstr) { return subjectId + ":" + dstr; }

  function findCategory(catId) { return state.categories.find((c) => c.id === catId); }
  function findSubject(catId, subId) {
    const cat = findCategory(catId);
    return cat ? cat.subjects.find((s) => s.id === subId) || null : null;
  }
  function allSubjects() {
    const out = [];
    state.categories.forEach((cat) => cat.subjects.forEach((sub) => out.push({ cat, sub })));
    return out;
  }
  function cleanupEntries(subjectId) {
    const prefix = subjectId + ":";
    Object.keys(state.entries).forEach((k) => { if (k.startsWith(prefix)) delete state.entries[k]; });
  }

  /* ---------------------------------------------------------------------
     Streaks & window stats
     --------------------------------------------------------------------- */

  function hasEntry(subject, value) {
    if (subject.type === "check") return value === true;
    return value !== undefined && value !== null && value !== "";
  }

  function computeStreaks(subject) {
    const created = startOfDay(new Date(subject.createdAt));
    const today = startOfDay(new Date());

    let current = 0;
    let cursor = new Date(today);
    while (cursor >= created) {
      const val = state.entries[entryKey(subject.id, dateStr(cursor))];
      const good = hasEntry(subject, val) && (subject.type !== "number" || Number(val) > 0);
      if (good) { current++; cursor = addDays(cursor, -1); } else break;
    }

    let best = 0, run = 0, total = 0;
    let d = new Date(created);
    while (d <= today) {
      const val = state.entries[entryKey(subject.id, dateStr(d))];
      const good = hasEntry(subject, val) && (subject.type !== "number" || Number(val) > 0);
      if (good) { run++; total++; if (run > best) best = run; } else { run = 0; }
      d = addDays(d, 1);
    }
    return { current, best, total };
  }

  function windowStats(subject, dates) {
    let sum = 0, logged = 0, done = 0;
    dates.forEach((d) => {
      const val = state.entries[entryKey(subject.id, dateStr(d))];
      if (subject.type === "check") {
        if (val === true) done++;
      } else if (val !== undefined && val !== null && val !== "") {
        logged++; sum += Number(val) || 0;
      }
    });
    return { sum, logged, done, avg: logged ? sum / logged : 0, dim: dates.length };
  }

  function round1(n) { return Math.round(n * 10) / 10; }

  /* ---------------------------------------------------------------------
     Rolling window state
     --------------------------------------------------------------------- */

  function getWindowDays() {
    const w = window.innerWidth;
    if (w < 420) return 6;
    if (w < 700) return 9;
    if (w < 1000) return 11;
    return WINDOW_DAYS;
  }

  let windowStart = startOfDay(new Date());
  let followToday = true;
  let lastWindowDays = getWindowDays();

  function currentWindowDates() {
    const n = getWindowDays();
    const out = [];
    for (let i = 0; i < n; i++) out.push(addDays(windowStart, i));
    return out;
  }

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const n = getWindowDays();
      if (n !== lastWindowDays) { lastWindowDays = n; if (viewMode === "log") render(); }
    }, 200);
  });

  /* ---------------------------------------------------------------------
     Analytics (full month) view state
     --------------------------------------------------------------------- */

  let viewMode = "log"; // "log" | "analytics"
  const now0 = new Date();
  let analyticsYear = now0.getFullYear();
  let analyticsMonth = now0.getMonth();

  function daysInMonth(year, month) { return new Date(year, month + 1, 0).getDate(); }
  function monthDates(year, month) {
    const dim = daysInMonth(year, month);
    const out = [];
    for (let day = 1; day <= dim; day++) out.push(new Date(year, month, day));
    return out;
  }

  function windowLabel(dates) {
    const first = dates[0], last = dates[dates.length - 1];
    const f = `${MONTHS_SHORT[first.getMonth()]} ${first.getDate()}`;
    const l = `${MONTHS_SHORT[last.getMonth()]} ${last.getDate()}`;
    return `${f} – ${l}`;
  }

  function syncWindowToToday() {
    const t = startOfDay(new Date());
    if (followToday && t.getTime() !== windowStart.getTime()) {
      windowStart = t;
      render();
    }
  }
  setInterval(syncWindowToToday, 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncWindowToToday(); });

  /* ---------------------------------------------------------------------
     Render — single page, no routing
     --------------------------------------------------------------------- */

  function render() {
    const main = document.getElementById("main");
    main.innerHTML = "";

    main.appendChild(buildHero());
    main.appendChild(buildStatGrid());

    if (state.categories.length === 0) {
      main.appendChild(emptyState(
        "The page is blank",
        "Add your first category to start tracking.",
        "New category",
        () => openCategoryDialog()
      ));
      main.appendChild(addCategoryCard());
      return;
    }

    main.appendChild(buildViewTabs());
    main.appendChild(viewMode === "analytics" ? monthBar() : windowBar());

    state.categories.forEach((cat) => {
      main.appendChild(buildCategorySection(cat, cat.subjects));
    });

    main.appendChild(addCategoryCard());
    applySearchHighlight();
  }

  function buildViewTabs() {
    const wrap = document.createElement("div");
    wrap.className = "view-tabs";
    const logTab = document.createElement("button");
    logTab.type = "button"; logTab.className = "view-tab" + (viewMode === "log" ? " active" : "");
    logTab.textContent = "Rolling log";
    logTab.addEventListener("click", () => { if (viewMode !== "log") { viewMode = "log"; render(); } });
    const analyticsTab = document.createElement("button");
    analyticsTab.type = "button"; analyticsTab.className = "view-tab" + (viewMode === "analytics" ? " active" : "");
    analyticsTab.textContent = "Analytics (month)";
    analyticsTab.addEventListener("click", () => { if (viewMode !== "analytics") { viewMode = "analytics"; render(); } });
    wrap.append(logTab, analyticsTab);
    return wrap;
  }

  function applySearchHighlight() {
    const query = (document.getElementById("subject-search").value || "").trim().toLowerCase();
    document.querySelectorAll(".tracker tbody tr.search-hit").forEach((el) => el.classList.remove("search-hit"));
    document.querySelectorAll(".category-section.search-hit-cat").forEach((el) => el.classList.remove("search-hit-cat"));
    if (!query) return;

    let firstMatch = null;
    document.querySelectorAll(".category-section").forEach((section) => {
      const catName = section.dataset.catName || "";
      const catMatches = catName.includes(query);
      if (catMatches) {
        section.classList.add("search-hit-cat");
        if (!firstMatch) firstMatch = section;
      }
      section.querySelectorAll("tbody tr").forEach((tr) => {
        const name = tr.dataset.subName || "";
        if (name.includes(query)) {
          tr.classList.add("search-hit");
          if (!firstMatch) firstMatch = tr;
        }
      });
    });

    if (firstMatch) firstMatch.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  document.getElementById("subject-search").addEventListener("input", () => applySearchHighlight());
  document.getElementById("brand-link").addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById("subject-search").value = "";
    followToday = true;
    viewMode = "log";
    windowStart = startOfDay(new Date());
    window.scrollTo({ top: 0, behavior: "smooth" });
    render();
  });

  /* ---------------------------------------------------------------------
     Hero + stats
     --------------------------------------------------------------------- */

  function buildHero() {
    const d = new Date();
    const wrap = document.createElement("section");
    wrap.className = "hero";
    wrap.innerHTML = `
      <span class="eyebrow-pill"><span class="dot live"></span> Rolling Log</span>
      <h1 class="hero-title">Today's <span class="accent">Checkpoint</span></h1>
      <p class="hero-sub">${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()} — fill in what's true, the rest can wait.</p>
    `;
    return wrap;
  }

  function buildStatGrid() {
    const today = todayStr();
    const subs = allSubjects();
    const checkSubs = subs.filter((s) => s.sub.type === "check");
    const doneToday = checkSubs.filter((s) => state.entries[entryKey(s.sub.id, today)] === true).length;

    let bestStreak = { name: "—", value: 0 };
    subs.forEach(({ sub }) => {
      const st = computeStreaks(sub);
      if (st.current > bestStreak.value) bestStreak = { name: sub.name, value: st.current };
    });

    const oldest = subs.length ? Math.min(...subs.map((s) => s.sub.createdAt)) : Date.now();
    const daysTracking = Math.max(1, Math.floor((Date.now() - oldest) / 86400000) + 1);

    const grid = document.createElement("div");
    grid.className = "stat-grid";
    grid.innerHTML = `
      <div class="stat-card"><div class="stat-value">${doneToday}/${checkSubs.length}</div><div class="stat-label">Ticked off today</div></div>
      <div class="stat-card"><div class="stat-value">${bestStreak.value}</div><div class="stat-label">Longest live streak — ${escapeHtml(bestStreak.name)}</div></div>
      <div class="stat-card"><div class="stat-value">${subs.length}</div><div class="stat-label">Subjects tracked</div></div>
      <div class="stat-card"><div class="stat-value">${daysTracking}</div><div class="stat-label">Days since first entry</div></div>
    `;
    return grid;
  }

  /* ---------------------------------------------------------------------
     Rolling window nav bar
     --------------------------------------------------------------------- */

  function windowBar() {
    const dates = currentWindowDates();
    const bar = document.createElement("div");
    bar.className = "window-bar";

    const prev = document.createElement("button");
    prev.className = "window-nav-btn"; prev.type = "button"; prev.setAttribute("aria-label", "Previous days");
    prev.textContent = "‹";
    prev.addEventListener("click", () => { followToday = false; windowStart = addDays(windowStart, -getWindowDays()); render(); });

    const label = document.createElement("span");
    label.className = "window-label";
    label.textContent = windowLabel(dates);

    const next = document.createElement("button");
    next.className = "window-nav-btn"; next.type = "button"; next.setAttribute("aria-label", "Next days");
    next.textContent = "›";
    next.addEventListener("click", () => { followToday = false; windowStart = addDays(windowStart, getWindowDays()); render(); });

    const todayBtn = document.createElement("button");
    todayBtn.className = "today-btn"; todayBtn.type = "button"; todayBtn.textContent = "Today";
    todayBtn.addEventListener("click", () => { followToday = true; windowStart = startOfDay(new Date()); render(); });

    const live = document.createElement("span");
    live.className = "eyebrow-pill";
    live.style.marginLeft = "auto";
    live.innerHTML = followToday ? `<span class="dot live"></span> live` : `<span class="dot"></span> browsing`;

    bar.append(prev, label, next, todayBtn, live);
    return bar;
  }

  function monthBar() {
    const bar = document.createElement("div");
    bar.className = "window-bar";

    const prev = document.createElement("button");
    prev.className = "window-nav-btn"; prev.type = "button"; prev.setAttribute("aria-label", "Previous month");
    prev.textContent = "‹";
    prev.addEventListener("click", () => {
      analyticsMonth--; if (analyticsMonth < 0) { analyticsMonth = 11; analyticsYear--; }
      render();
    });

    const label = document.createElement("span");
    label.className = "window-label";
    label.textContent = `${MONTHS[analyticsMonth]} ${analyticsYear}`;

    const next = document.createElement("button");
    next.className = "window-nav-btn"; next.type = "button"; next.setAttribute("aria-label", "Next month");
    next.textContent = "›";
    next.addEventListener("click", () => {
      analyticsMonth++; if (analyticsMonth > 11) { analyticsMonth = 0; analyticsYear++; }
      render();
    });

    const todayBtn = document.createElement("button");
    todayBtn.className = "today-btn"; todayBtn.type = "button"; todayBtn.textContent = "This month";
    todayBtn.addEventListener("click", () => {
      const n = new Date();
      analyticsYear = n.getFullYear(); analyticsMonth = n.getMonth();
      render();
    });

    bar.append(prev, label, next, todayBtn);
    return bar;
  }

  /* ---------------------------------------------------------------------
     Category section — inline editable
     --------------------------------------------------------------------- */

  function buildCategorySection(cat, subjects) {
    const section = document.createElement("section");
    section.className = "category-section";
    section.dataset.catName = cat.name.toLowerCase();

    const topline = document.createElement("div");
    topline.className = "category-topline";
    const title = document.createElement("h2");
    title.className = "category-title";
    title.textContent = cat.name;
    topline.appendChild(title);

    const addBtn = document.createElement("button");
    addBtn.type = "button"; addBtn.className = "chip-btn";
    addBtn.innerHTML = `<span aria-hidden="true">+</span> Subject`;
    addBtn.addEventListener("click", () => openSubjectDialog(cat.id));

    const renameBtn = iconButton("✎", "Rename " + cat.name, () => openRenameCategory(cat.id));
    const delBtn = iconButton("×", "Remove " + cat.name, () => confirmDeleteCategory(cat.id), true);

    topline.append(addBtn, renameBtn, delBtn);
    section.appendChild(topline);

    if (subjects.length === 0) {
      section.appendChild(emptyState(null, `No subjects in ${cat.name} yet.`, "Add subject", () => openSubjectDialog(cat.id)));
      return section;
    }

    const dates = viewMode === "analytics" ? monthDates(analyticsYear, analyticsMonth) : currentWindowDates();
    section.appendChild(buildTrackerTable(subjects.map((sub) => ({ cat, sub })), dates));
    return section;
  }

  function iconButton(glyph, label, onClick, danger) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-btn" + (danger ? " danger" : "");
    b.setAttribute("aria-label", label);
    b.title = label;
    b.textContent = glyph;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  /* ---------------------------------------------------------------------
     Tracker table
     --------------------------------------------------------------------- */

  function buildTrackerTable(rows, dates) {
    const todayKey = todayStr();

    const wrap = document.createElement("div");
    wrap.className = "grid-scroll";
    const table = document.createElement("table");
    table.className = "tracker";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    const corner = document.createElement("th");
    corner.className = "corner";
    headRow.appendChild(corner);
    dates.forEach((d, i) => {
      const th = document.createElement("th");
      if (dateStr(d) === todayKey) th.classList.add("today-col");
      const showMonth = i === 0 || d.getDate() === 1;
      const label = showMonth ? `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}` : `${d.getDate()}`;
      th.innerHTML = `${label}<span class="dow">${WEEKDAYS[d.getDay()]}</span>`;
      headRow.appendChild(th);
    });
    const statTh = document.createElement("th");
    statTh.textContent = viewMode === "analytics" ? "Total" : "Streak";
    headRow.appendChild(statTh);
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    rows.forEach(({ cat, sub }) => {
      const tr = document.createElement("tr");
      tr.dataset.subName = sub.name.toLowerCase();
      const th = document.createElement("th");
      th.scope = "row";
      const cell = document.createElement("div");
      cell.className = "subject-cell";
      const nameSpan = document.createElement("span");
      nameSpan.className = "subject-cell-name";
      nameSpan.textContent = sub.name;
      nameSpan.title = sub.name;
      const actions = document.createElement("span");
      actions.className = "subject-cell-actions";
      actions.appendChild(iconButton("✎", "Rename " + sub.name, () => openRenameSubject(cat.id, sub.id)));
      actions.appendChild(iconButton("×", "Remove " + sub.name, () => confirmDeleteSubject(cat.id, sub.id), true));
      cell.appendChild(nameSpan);
      if (sub.type === "number" && sub.unit) {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = sub.unit;
        cell.appendChild(tag);
      }
      cell.appendChild(actions);
      th.appendChild(cell);
      tr.appendChild(th);

      dates.forEach((d) => {
        const td = document.createElement("td");
        if (dateStr(d) === todayKey) td.classList.add("today-col");
        if (sub.type === "check") td.appendChild(checkCell(sub, d, tr, dates));
        else td.appendChild(numCell(sub, d, tr, dates));
        tr.appendChild(td);
      });

      const statTd = document.createElement("td");
      statTd.className = "stat-col";
      tr.appendChild(statTd);
      tbody.appendChild(tr);
      updateStatCell(tr, sub, dates);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function checkCell(sub, dateObj, tr, dates) {
    const key = entryKey(sub.id, dateStr(dateObj));
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "tick stamp";
    cb.checked = state.entries[key] === true;
    cb.setAttribute("aria-label", `${sub.name}, ${MONTHS_SHORT[dateObj.getMonth()]} ${dateObj.getDate()}`);
    cb.addEventListener("change", () => {
      if (cb.checked) state.entries[key] = true; else delete state.entries[key];
      saveState();
      updateStatCell(tr, sub, dates);
    });
    return cb;
  }

  function numCell(sub, dateObj, tr, dates) {
    const key = entryKey(sub.id, dateStr(dateObj));
    const wrap = document.createElement("div");
    wrap.className = "num-cell";

    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "decimal";
    input.step = "any";
    input.min = "0";
    input.className = "num-input";
    const val = state.entries[key];
    input.value = val !== undefined ? val : "";
    input.setAttribute("aria-label", `${sub.name}, ${MONTHS_SHORT[dateObj.getMonth()]} ${dateObj.getDate()}${sub.unit ? " in " + sub.unit : ""}`);

    const fill = document.createElement("div");
    fill.className = "num-fill";

    function updateFill() {
      const max = sub.max && sub.max > 0 ? sub.max : 10;
      const v = Number(input.value) || 0;
      fill.style.width = Math.max(0, Math.min(100, (v / max) * 100)) + "%";
    }
    function commit() {
      if (input.value === "") delete state.entries[key];
      else state.entries[key] = Number(input.value);
      saveState();
      updateFill();
      updateStatCell(tr, sub, dates);
    }
    input.addEventListener("change", commit);

    const steppers = document.createElement("div");
    steppers.className = "num-steppers";
    const up = document.createElement("button");
    up.type = "button"; up.className = "num-step"; up.textContent = "▲"; up.setAttribute("aria-label", "Increase");
    const down = document.createElement("button");
    down.type = "button"; down.className = "num-step"; down.textContent = "▼"; down.setAttribute("aria-label", "Decrease");
    up.addEventListener("click", () => { input.value = round1((Number(input.value) || 0) + 1); commit(); });
    down.addEventListener("click", () => { input.value = Math.max(0, round1((Number(input.value) || 0) - 1)); commit(); });
    steppers.append(up, down);

    wrap.append(input, steppers, fill);
    updateFill();
    return wrap;
  }

  function updateStatCell(tr, sub, dates) {
    const statTd = tr.querySelector(".stat-col");
    if (!statTd) return;
    if (sub.type === "check") {
      if (viewMode === "analytics") {
        const ws = windowStats(sub, dates);
        statTd.textContent = `${ws.done}/${ws.dim}`;
      } else {
        const st = computeStreaks(sub);
        statTd.innerHTML = `<span class="flame">🔥</span> ${st.current}`;
      }
    } else {
      const ws = windowStats(sub, dates);
      statTd.textContent = ws.logged ? `avg ${round1(ws.avg)}${sub.unit ? " " + sub.unit : ""}` : "—";
    }
  }

  /* ---------------------------------------------------------------------
     Empty states / add-category card
     --------------------------------------------------------------------- */

  function emptyState(title, body, btnLabel, onClick) {
    const wrap = document.createElement("div");
    wrap.className = "empty-state";
    wrap.innerHTML = `${title ? `<h3>${escapeHtml(title)}</h3>` : ""}<p>${escapeHtml(body)}</p>`;
    if (btnLabel) {
      const btn = document.createElement("button");
      btn.className = "btn primary"; btn.type = "button"; btn.textContent = btnLabel;
      btn.addEventListener("click", onClick);
      wrap.appendChild(btn);
    }
    return wrap;
  }

  function addCategoryCard() {
    const wrap = document.createElement("div");
    wrap.className = "add-section-card";
    wrap.innerHTML = `<p>Have another subject, course, or habit to log?</p>`;
    const btn = document.createElement("button");
    btn.className = "btn ghost"; btn.type = "button";
    btn.innerHTML = `<span aria-hidden="true">+</span> New category`;
    btn.addEventListener("click", () => openCategoryDialog());
    wrap.appendChild(btn);
    return wrap;
  }

  /* ---------------------------------------------------------------------
     Dialogs — add / rename / delete
     --------------------------------------------------------------------- */

  const dlgCategory = document.getElementById("dialog-category");
  const dlgSubject = document.getElementById("dialog-subject");
  const dlgConfirm = document.getElementById("dialog-confirm");

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => btn.closest("dialog").close());
  });

  let categoryDialogMode = { editing: null };
  function openCategoryDialog() {
    categoryDialogMode = { editing: null };
    document.getElementById("dlg-category-title").textContent = "New category";
    document.getElementById("btn-category-save").textContent = "Add category";
    document.getElementById("input-category-name").value = "";
    dlgCategory.showModal();
    document.getElementById("input-category-name").focus();
  }
  function openRenameCategory(catId) {
    const cat = findCategory(catId);
    if (!cat) return;
    categoryDialogMode = { editing: catId };
    document.getElementById("dlg-category-title").textContent = "Rename category";
    document.getElementById("btn-category-save").textContent = "Save";
    document.getElementById("input-category-name").value = cat.name;
    dlgCategory.showModal();
    document.getElementById("input-category-name").select();
  }
  document.getElementById("form-category").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("input-category-name").value.trim();
    if (!name) return;
    if (categoryDialogMode.editing) {
      const cat = findCategory(categoryDialogMode.editing);
      if (cat) cat.name = name;
    } else {
      state.categories.push({ id: uid("cat"), name, createdAt: Date.now(), subjects: [] });
    }
    saveState();
    dlgCategory.close();
    render();
  });

  let subjectDialogMode = { catId: null, editing: null };
  const numberFields = document.getElementById("number-fields");
  function openSubjectDialog(catId) {
    subjectDialogMode = { catId, editing: null };
    document.getElementById("dlg-subject-title").textContent = "New subject";
    document.getElementById("btn-subject-save").textContent = "Add subject";
    document.getElementById("input-subject-name").value = "";
    document.getElementById("input-subject-unit").value = "";
    document.getElementById("input-subject-max").value = "";
    document.querySelector('input[name="subject-type"][value="check"]').checked = true;
    numberFields.hidden = true;
    dlgSubject.showModal();
    document.getElementById("input-subject-name").focus();
  }
  function openRenameSubject(catId, subId) {
    const sub = findSubject(catId, subId);
    if (!sub) return;
    subjectDialogMode = { catId, editing: subId };
    document.getElementById("dlg-subject-title").textContent = "Rename subject";
    document.getElementById("btn-subject-save").textContent = "Save";
    document.getElementById("input-subject-name").value = sub.name;
    document.getElementById("input-subject-unit").value = sub.unit || "";
    document.getElementById("input-subject-max").value = sub.max || "";
    document.querySelector(`input[name="subject-type"][value="${sub.type}"]`).checked = true;
    numberFields.hidden = sub.type !== "number";
    dlgSubject.showModal();
    document.getElementById("input-subject-name").select();
  }
  document.querySelectorAll('input[name="subject-type"]').forEach((r) => {
    r.addEventListener("change", () => { if (r.checked) numberFields.hidden = r.value !== "number"; });
  });
  document.getElementById("form-subject").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("input-subject-name").value.trim();
    if (!name) return;
    const type = document.querySelector('input[name="subject-type"]:checked').value;
    const unit = document.getElementById("input-subject-unit").value.trim();
    const maxRaw = document.getElementById("input-subject-max").value;
    const max = maxRaw === "" ? null : Number(maxRaw);
    const cat = findCategory(subjectDialogMode.catId);
    if (!cat) return;
    if (subjectDialogMode.editing) {
      const sub = findSubject(cat.id, subjectDialogMode.editing);
      if (sub) { sub.name = name; sub.type = type; sub.unit = unit; sub.max = max; }
    } else {
      cat.subjects.push({ id: uid("sub"), name, type, unit, max, createdAt: Date.now() });
    }
    saveState();
    dlgSubject.close();
    render();
  });

  function confirmDeleteCategory(catId) {
    const cat = findCategory(catId);
    if (!cat) return;
    document.getElementById("confirm-title").textContent = "Remove category?";
    document.getElementById("confirm-body").textContent =
      `"${cat.name}" and its ${cat.subjects.length} subject${cat.subjects.length === 1 ? "" : "s"} will be removed, along with their history. This can't be undone.`;
    dlgConfirm.showModal();
    const yesBtn = document.getElementById("btn-confirm-yes");
    const handler = () => {
      state.categories = state.categories.filter((c) => c.id !== catId);
      cat.subjects.forEach((s) => cleanupEntries(s.id));
      saveState();
      dlgConfirm.close();
      render();
    };
    yesBtn.addEventListener("click", handler, { once: true });
    dlgConfirm.addEventListener("close", () => yesBtn.removeEventListener("click", handler), { once: true });
  }

  function confirmDeleteSubject(catId, subId) {
    const sub = findSubject(catId, subId);
    if (!sub) return;
    document.getElementById("confirm-title").textContent = "Remove subject?";
    document.getElementById("confirm-body").textContent = `"${sub.name}" and its history will be removed. This can't be undone.`;
    dlgConfirm.showModal();
    const yesBtn = document.getElementById("btn-confirm-yes");
    const handler = () => {
      const cat = findCategory(catId);
      cat.subjects = cat.subjects.filter((s) => s.id !== subId);
      cleanupEntries(subId);
      saveState();
      dlgConfirm.close();
      render();
    };
    yesBtn.addEventListener("click", handler, { once: true });
    dlgConfirm.addEventListener("close", () => yesBtn.removeEventListener("click", handler), { once: true });
  }

  /* ---------------------------------------------------------------------
     Theme
     --------------------------------------------------------------------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", THEME_META[theme].color);
    const toggle = document.getElementById("theme-toggle");
    toggle.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  applyTheme(state.theme || "light");

  document.getElementById("theme-toggle").addEventListener("click", () => {
    const idx = THEMES.indexOf(state.theme);
    state.theme = THEMES[(idx + 1) % THEMES.length];
    applyTheme(state.theme);
    saveState();
  });

  /* ---------------------------------------------------------------------
     Export / Import
     --------------------------------------------------------------------- */

  document.getElementById("export-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `checkpoint-backup-${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Backup downloaded.");
  });

  document.getElementById("import-btn").addEventListener("click", () => {
    document.getElementById("import-file").click();
  });
  document.getElementById("import-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || !Array.isArray(parsed.categories) || typeof parsed.entries !== "object") {
          throw new Error("Not a recognizable checkpoint backup.");
        }
        if (!confirm("Importing will replace everything currently in checkpoint. Continue?")) return;
        state = parsed;
        if (!state.theme) state.theme = "light";
        saveState();
        applyTheme(state.theme);
        render();
        showToast("Backup restored.");
      } catch (err) {
        showToast("That file doesn't look like a checkpoint backup.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  /* ---------------------------------------------------------------------
     Toasts
     --------------------------------------------------------------------- */

  function showToast(message, buttons) {
    const root = document.getElementById("toast-root");
    const toast = document.createElement("div");
    toast.className = "toast";
    const span = document.createElement("span");
    span.textContent = message;
    toast.appendChild(span);
    (buttons || []).forEach((b) => {
      const btn = document.createElement("button");
      btn.textContent = b.label;
      btn.addEventListener("click", () => { b.onClick(); toast.remove(); });
      toast.appendChild(btn);
    });
    root.appendChild(toast);
    if (!buttons || buttons.length === 0) setTimeout(() => toast.remove(), 3200);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  /* ---------------------------------------------------------------------
     PWA: service worker registration + update toast
     --------------------------------------------------------------------- */

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").then((reg) => {
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              showToast("A new version of checkpoint is ready.", [
                { label: "Refresh", onClick: () => reg.waiting && reg.waiting.postMessage({ type: "SKIP_WAITING" }) },
              ]);
            }
          });
        });
      }).catch(() => {});
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  }

  /* ---------------------------------------------------------------------
     Boot
     --------------------------------------------------------------------- */

  function syncTopbarHeight() {
    const topbar = document.querySelector(".topbar");
    if (!topbar) return;
    document.documentElement.style.setProperty("--topbar-h", topbar.offsetHeight + "px");
  }
  syncTopbarHeight();
  window.addEventListener("load", syncTopbarHeight);
  let topbarResizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(topbarResizeTimer);
    topbarResizeTimer = setTimeout(syncTopbarHeight, 120);
  });
  // The search bar wraps to its own row at narrower widths, changing the
  // topbar's height without necessarily firing a window resize (e.g. a
  // mobile browser's address bar collapsing) — a tiny observer keeps it honest.
  if ("ResizeObserver" in window) {
    const topbarEl = document.querySelector(".topbar");
    if (topbarEl) new ResizeObserver(syncTopbarHeight).observe(topbarEl);
  }

  const sigYear = document.getElementById("sig-year");
  if (sigYear) sigYear.textContent = new Date().getFullYear();

  render();
})();

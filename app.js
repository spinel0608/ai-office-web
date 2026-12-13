/* ============================================================
 * AI 비서실 — 웹 화면
 * - Google Identity Services 로 ID 토큰을 받아 /api/auth/google 로 교환
 * - 세션 토큰은 localStorage 에 둔다 (30일 유지) → 브라우저를 닫았다 열어도
 *   새 탭으로 열어도 다시 로그인하지 않는다. 로그아웃 버튼을 눌러야 풀린다.
 * - 멤버: 뮤즈·피클·GPT·클로드 (source = 누가 답하는가)
 * - 401 이면 자동 로그아웃 화면
 * ============================================================ */
(function () {
  "use strict";

  var CFG = Object.assign(
    { GOOGLE_CLIENT_ID: "", RELAY_URL: "" },
    window.AI_OFFICE_CONFIG || {}
  );

  var KEYS = {
    token: "ai_office_token",
    email: "ai_office_email",
    exp: "ai_office_token_exp",
    lastEmail: "ai_office_last_email",
    tab: "ai_office_tab",
    mode: "ai_office_mode",
    turns: "ai_office_meeting_turns",
    target: "ai_office_target",
    member: "ai_office_room_member",
    meeting: "ai_office_meeting_members",
  };

  var DESK_POLL_MS = 25000; // 25초
  var ROOM_POLL_MS = 28000; // 28초
  var TURN_CHOICES = [4, 6, 8];
  var DEFAULT_MEETING_MEMBERS = ["muse", "pickle"];

  // 서버(/api/agent-chat/members)를 못 부를 때 쓰는 기본 명단.
  var DEFAULT_MEMBERS = [
    {
      id: "muse",
      label: "뮤즈",
      emoji: "🌙",
      tone: "muse",
      role: "기획·아이디어",
      hint: "한 번 질문하면 25초 안에 답이 와요.",
    },
    {
      id: "pickle",
      label: "피클",
      emoji: "🥒",
      tone: "pickle",
      role: "실행·대행",
      hint: "피클은 5분마다 확인해서 답해요.",
    },
    {
      id: "gpt",
      label: "GPT",
      emoji: "🤖",
      tone: "gpt",
      role: "GPT",
      hint: "GPT에게 한 번 물어봐요. 답이 오면 여기에 쌓여요.",
    },
    {
      id: "claude",
      label: "클로드",
      emoji: "🎼",
      tone: "claude",
      role: "클로드",
      hint: "클로드에게 한 번 물어봐요. 답이 오면 여기에 쌓여요.",
    },
    {
      id: "gemini",
      label: "제미나이",
      emoji: "✨",
      tone: "gemini",
      role: "제미나이",
      hint: "제미나이에게 한 번 물어봐요. 답이 오면 여기에 쌓여요.",
    },
  ];

  // ------------------------------------------------------------------
  // 저장소 (localStorage + 예전 sessionStorage 값 이관)
  // ------------------------------------------------------------------

  var store = {
    get: function (key) {
      try {
        return window.localStorage.getItem(key);
      } catch (err) {
        return null;
      }
    },
    set: function (key, value) {
      try {
        window.localStorage.setItem(key, String(value));
      } catch (err) {
        /* 저장이 막힌 브라우저에서는 이번만 메모리로 동작한다 */
      }
    },
    remove: function (key) {
      try {
        window.localStorage.removeItem(key);
      } catch (err) {
        /* ignore */
      }
    },
  };

  function migrateLegacyStorage() {
    ["token", "email", "tab", "mode", "turns", "target"].forEach(function (name) {
      var key = KEYS[name];
      if (store.get(key) !== null) return;
      var old = null;
      try {
        old = window.sessionStorage.getItem(key);
      } catch (err) {
        old = null;
      }
      if (old !== null && old !== "") {
        store.set(key, old);
        try {
          window.sessionStorage.removeItem(key);
        } catch (err) {
          /* ignore */
        }
      }
    });
  }

  // ------------------------------------------------------------------
  // 멤버 명단
  // ------------------------------------------------------------------

  var ALIASES = {
    web: "muse",
    "agent-room": "muse",
    muse: "muse",
    pickle: "pickle",
    gpt: "gpt",
    chatgpt: "gpt",
    claude: "claude",
    claude_duet: "claude",
    "claude-duet": "claude",
    duet: "claude",
  };

  function canonicalId(source) {
    var text = String(source || "").trim().toLowerCase();
    return ALIASES[text] || text || "muse";
  }

  function findMember(id) {
    var key = canonicalId(id);
    for (var i = 0; i < state.members.length; i += 1) {
      if (state.members[i].id === key) return state.members[i];
    }
    return null;
  }

  function memberOf(source) {
    return (
      findMember(source) || {
        id: canonicalId(source),
        label: String(source || "웹"),
        emoji: "💬",
        tone: "muse",
        hint: "",
      }
    );
  }

  function memberLabel(source) {
    return memberOf(source).label;
  }

  function speakerLabel(source) {
    return canonicalId(source) === "pickle" ? "피클AI" : memberLabel(source);
  }

  var state = {
    token: "",
    email: "",
    tab: store.get(KEYS.tab) === "room" ? "room" : "desk",
    mode: store.get(KEYS.mode) === "meeting" ? "meeting" : "single",
    turns: Number(store.get(KEYS.turns)) || 4,
    target: canonicalId(store.get(KEYS.target) || "muse"),
    member: canonicalId(store.get(KEYS.member) || "muse"),
    meetingMembers: DEFAULT_MEETING_MEMBERS.slice(),
    members: DEFAULT_MEMBERS.slice(),
    deskTimer: null,
    roomTimer: null,
    deskBusy: false,
    roomBusy: false,
    sending: false,
    shownReplyIds: new Set(),
    feed: [],
    hiddenFeed: null,
    toastTimer: null,
  };

  function readStoredMeetingMembers() {
    var raw = store.get(KEYS.meeting);
    if (!raw) return DEFAULT_MEETING_MEMBERS.slice();
    try {
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return DEFAULT_MEETING_MEMBERS.slice();
      var ids = [];
      parsed.forEach(function (item) {
        var id = canonicalId(item);
        if (findMember(id) && ids.indexOf(id) < 0) ids.push(id);
      });
      return ids.length >= 2 ? ids : DEFAULT_MEETING_MEMBERS.slice();
    } catch (err) {
      return DEFAULT_MEETING_MEMBERS.slice();
    }
  }

  // ------------------------------------------------------------------
  // 유틸
  // ------------------------------------------------------------------

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function show(node) {
    if (node) node.classList.remove("hidden");
  }

  function hide(node) {
    if (node) node.classList.add("hidden");
  }

  function toast(message, ms) {
    var box = $("toast");
    if (!box) return;
    box.textContent = message;
    show(box);
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      hide(box);
    }, ms || 3600);
  }

  function formatTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var hh = String(date.getHours()).padStart(2, "0");
    var mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function setBusy(buttonId, busy, label) {
    var button = $(buttonId);
    if (!button) return;
    button.disabled = !!busy;
    button.textContent = label;
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 140) + "px";
  }

  // ------------------------------------------------------------------
  // 세션 (30일 유지)
  // ------------------------------------------------------------------

  function base64UrlDecode(text) {
    var binary = text.replace(/-/g, "+").replace(/_/g, "/");
    while (binary.length % 4) binary += "=";
    var raw = window.atob(binary);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    if (window.TextDecoder) return new TextDecoder("utf-8").decode(bytes);
    return raw;
  }

  function tokenExpiry(token) {
    if (!token) return 0;
    try {
      var payload = JSON.parse(base64UrlDecode(String(token).split(".")[0]));
      return Number(payload.exp) || 0;
    } catch (err) {
      return 0;
    }
  }

  function clearSession() {
    state.token = "";
    state.email = "";
    store.remove(KEYS.token);
    store.remove(KEYS.email);
    store.remove(KEYS.exp);
  }

  function saveSession(token, email, expiresAt) {
    var exp = Number(expiresAt) || tokenExpiry(token);
    state.token = token;
    state.email = email;
    store.set(KEYS.token, token);
    store.set(KEYS.email, email);
    store.set(KEYS.exp, String(exp));
    if (email) store.set(KEYS.lastEmail, email);
  }

  function loadSession() {
    var token = store.get(KEYS.token) || "";
    var email = store.get(KEYS.email) || "";
    if (!token || !email) return { expired: false };
    var exp = Number(store.get(KEYS.exp)) || tokenExpiry(token);
    if (!exp || exp * 1000 <= Date.now()) {
      clearSession();
      return { expired: true };
    }
    state.token = token;
    state.email = email;
    return { expired: false };
  }

  // ------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------

  function relayBase() {
    return String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  }

  async function api(path, options) {
    options = options || {};
    var method = options.method || "GET";
    var useAuth = options.auth !== false;
    var headers = { "Content-Type": "application/json" };
    if (useAuth && state.token) headers.Authorization = "Bearer " + state.token;

    var response;
    try {
      response = await fetch(relayBase() + path, {
        method: method,
        headers: headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      throw new Error("릴레이 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    }

    // 로그인 요청(auth:false)의 401 은 "토큰이 틀렸다"는 뜻이므로 세션 만료로 보지 않는다.
    if (response.status === 401 && useAuth) {
      clearSession();
      stopPolling();
      showLogin("세션이 만료됐어요. 다시 로그인해 주세요.", true);
      throw new Error("unauthorized");
    }

    if (response.status === 429) {
      var retry = response.headers.get("Retry-After");
      throw new Error(
        "요청이 너무 잦아요. " + (retry ? retry + "초 뒤에" : "잠시 뒤에") + " 다시 시도해 주세요."
      );
    }

    if (!response.ok) {
      var detail = "";
      try {
        var data = await response.json();
        if (typeof data.detail === "string") detail = data.detail;
        else if (data.detail) detail = JSON.stringify(data.detail);
      } catch (err) {
        detail = "";
      }
      throw new Error(detail || "요청이 실패했어요 (" + response.status + ")");
    }

    if (response.status === 204) return null;
    return response.json();
  }

  // ------------------------------------------------------------------
  // 로그인 화면
  // ------------------------------------------------------------------

  function configProblem() {
    var url = String(CFG.RELAY_URL || "");
    var clientId = String(CFG.GOOGLE_CLIENT_ID || "");
    if (!url || /YOUR/i.test(url)) {
      return "config.js 의 RELAY_URL 을 Render 주소로 바꿔 주세요.";
    }
    if (!/^https:\/\//.test(url) && !/^http:\/\/localhost/.test(url)) {
      return "RELAY_URL 은 https:// 로 시작해야 해요.";
    }
    if (!clientId || /YOUR/i.test(clientId)) {
      return "config.js 의 GOOGLE_CLIENT_ID 를 채워 주세요.";
    }
    return "";
  }

  var googleStarted = false;

  function setLoginMessage(message, isError) {
    var box = $("login-message");
    if (!box) return;
    box.textContent = message || "";
    box.classList.toggle("error", Boolean(isError));
  }

  function showLogin(message, isError) {
    hide($("app-screen"));
    show($("login-screen"));
    setLoginMessage(message, isError);
    ensureGoogle();
  }

  function ensureGoogle() {
    if (googleStarted) return;
    googleStarted = true;
    initLogin();
  }

  function initLogin() {
    var problem = configProblem();
    if (problem) {
      setLoginMessage(problem, true);
      return;
    }

    // 마지막으로 로그인한 계정이 있으면 구글에 세션이 남아 있는 동안은
    // 버튼을 누르지 않아도 조용히 다시 로그인되게 한다.
    var remembered = store.get(KEYS.lastEmail) || "";

    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        window.google.accounts.id.initialize({
          client_id: CFG.GOOGLE_CLIENT_ID,
          callback: onCredential,
          auto_select: Boolean(remembered),
          cancel_on_tap_outside: true,
        });
        window.google.accounts.id.renderButton($("gsi-button"), {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "signin_with",
          logo_alignment: "left",
          locale: "ko",
          width: 280,
        });
      } else if (tries > 40) {
        clearInterval(timer);
        setLoginMessage(
          "구글 로그인 스크립트를 불러오지 못했어요.\n네트워크를 확인하고 새로고침해 주세요.",
          true
        );
      }
    }, 250);
  }

  async function onCredential(response) {
    if (!response || !response.credential) {
      showLogin("구글 로그인에 실패했어요. 다시 시도해 주세요.", true);
      return;
    }
    showLogin("확인 중…");
    try {
      var data = await api("/api/auth/google", {
        method: "POST",
        body: { id_token: response.credential },
        auth: false,
      });
      saveSession(data.token, data.email, data.expires_at);
      enterApp();
    } catch (err) {
      if (err.message !== "unauthorized") {
        showLogin(err.message || "로그인에 실패했어요.", true);
      }
    }
  }

  function logout() {
    clearSession();
    stopPolling();
    state.shownReplyIds = new Set();
    state.feed = [];
    state.hiddenFeed = null;
    showLogin("로그아웃했어요.", false);
  }

  async function verifySession() {
    try {
      var me = await api("/api/auth/me");
      if (me && me.email) {
        state.email = me.email;
        store.set(KEYS.email, me.email);
        store.set(KEYS.lastEmail, me.email);
        $("me-email").textContent = me.email;
      }
      await refreshSession();
    } catch (err) {
      /* 401 이면 api() 가 로그인 화면으로 되돌린다 */
    }
  }

  // 열 때마다 만료시각을 30일 뒤로 미뤄, 쓰는 동안은 계속 로그인 상태로 둔다.
  async function refreshSession() {
    try {
      var data = await api("/api/auth/refresh", { method: "POST" });
      if (data && data.token) {
        saveSession(data.token, data.email || state.email, data.expires_at);
      }
    } catch (err) {
      /* 연장은 덤이다. 실패해도 지금 토큰으로 계속 쓴다 */
    }
  }

  // ------------------------------------------------------------------
  // 멤버 UI
  // ------------------------------------------------------------------

  function applyTarget(id) {
    // 없어진 멤버(예: 예전 `click`)가 저장되어 있으면 첫 멤버로 돌아간다.
    var key = canonicalId(id);
    var isAll = key === "all";
    state.target = isAll || findMember(key) ? key : DEFAULT_MEMBERS[0].id;
    store.set(KEYS.target, state.target);
    var member = isAll ? null : memberOf(state.target);
    Array.prototype.forEach.call(
      document.querySelectorAll("#target-group .target"),
      function (button) {
        button.classList.toggle("active", canonicalId(button.dataset.target) === state.target);
        button.setAttribute(
          "aria-pressed",
          canonicalId(button.dataset.target) === state.target ? "true" : "false"
        );
      }
    );
    var hint = $("desk-hint");
    if (hint) {
      hint.textContent = isAll
        ? state.members.length + "명 모두에게 똑같은 말을 한 번에 보내요."
        : member.hint || "한 번 묻고 한 번 답해요.";
    }
    var input = $("desk-input");
    if (input) {
      if (isAll) {
        input.placeholder = state.members.length + "명 모두에게 한 번에 물어보세요.";
      } else {
        input.placeholder =
          state.target === "pickle"
            ? "피클에게 한 번 물어보세요. 다음 10분 체크에 답해요."
            : member.label + "에게 한 번 물어보세요.";
      }
    }
  }

  function applyMember(id) {
    var key = canonicalId(id);
    var isAll = key === "all";
    state.member = isAll || findMember(key) ? key : DEFAULT_MEMBERS[0].id;
    store.set(KEYS.member, state.member);
    Array.prototype.forEach.call(
      document.querySelectorAll("#member-bar .member-chip"),
      function (button) {
        button.classList.toggle("active", canonicalId(button.dataset.member) === state.member);
        button.setAttribute(
          "aria-pressed",
          canonicalId(button.dataset.member) === state.member ? "true" : "false"
        );
      }
    );
    updateComposerTexts();
  }

  function applyMeetingMembers(ids) {
    state.meetingMembers = ids;
    store.set(KEYS.meeting, JSON.stringify(ids));
    Array.prototype.forEach.call(
      document.querySelectorAll("#meeting-members .pill"),
      function (button) {
        var id = canonicalId(button.dataset.member);
        var on = ids.indexOf(id) >= 0;
        button.classList.toggle("active", on);
        button.setAttribute("aria-pressed", on ? "true" : "false");
      }
    );
    updateComposerTexts();
  }

  function toggleMeetingMember(id) {
    var key = canonicalId(id);
    var next = state.meetingMembers.slice();
    var at = next.indexOf(key);
    if (at >= 0) {
      if (next.length <= 2) {
        toast("회의는 두 명 이상이어야 해요.");
        return;
      }
      next.splice(at, 1);
    } else {
      next.push(key);
    }
    applyMeetingMembers(next);
  }

  function memberChip(member, className, withCount) {
    var button = el("button", className);
    button.type = "button";
    var dot = el("span", "dot " + member.tone);
    dot.setAttribute("aria-hidden", "true");
    button.appendChild(dot);
    button.appendChild(document.createTextNode(member.label));
    if (withCount && member.pending > 0) {
      button.appendChild(el("span", "chip-count", member.pending));
    }
    return button;
  }

  function renderMembers() {
    var allSpec = { id: "all", label: "전체(모두)", tone: "all", pending: 0 };

    var desk = $("target-group");
    if (desk) {
      desk.textContent = "";
      var allDeskBtn = memberChip(allSpec, "target", false);
      allDeskBtn.dataset.target = "all";
      allDeskBtn.addEventListener("click", function () {
        applyTarget("all");
      });
      desk.appendChild(allDeskBtn);

      state.members.forEach(function (member) {
        var button = memberChip(member, "target", false);
        button.dataset.target = member.id;
        button.addEventListener("click", function () {
          applyTarget(member.id);
        });
        desk.appendChild(button);
      });
    }

    var bar = $("member-bar");
    if (bar) {
      bar.textContent = "";
      var allBarBtn = memberChip(allSpec, "member-chip", false);
      allBarBtn.dataset.member = "all";
      allBarBtn.title = "모두에게 똑같은 말 한 번에 보내기";
      allBarBtn.addEventListener("click", function () {
        applyMember("all");
      });
      bar.appendChild(allBarBtn);

      state.members.forEach(function (member) {
        var button = memberChip(member, "member-chip", true);
        button.dataset.member = member.id;
        button.title = member.label + (member.role ? " · " + member.role : "");
        button.addEventListener("click", function () {
          applyMember(member.id);
        });
        bar.appendChild(button);
      });
    }

    var meeting = $("meeting-members");
    if (meeting) {
      meeting.textContent = "";
      state.members.forEach(function (member) {
        var button = memberChip(member, "pill", false);
        button.dataset.member = member.id;
        button.addEventListener("click", function () {
          toggleMeetingMember(member.id);
        });
        meeting.appendChild(button);
      });
    }
  }

  async function loadMembers() {
    try {
      var data = await api("/api/agent-chat/members");
      if (data && Array.isArray(data.members) && data.members.length) {
        state.members = data.members;
        renderMembers();
        applyTarget(state.target);
        applyMember(state.member);
        applyMeetingMembers(state.meetingMembers);
      }
    } catch (err) {
      /* 401 은 api() 가 처리한다. 그 밖의 실패는 기본 명단으로 계속 */
    }
  }

  // ------------------------------------------------------------------
  // 앱 진입 / 탭
  // ------------------------------------------------------------------

  function enterApp() {
    hide($("login-screen"));
    show($("app-screen"));
    $("me-email").textContent = state.email || "";
    applyTarget(state.target);
    applyMember(state.member);
    applyMode(state.mode);
    applyTurns(state.turns);
    startPolling();
    loadMembers();
  }

  function applyTab(tab) {
    state.tab = tab === "room" ? "room" : "desk";
    store.set(KEYS.tab, state.tab);

    var desk = state.tab === "desk";
    $("tab-desk-btn").classList.toggle("active", desk);
    $("tab-room-btn").classList.toggle("active", !desk);
    $("tab-desk-btn").setAttribute("aria-selected", desk ? "true" : "false");
    $("tab-room-btn").setAttribute("aria-selected", desk ? "false" : "true");
    if (desk) {
      show($("panel-desk"));
      hide($("panel-room"));
    } else {
      hide($("panel-desk"));
      show($("panel-room"));
    }
  }

  function switchTab(tab) {
    applyTab(tab);
    if (state.tab === "desk") loadReplies({ silent: true });
    else loadFeed({ silent: true });
  }

  function startPolling() {
    stopPolling();
    state.deskTimer = setInterval(function () {
      if (state.tab === "desk" && !document.hidden) loadReplies({ silent: true });
    }, DESK_POLL_MS);
    state.roomTimer = setInterval(function () {
      if (state.tab === "room" && !document.hidden) loadFeed({ silent: true });
    }, ROOM_POLL_MS);
    loadForActiveTab();
  }

  function stopPolling() {
    if (state.deskTimer) clearInterval(state.deskTimer);
    if (state.roomTimer) clearInterval(state.roomTimer);
    state.deskTimer = null;
    state.roomTimer = null;
  }

  function loadForActiveTab() {
    if (state.tab === "desk") loadReplies({});
    else loadFeed({});
  }

  // ------------------------------------------------------------------
  // 탭 1: 비서실 지시
  // ------------------------------------------------------------------

  async function sendDesk() {
    var input = $("desk-input");
    var text = (input.value || "").trim();
    if (!text) {
      toast("질문을 입력해 주세요.");
      input.focus();
      return;
    }
    if (state.sending) return;

    var isAll = state.target === "all";
    var member = isAll ? null : memberOf(state.target);
    state.sending = true;
    setBusy("desk-send", true, "보내는 중…");
    try {
      if (isAll) {
        await Promise.all(
          state.members.map(function (m) {
            return api("/api/agent-chat/send", {
              method: "POST",
              body: { message: text, source: m.id, meeting_turns: 1 },
            });
          })
        );
        input.value = "";
        autoGrow(input);
        toast(state.members.length + "명 모두에게 전달했어요.");
      } else {
        await api("/api/agent-chat/send", {
          method: "POST",
          body: { message: text, source: state.target, meeting_turns: 1 },
        });
        input.value = "";
        autoGrow(input);
        toast(member.label + "에게 전달했어요. " + (member.hint || ""));
      }
      setTimeout(function () {
        loadReplies({ silent: true });
      }, 1200);
    } catch (err) {
      if (err.message !== "unauthorized") toast(err.message);
    } finally {
      state.sending = false;
      setBusy("desk-send", false, "지시 보내기");
    }
  }

  async function loadReplies(options) {
    options = options || {};
    if (state.deskBusy) return;
    state.deskBusy = true;
    try {
      var items = await api("/api/agent-chat/replies?limit=40");
      var singles = (items || []).filter(function (item) {
        return !item.meeting_id;
      });
      renderReplies(singles);

      var fresh = singles.filter(function (item) {
        return !state.shownReplyIds.has(item.id);
      });
      fresh.forEach(function (item) {
        state.shownReplyIds.add(item.id);
      });
      if (fresh.length) await ackMany(fresh.map(function (item) { return item.id; }));
    } catch (err) {
      if (!options.silent && err.message !== "unauthorized") toast(err.message);
    } finally {
      state.deskBusy = false;
    }
  }

  async function ackMany(ids) {
    await Promise.all(
      ids.map(function (id) {
        return api("/api/agent-chat/ack", { method: "POST", body: { id: id } }).catch(
          function () {
            return null;
          }
        );
      })
    );
  }

  function renderReplies(items) {
    var box = $("desk-replies");
    var count = $("desk-count");
    box.textContent = "";
    if (count) count.textContent = items.length ? items.length + "건" : "";

    if (!items.length) {
      box.appendChild(el("p", "empty", "아직 답변이 없어요."));
      return;
    }

    items.forEach(function (item) {
      var member = memberOf(item.source);
      var card = el("div", "reply-card");

      var meta = el("div", "reply-meta");
      meta.appendChild(el("span", "who-tag " + member.tone, member.label));
      if (item.replied_at) meta.appendChild(el("span", "time", formatTime(item.replied_at)));
      card.appendChild(meta);

      card.appendChild(el("div", "reply-body", item.reply || "(답변 없음)"));

      if (item.message) {
        var quote = el("div", "reply-quote", "내 질문: " + item.message);
        card.appendChild(quote);
      }
      box.appendChild(card);
    });
  }

  // ------------------------------------------------------------------
  // 탭 2: 에이전트 채팅방
  // ------------------------------------------------------------------

  function applyMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    store.set(KEYS.mode, state.mode);
    Array.prototype.forEach.call(
      document.querySelectorAll("#mode-group .mode"),
      function (button) {
        button.classList.toggle("active", button.dataset.mode === state.mode);
      }
    );
    var pills = $("turn-pills");
    if (state.mode === "meeting") show(pills);
    else hide(pills);
    var participants = $("meeting-members");
    if (participants) {
      if (state.mode === "meeting") show(participants);
      else hide(participants);
    }
    updateComposerTexts();
  }

  function applyTurns(turns) {
    var value = Number(turns);
    state.turns = TURN_CHOICES.indexOf(value) >= 0 ? value : 4;
    store.set(KEYS.turns, String(state.turns));
    Array.prototype.forEach.call(
      document.querySelectorAll("#turn-pills .pill"),
      function (button) {
        button.classList.toggle("active", Number(button.dataset.turns) === state.turns);
      }
    );
    updateComposerTexts();
  }

  function meetingOrderLabels() {
    return state.meetingMembers.map(function (id) {
      return memberOf(id).label;
    });
  }

  function updateComposerTexts() {
    var hint = $("composer-hint");
    var input = $("room-input");
    if (!hint || !input) return;
    if (state.mode === "meeting") {
      hint.textContent =
        state.turns +
        "턴 회의를 시작해요. " +
        meetingOrderLabels().join(" → ") +
        " 순서로 번갈아 답해요.";
      input.placeholder = "회의 주제를 입력하세요 (" + state.turns + "턴)";
    } else if (state.member === "all") {
      hint.textContent = state.members.length + "명 모두에게 똑같은 말을 한 번에 보내요 (각자 답해요).";
      input.placeholder = state.members.length + "명 모두에게 질문을 입력하세요";
    } else {
      var member = memberOf(state.member);
      hint.textContent = member.label + "에게 한 번 묻고 한 번 답해요.";
      input.placeholder = member.label + "에게 질문을 입력하세요";
    }
  }

  async function sendRoom() {
    var input = $("room-input");
    var text = (input.value || "").trim();
    if (!text) {
      toast("메시지를 입력해 주세요.");
      input.focus();
      return;
    }
    if (state.sending) return;

    var meeting = state.mode === "meeting";
    state.sending = true;
    setBusy("room-send", true, "보내는 중…");
    try {
      if (!meeting && state.member === "all") {
        await Promise.all(
          state.members.map(function (m) {
            return api("/api/agent-chat/send", {
              method: "POST",
              body: { message: text, source: m.id, meeting_turns: 1 },
            });
          })
        );
      } else {
        var body = meeting
          ? {
              message: text,
              source: state.meetingMembers[0],
              meeting_turns: state.turns,
              members: state.meetingMembers,
            }
          : { message: text, source: state.member, meeting_turns: 1 };
        await api("/api/agent-chat/send", { method: "POST", body: body });
      }
      input.value = "";
      autoGrow(input);
      if (state.hiddenFeed) undoCleanup();
      await loadFeed({ silent: true });
      scrollToBottom();
    } catch (err) {
      if (err.message !== "unauthorized") toast(err.message);
    } finally {
      state.sending = false;
      setBusy("room-send", false, "보내기");
    }
  }

  async function loadFeed(options) {
    options = options || {};
    if (state.roomBusy) return;
    state.roomBusy = true;
    try {
      var items = await api("/api/agent-chat/feed?limit=200");
      state.feed = Array.isArray(items) ? items : [];
      if (!state.hiddenFeed) renderFeed(state.feed);
      updateRoomStatus(state.feed);
    } catch (err) {
      if (!options.silent && err.message !== "unauthorized") toast(err.message);
    } finally {
      state.roomBusy = false;
    }
  }

  function updateRoomStatus(items) {
    var status = $("room-status");
    if (!status) return;
    var pending = items.filter(function (item) {
      return item.status === "pending";
    }).length;
    if (!items.length) {
      status.textContent = "아직 대화가 없어요.";
      status.classList.remove("waiting");
    } else if (pending > 0) {
      status.textContent = "다음 답변을 기다려요" + (pending > 1 ? " · " + pending + "건 대기" : "");
      status.classList.add("waiting");
    } else {
      status.textContent = "대기 중인 질문이 없어요";
      status.classList.remove("waiting");
    }
  }

  function meetingTopic(item) {
    var text = item.message || "";
    var match = text.match(/^\[자동 회의\s+(\d+)\/(\d+)\]\s*주제:\s*([\s\S]*)$/);
    if (!match) return text;
    var topic = match[3];
    var quoteAt = topic.indexOf("\n직전 의견:");
    if (quoteAt >= 0) topic = topic.slice(0, quoteAt);
    return topic.trim();
  }

  function renderFeed(items) {
    var chat = $("chat");
    if (!chat) return;
    var nearBottom =
      chat.scrollHeight - chat.scrollTop - chat.clientHeight < 90;

    chat.textContent = "";
    if (!items.length) {
      chat.appendChild(
        el("p", "empty", "아직 대화가 없어요. 아래에서 첫 질문을 보내 보세요.")
      );
      return;
    }

    var fragment = document.createDocumentFragment();
    items.forEach(function (item) {
      fragment.appendChild(renderFeedItem(item));
    });
    chat.appendChild(fragment);

    if (nearBottom) chat.scrollTop = chat.scrollHeight;
  }

  function renderFeedItem(item) {
    var row = el("div", "msg-row");
    var meeting = Boolean(item.meeting_id);
    var turn = item.turn_index || 0;
    var maxTurns = item.max_turns || 0;
    var relayedTurn = meeting && turn >= 2;
    var member = memberOf(item.source);

    if (relayedTurn) {
      row.appendChild(
        el(
          "div",
          "meeting-badge",
          "🤝 회의 " + turn + "/" + maxTurns + " · " + speakerLabel(item.source) + "에게 전달 중"
        )
      );
      if (item.status === "pending") {
        row.appendChild(el("div", "typing", member.label + "가 생각 중"));
      }
    } else {
      if (meeting) {
        row.appendChild(el("div", "pill-badge", "회의 " + turn + "/" + maxTurns));
      }
      var mine = meeting ? meetingTopic(item) : item.message || "";
      row.appendChild(el("div", "bubble me", mine));
      if (item.status === "pending") {
        row.appendChild(el("div", "typing", member.label + "가 생각 중"));
      }
    }

    if (item.reply) {
      row.appendChild(renderTheirReply(item));
      if (meeting && maxTurns && turn === maxTurns) {
        row.appendChild(el("div", "meeting-badge done", "🏁 회의 " + maxTurns + "/" + maxTurns + " 종료"));
      }
    }

    return row;
  }

  function renderTheirReply(item) {
    var member = memberOf(item.source);
    var wrap = el("div", "their");

    var head = el("div", "their-head");
    var avatar = el("span", "avatar " + member.tone, member.emoji);
    head.appendChild(avatar);
    head.appendChild(el("span", "who-name", speakerLabel(item.source)));
    if (item.replied_at) head.appendChild(el("span", "time", formatTime(item.replied_at)));
    wrap.appendChild(head);

    wrap.appendChild(el("div", "bubble " + member.tone, item.reply));
    return wrap;
  }

  function scrollToBottom() {
    var chat = $("chat");
    if (chat) chat.scrollTop = chat.scrollHeight;
  }

  function cleanup() {
    if (!state.feed.length) {
      toast("정리할 대화가 없어요.");
      return;
    }
    state.hiddenFeed = state.feed.slice();
    var chat = $("chat");
    chat.textContent = "";
    chat.appendChild(
      el("p", "empty", "대화를 화면에서 정리했어요.\n되돌리기로 복구할 수 있어요.")
    );
    $("undo-btn").disabled = false;
    toast("화면에서만 정리했어요. 되돌리기로 복구할 수 있어요. (서버 기록은 그대로)");
  }

  function undoCleanup() {
    if (!state.hiddenFeed) return;
    var items = state.hiddenFeed;
    state.hiddenFeed = null;
    renderFeed(items);
    $("undo-btn").disabled = true;
  }

  // ------------------------------------------------------------------
  // 이벤트 연결
  // ------------------------------------------------------------------

  function bindEvents() {
    $("logout-btn").addEventListener("click", logout);

    $("tab-desk-btn").addEventListener("click", function () {
      switchTab("desk");
    });
    $("tab-room-btn").addEventListener("click", function () {
      switchTab("room");
    });

    Array.prototype.forEach.call(
      document.querySelectorAll("#mode-group .mode"),
      function (button) {
        button.addEventListener("click", function () {
          applyMode(button.dataset.mode);
        });
      }
    );

    Array.prototype.forEach.call(
      document.querySelectorAll("#turn-pills .pill"),
      function (button) {
        button.addEventListener("click", function () {
          applyTurns(Number(button.dataset.turns));
        });
      }
    );

    $("desk-send").addEventListener("click", sendDesk);
    $("room-send").addEventListener("click", sendRoom);
    $("cleanup-btn").addEventListener("click", cleanup);
    $("undo-btn").addEventListener("click", undoCleanup);

    $("desk-input").addEventListener("input", function () {
      autoGrow(this);
    });
    $("room-input").addEventListener("input", function () {
      autoGrow(this);
    });

    $("desk-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendDesk();
      }
    });
    $("room-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendRoom();
      }
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.token) loadForActiveTab();
    });
  }

  // ------------------------------------------------------------------
  // 시작
  // ------------------------------------------------------------------

  function boot() {
    migrateLegacyStorage();
    var stored = loadSession();
    state.meetingMembers = readStoredMeetingMembers();

    bindEvents();
    renderMembers();
    applyTarget(state.target);
    applyMember(state.member);
    applyMeetingMembers(state.meetingMembers);
    applyMode(state.mode);
    applyTurns(state.turns);

    if (state.token && state.email) {
      enterApp();
      verifySession();
    } else {
      showLogin(stored.expired ? "로그인이 만료됐어요. 다시 로그인해 주세요." : "", false);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();

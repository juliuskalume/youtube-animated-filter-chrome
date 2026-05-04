(() => {
  const DEFAULT_SETTINGS = {
    enabled: true,
    mode: "strict", // loose, balanced, strict, whitelist
    displayMode: "hide", // hide, blur
    showBadges: false,
    showStatus: false,
    customAllow: "",
    customBlock: ""
  };

  const MODE_THRESHOLDS = {
    loose: 35,
    balanced: 55,
    strict: 70,
    whitelist: 1
  };

  // Words that strongly suggest the actual video is animated.
  const STRONG_ALLOW = [
    "animated", "animation", "anime", "cartoon", "cartoons", "2d animation", "3d animation",
    "animated short", "short animation", "animated story", "animation meme", "animatic",
    "motion graphics", "motion graphic", "whiteboard animation", "explainer animation",
    "stop motion", "claymation", "cgi animation", "character animation", "blender animation",
    "manga", "webtoon", "comic dub", "toon", "cartoon network", "adult swim"
  ];

  // Animation-adjacent terms. These are weaker because some live-action videos also use them.
  const WEAK_ALLOW = [
    "2d", "3d", "cgi", "vfx", "sfx", "pixar", "dreamworks", "disney", "nickelodeon",
    "drawing", "speedpaint", "digital art", "storyboard", "rigging", "render", "blender", "maya"
  ];

  const BLOCK = [
    "podcast", "vlog", "interview", "reaction", "reacts", "facecam", "face cam", "live stream", "livestream",
    "news", "documentary", "real life", "real footage", "prank", "gym", "workout", "makeup", "haul",
    "unboxing", "press conference", "debate", "street interview", "talk show", "official audio", "lyrics",
    "lyric video", "music video", "gameplay", "lets play", "let's play", "trailer reaction", "review"
  ];

  let settings = { ...DEFAULT_SETTINGS };
  let scheduled = false;

  function normalize(text) {
    return (text || "")
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\s+/g, " ")
      .trim();
  }

  function splitCustom(text) {
    return normalize(text)
      .split(",")
      .map(x => x.trim())
      .filter(Boolean);
  }

  function uniq(arr) {
    return [...new Set(arr.filter(Boolean))];
  }

  function getTextForCard(card) {
    const parts = [];

    const selectors = [
      "#video-title",
      "a#video-title",
      "yt-formatted-string#video-title",
      "h3",
      "#title-wrapper",
      "#details",
      "#meta",
      "#metadata",
      "#channel-name",
      "#shorts-title",
      "#overlay",
      "#description",
      "#reel-video-title",
      "#player-container",
      "ytd-reel-player-header-renderer",
      "ytd-reel-player-overlay-renderer",
      "ytd-channel-name",
      "a[href*='/@']",
      "a[href*='/channel/']",
      "a[href*='/c/']",
      "a[href^='/shorts/']",
      "a[href*='/shorts/']",
      "img[alt]"
    ];

    for (const selector of selectors) {
      card.querySelectorAll(selector).forEach(el => {
        const txt = el.innerText || el.textContent || el.getAttribute("title") || el.getAttribute("alt") || "";
        if (txt) parts.push(txt);
      });
    }

    // YouTube often puts useful info in ARIA labels.
    card.querySelectorAll("[aria-label], [title]").forEach(el => {
      const aria = el.getAttribute("aria-label");
      const title = el.getAttribute("title");
      if (aria) parts.push(aria);
      if (title) parts.push(title);
    });

    // Shorts often keep useful labels on nested links or buttons.
    const shortsLink = card.matches("a[href*='/shorts/']")
      ? card
      : card.querySelector("a[href*='/shorts/']");
    if (shortsLink) {
      parts.push(shortsLink.getAttribute("aria-label") || "");
      parts.push(shortsLink.getAttribute("title") || "");
      parts.push(shortsLink.textContent || "");
    }

    // On the full Shorts page, the visible item sometimes exposes less text than document metadata.
    if (location.pathname.startsWith("/shorts/")) {
      parts.push(document.title || "");
      const metaDescription = document.querySelector("meta[name='description']")?.content || "";
      parts.push(metaDescription);
    }

    return normalize(uniq(parts).join(" "));
  }

  function includesAny(text, words) {
    return words.some(word => word && text.includes(word));
  }

  function scoreText(text) {
    const customAllow = splitCustom(settings.customAllow);
    const customBlock = splitCustom(settings.customBlock);
    const strongAllow = [...STRONG_ALLOW, ...customAllow];
    const weakAllow = [...WEAK_ALLOW];
    const blockWords = [...BLOCK, ...customBlock];

    let score = 0;
    let strongHits = 0;
    let weakHits = 0;
    let blockHits = 0;
    const reasons = [];

    for (const word of strongAllow) {
      if (word && text.includes(word)) {
        strongHits += 1;
        const boost = word.length >= 10 ? 35 : 28;
        score += boost;
        reasons.push(`+${boost} ${word}`);
      }
    }

    for (const word of weakAllow) {
      if (word && text.includes(word)) {
        weakHits += 1;
        const boost = 10;
        score += boost;
        reasons.push(`+${boost} ${word}`);
      }
    }

    for (const word of blockWords) {
      if (word && text.includes(word)) {
        blockHits += 1;
        const penalty = word.length >= 9 ? 45 : 35;
        score -= penalty;
        reasons.push(`-${penalty} ${word}`);
      }
    }

    // Phrases that strongly distinguish animation from normal videos.
    if (/\b(animated|animation|cartoon|anime)\b/.test(text)) score += 30;
    if (/\b(2d|3d|cgi)\b/.test(text) && /\b(animation|animated|cartoon|short|film)\b/.test(text)) score += 20;

    // If there is no clear animation signal, strict/balanced should hide it.
    const hasClearAnimationSignal = strongHits > 0 || /\b(animated|animation|cartoon|anime|animatic|manga|webtoon)\b/.test(text);
    if (!hasClearAnimationSignal) score -= 60;

    // Heavy penalty for normal YouTube categories unless explicitly animated.
    if (includesAny(text, ["podcast", "vlog", "interview", "reaction", "news", "documentary", "gameplay"]) && !hasClearAnimationSignal) {
      score -= 70;
    }

    score = Math.max(0, Math.min(100, score));
    return { score, reasons, strongHits, weakHits, blockHits, hasClearAnimationSignal };
  }

  function findCards() {
    const selectors = [
      // Normal YouTube results/home/subscriptions cards
      "ytd-video-renderer",
      "ytd-rich-item-renderer",
      "ytd-grid-video-renderer",
      "ytd-compact-video-renderer",
      "ytd-playlist-video-renderer",
      "yt-lockup-view-model",
      "ytd-rich-grid-media",

      // YouTube Shorts grid/shelf cards
      "ytd-reel-item-renderer",
      "ytd-shorts-lockup-view-model",
      "ytm-shorts-lockup-view-model",
      "yt-lockup-view-model a[href^='/shorts/']",

      // YouTube Shorts vertical feed items
      "ytd-reel-video-renderer",
      "ytd-shorts-video-renderer",
      "ytd-reel-player-renderer"
    ];
    return Array.from(document.querySelectorAll(selectors.join(",")));
  }

  function setBadge(card, score, allowed, label) {
    let badge = card.querySelector(":scope > .af-score-badge");
    if (!settings.showBadges) {
      if (badge) badge.remove();
      return;
    }

    if (!badge) {
      badge = document.createElement("div");
      badge.className = "af-score-badge";
      card.style.position = card.style.position || "relative";
      card.appendChild(badge);
    }

    badge.textContent = `${allowed ? "SHOW" : "HIDE"} ${score} ${label || ""}`.trim();
    badge.classList.toggle("af-pass", allowed);
    badge.classList.toggle("af-fail", !allowed);
  }

  function applyToCard(card) {
    const text = getTextForCard(card);
    if (!text || text.length < 3) return;

    const isShortsCard = card.matches("ytd-reel-item-renderer, ytd-shorts-lockup-view-model, ytm-shorts-lockup-view-model, ytd-reel-video-renderer, ytd-shorts-video-renderer, ytd-reel-player-renderer") ||
      card.querySelector("a[href*='/shorts/']") ||
      location.pathname.startsWith("/shorts/");
    card.classList.toggle("af-shorts-card", !!isShortsCard);

    const result = scoreText(text);
    const threshold = MODE_THRESHOLDS[settings.mode] || MODE_THRESHOLDS.strict;

    let allowed;
    if (!settings.enabled) {
      allowed = true;
    } else if (settings.mode === "whitelist") {
      // Most aggressive: requires a direct animation keyword.
      allowed = result.hasClearAnimationSignal && result.blockHits === 0;
    } else {
      allowed = result.score >= threshold;
    }

    card.dataset.afScore = String(result.score);
    card.dataset.afText = text.slice(0, 300);
    card.classList.remove("af-hidden", "af-blurred", "af-visible");

    if (allowed) {
      card.classList.add("af-visible");
    } else if (settings.displayMode === "blur") {
      card.classList.add("af-blurred");
    } else {
      card.classList.add("af-hidden");
    }

    setBadge(card, result.score, allowed, settings.mode);
  }

  function updateStatus(processed) {
    if (!settings.showStatus) {
      document.getElementById("af-status-panel")?.remove();
      return;
    }

    let panel = document.getElementById("af-status-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "af-status-panel";
      document.documentElement.appendChild(panel);
    }

    const hidden = document.querySelectorAll(".af-hidden").length;
    const blurred = document.querySelectorAll(".af-blurred").length;
    const visible = document.querySelectorAll(".af-visible").length;
    panel.textContent = ``;
  }

  function runFilter() {
    scheduled = false;
    const cards = findCards();
    cards.forEach(applyToCard);
    updateStatus(cards.length);
  }

  function scheduleRun() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(runFilter);
  }

  function loadSettingsAndRun() {
    chrome.storage.sync.get(DEFAULT_SETTINGS, stored => {
      settings = { ...DEFAULT_SETTINGS, ...stored };
      scheduleRun();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [key, value] of Object.entries(changes)) {
      settings[key] = value.newValue;
    }
    scheduleRun();
  });

  const observer = new MutationObserver(() => scheduleRun());
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  window.addEventListener("yt-navigate-finish", scheduleRun);
  window.addEventListener("yt-page-data-updated", scheduleRun);
  window.addEventListener("popstate", scheduleRun);
  setInterval(scheduleRun, 1500);

  loadSettingsAndRun();
})();

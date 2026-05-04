const DEFAULT_SETTINGS = {
  enabled: true,
  mode: "strict",
  displayMode: "hide",
  showBadges: false,
  showStatus: false,
  customAllow: "",
  customBlock: ""
};

const $ = id => document.getElementById(id);

function load() {
  chrome.storage.sync.get(DEFAULT_SETTINGS, settings => {
    $("enabled").checked = settings.enabled;
    $("mode").value = settings.mode;
    $("displayMode").value = settings.displayMode;
    $("showBadges").checked = settings.showBadges;
    $("showStatus").checked = settings.showStatus;
    $("customAllow").value = settings.customAllow;
    $("customBlock").value = settings.customBlock;
  });
}

function save() {
  const settings = {
    enabled: $("enabled").checked,
    mode: $("mode").value,
    displayMode: $("displayMode").value,
    showBadges: $("showBadges").checked,
    showStatus: $("showStatus").checked,
    customAllow: $("customAllow").value,
    customBlock: $("customBlock").value
  };

  chrome.storage.sync.set(settings, () => {
    const status = $("status");
    status.textContent = "Saved. Refresh YouTube if needed.";
    setTimeout(() => status.textContent = "", 1800);
  });
}

$("save").addEventListener("click", save);
load();

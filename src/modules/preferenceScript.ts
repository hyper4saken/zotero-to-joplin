import { config } from "../../package.json";
import { t } from "./i18n";
import {
  NotebookSelection,
  PickNotebookOptions,
  pickNotebook as defaultPickNotebook,
} from "./notebookPicker";
import { getSettings } from "./settings";
import {
  connectJoplin as defaultConnectJoplin,
  normalizeStoredNotebookName,
} from "./target";
import { JoplinStore, PluginSettings } from "./types";
import { logWarn } from "../utils/logger";
import { setPref } from "../utils/prefs";

export interface PrefsScriptDeps {
  connectJoplin?: (settings: PluginSettings) => Promise<JoplinStore>;
  pickNotebook?: (
    options: PickNotebookOptions,
  ) => Promise<NotebookSelection | null>;
}

function readSettingsFromInputs(doc: Document) {
  const baseUrlInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-joplinBaseUrl`,
  ) as HTMLInputElement | null;
  const tokenInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-joplinToken`,
  ) as HTMLInputElement | null;

  const settings = getSettings();
  if (baseUrlInput) settings.joplinBaseUrl = baseUrlInput.value;
  if (tokenInput) settings.joplinToken = tokenInput.value;
  return settings;
}

function setStatus(
  element: HTMLElement | null,
  text: string,
  options: { color?: string; title?: string } = {},
): void {
  if (!element) return;
  element.textContent = text;
  element.setAttribute("title", options.title ?? text);
  element.style.color = options.color ?? "";
}

export async function registerPrefsScripts(
  window: Window,
  deps: PrefsScriptDeps = {},
): Promise<void> {
  const doc = window.document;
  applyPreferencesLanguage(doc);
  bindTestConnection(doc, deps);
  bindNotebookChooser(doc, deps);
  bindLocationControls(doc);
  updateLocationVisibility(doc);
}

function applyPreferencesLanguage(doc: Document): void {
  doc.querySelectorAll("[data-i18n]").forEach((element: Element) => {
    const key = element.getAttribute("data-i18n") as any;
    if (key) element.textContent = t(key);
  });
  doc.querySelectorAll("[data-i18n-label]").forEach((element: Element) => {
    const key = element.getAttribute("data-i18n-label") as any;
    if (key) element.setAttribute("label", t(key));
  });
  const connectionStatus = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-connectionStatus`,
  );
  setStatus(connectionStatus as HTMLElement | null, "");
  const notebookStatus = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-notebookStatus`,
  );
  setStatus(notebookStatus as HTMLElement | null, "");
}

function bindTestConnection(doc: Document, deps: PrefsScriptDeps = {}): void {
  const button = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-testConnection`,
  ) as HTMLButtonElement | null;
  const status = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-connectionStatus`,
  ) as HTMLElement | null;

  if (!button || !status) return;
  if (button.dataset.bound === "1") return;
  button.dataset.bound = "1";

  const connect = deps.connectJoplin ?? defaultConnectJoplin;

  button.addEventListener("click", async () => {
    const settings = readSettingsFromInputs(doc);
    setStatus(status, t("status.connecting"));
    button.disabled = true;

    try {
      await connect(settings);
      setStatus(status, t("status.connected"), { color: "green" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(status, t("status.connectionFailedShort"), {
        color: "red",
        title: `${t("status.connectionFailed")}${message}`,
      });
      void logWarn(`Joplin connection failed: ${message}`);
    } finally {
      button.disabled = false;
    }
  });
}

function bindNotebookChooser(doc: Document, deps: PrefsScriptDeps = {}): void {
  const button = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-chooseNotebook`,
  ) as HTMLButtonElement | null;
  const input = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-notebookName`,
  ) as HTMLInputElement | null;
  const status = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-notebookStatus`,
  ) as HTMLElement | null;

  if (!button || !input || !status) return;
  if (button.dataset.bound === "1") return;
  button.dataset.bound = "1";

  const connect = deps.connectJoplin ?? defaultConnectJoplin;
  const pick = deps.pickNotebook ?? defaultPickNotebook;

  button.addEventListener("click", async () => {
    const settings = readSettingsFromInputs(doc);
    setStatus(status, "");
    button.disabled = true;

    try {
      const store = await connect(settings);
      const result = await pick({
        store,
        title: t("picker.defaultTitle"),
        initialPath: input.value,
      });

      if (result) {
        const storedPath = normalizeStoredNotebookName(result.path);
        setPref("notebookName", storedPath);
        input.value = storedPath;
      }
      setStatus(status, "");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(status, t("status.readFailedShort"), {
        color: "red",
        title: `${t("status.readFailed")}${message}`,
      });
      void logWarn(`Notebook picker failed: ${message}`);
    } finally {
      button.disabled = false;
      updateLocationVisibility(doc);
    }
  });
}

function bindLocationControls(doc: Document): void {
  const modeControls: Array<[string, "ask" | "default"]> = [
    [`zotero-prefpane-${config.addonRef}-modeAsk`, "ask"],
    [`zotero-prefpane-${config.addonRef}-modeDefault`, "default"],
  ];

  for (const [id, value] of modeControls) {
    const control = doc.getElementById(id) as any;
    if (!control) continue;
    if (control.getAttribute?.("data-bound") === "1") continue;
    control.setAttribute?.("data-bound", "1");
    const refresh = () => {
      setPref("exportLocationMode", value);
      syncLocationCheckboxes(doc);
      updateLocationVisibility(doc);
    };
    control.addEventListener("command", refresh);
    control.addEventListener("change", refresh);
  }

  const sourceGroup = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-defaultLocationSourceGroup`,
  ) as any;
  const sourceFixed = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-sourceFixed`,
  ) as any;
  const sourceCollections = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-sourceCollections`,
  ) as any;

  for (const control of [sourceGroup, sourceFixed, sourceCollections]) {
    if (!control) continue;
    if (control.getAttribute?.("data-bound") === "1") continue;
    control.setAttribute?.("data-bound", "1");
    const refresh = () =>
      setTimeout(() => {
        if (sourceGroup?.value) {
          setPref("defaultLocationSource", String(sourceGroup.value));
        }
        syncLocationCheckboxes(doc);
        updateLocationVisibility(doc);
      }, 0);
    control.addEventListener("command", refresh);
    control.addEventListener("change", refresh);
  }

  syncLocationCheckboxes(doc);
}

function syncLocationCheckboxes(doc: Document): void {
  const { exportLocationMode: mode, defaultLocationSource: source } =
    getSettings();

  const setChecked = (id: string, checked: boolean) => {
    const element = doc.getElementById(id) as any;
    if (element) element.checked = checked;
  };

  setChecked(`zotero-prefpane-${config.addonRef}-modeAsk`, mode === "ask");
  setChecked(
    `zotero-prefpane-${config.addonRef}-modeDefault`,
    mode === "default",
  );

  const sourceGroup = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-defaultLocationSourceGroup`,
  ) as any;
  if (sourceGroup) {
    sourceGroup.value = source;
  }
}

function updateLocationVisibility(doc: Document): void {
  const { exportLocationMode: mode, defaultLocationSource: source } =
    getSettings();

  const defaultLocationBox = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-defaultLocationBox`,
  ) as any;
  const defaultNotebookBox = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-defaultNotebookBox`,
  ) as any;
  const collectionsHelp = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-collectionsHelp`,
  ) as any;
  const sourceGroup = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-defaultLocationSourceGroup`,
  ) as any;
  const notebookInput = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-notebookName`,
  ) as HTMLInputElement | null;
  const notebookButton = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-chooseNotebook`,
  ) as HTMLButtonElement | null;

  const modeAsk = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-modeAsk`,
  ) as any;
  const modeDefault = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-modeDefault`,
  ) as any;
  const sourceFixed = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-sourceFixed`,
  ) as any;
  const sourceCollections = doc.getElementById(
    `zotero-prefpane-${config.addonRef}-sourceCollections`,
  ) as any;

  const useDefault = mode === "default";
  const follow = source === "collections";
  const notebookEnabled = useDefault && !follow;

  if (defaultLocationBox) {
    defaultLocationBox.style.opacity = useDefault ? "1" : "0.55";
  }
  if (sourceGroup) {
    sourceGroup.disabled = !useDefault;
  }
  if (defaultNotebookBox) {
    defaultNotebookBox.style.opacity = notebookEnabled ? "1" : "0.55";
  }
  if (notebookInput) notebookInput.disabled = !notebookEnabled;
  if (notebookButton) notebookButton.disabled = !notebookEnabled;
  if (collectionsHelp) {
    collectionsHelp.style.opacity = useDefault && follow ? "1" : "0.55";
  }

  const setRadioLook = (element: any, selected: boolean) => {
    if (!element) return;
    element.style.color = selected ? "" : "gray";
    element.style.opacity = selected ? "1" : "0.6";
  };
  setRadioLook(modeAsk, mode === "ask");
  setRadioLook(modeDefault, mode === "default");
  setRadioLook(sourceFixed, source === "fixed");
  setRadioLook(sourceCollections, source === "collections");
}

import { config } from "../package.json";
import { t } from "./modules/i18n";
import { handleAnnotationContextMenu } from "./modules/annotationContextMenu";
import { pickNotebook } from "./modules/notebookPicker";
import { registerPrefsScripts } from "./modules/preferenceScript";
import { getSettings } from "./modules/settings";
import { syncZoteroItemsAsDocument } from "./modules/sync";
import {
  ResolvedTarget,
  connectJoplin,
  getSelectedCollectionIDs,
  normalizeStoredNotebookName,
  resolveExportTarget,
} from "./modules/target";
import { JoplinStore } from "./modules/types";
import { logDebug, logInfo, logWarn } from "./utils/logger";
import { clearPref, getPref, setPref } from "./utils/prefs";

const MENU_ID = `${config.addonRef}-itemmenu-sync-to-joplin`;
const TOOLS_MENU_ID = `${config.addonRef}-toolsmenu`;
const MENU_ICON = `chrome://${config.addonRef}/content/icons/menu.png`;
const OBSOLETE_AI_PREFS = [
  "aiEnabled",
  "aiProvider",
  "aiApiBaseUrl",
  "aiApiKey",
  "aiModel",
  "aiTemperature",
  "aiMaxTokens",
  "aiExtraHeaders",
  "aiRequestTimeoutMs",
  "aiMaxRetries",
  "aiOutputLanguage",
  "aiPdfSummaryEnabled",
  "aiPdfSummaryPrompt",
  "aiNotesSummaryEnabled",
  "aiNotesSummaryPrompt",
  "aiOrganizeEnabled",
  "aiOrganizePrompt",
  "aiOrganizeMode",
  "aiChunkSizeChars",
  "aiMaxPdfChars",
  "aiMaxNotesChars",
  "aiCacheEnabled",
  "aiAnnotationContextEnabled",
  "aiAnnotationContextChars",
];
let menuRegistered = false;
let readerMenuRegistered = false;

async function onStartup(): Promise<void> {
  try {
    await Promise.all([
      Zotero.initializationPromise,
      Zotero.unlockPromise,
      Zotero.uiReadyPromise,
    ]);

    // Clean up preferences and cache left by earlier versions.
    try {
      clearPref("noteMap");
      clearPref("exportStructure");
      clearPref("language");
      for (const pref of OBSOLETE_AI_PREFS) {
        clearPref(pref);
      }
    } catch {
      // Ignore.
    }

    try {
      const dataDir = (Zotero as any).DataDirectory?.dir;
      if (dataDir) {
        await (Zotero.File as any)?.removeIfExists?.(
          `${dataDir}/zotero-joplin-ai-cache.json`,
        );
      }
    } catch {
      // Ignore.
    }

    // The Zotero root is represented by an empty value so the settings input
    // can show it as the default placeholder.
    try {
      const current = String(getPref("notebookName") || "");
      const normalized = normalizeStoredNotebookName(current);
      if (normalized !== current) {
        setPref("notebookName", normalized);
      }
    } catch {
      // Ignore.
    }

    try {
      Zotero.PreferencePanes.register({
        pluginID: config.addonID,
        src: `${rootURI}content/preferences.xhtml`,
        label: config.addonName,
        image: `chrome://${config.addonRef}/content/icons/favicon.png`,
      });
    } catch (error) {
      await logDebug("PreferencePanes.register failed", error);
    }

    await Promise.all(
      Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
    );

    if (!readerMenuRegistered) {
      try {
        const reader = Zotero.Reader as any;
        if (reader?.registerEventListener) {
          reader.registerEventListener(
            "createAnnotationContextMenu",
            handleAnnotationContextMenu,
            config.addonID,
          );
          readerMenuRegistered = true;
          await logDebug("Reader annotation context menu registered");
        }
      } catch (error) {
        await logDebug(
          "Reader annotation context menu registration failed",
          error,
        );
      }
    }

    addon.data.initialized = true;
    await logDebug("Plugin startup complete");
  } catch (error) {
    await logDebug("onStartup failed", error);
    throw error;
  }
}

async function onMainWindowLoad(_win: _ZoteroTypes.MainWindow): Promise<void> {
  if (menuRegistered) return;

  const itemMenus = [
    {
      menuType: "menuitem" as const,
      icon: MENU_ICON,
      darkIcon: MENU_ICON,
      onShowing: (_event: Event, context: any) => {
        context.menuElem?.setAttribute("label", t("menu.export"));
        context.setIcon?.(MENU_ICON, MENU_ICON);
      },
      onCommand: (event: Event, context: any) =>
        addon.hooks.onExportContent(event, context),
    },
  ];

  try {
    Zotero.MenuManager.registerMenu({
      menuID: MENU_ID,
      pluginID: config.addonID,
      target: "main/library/item",
      menus: itemMenus,
    });
    menuRegistered = true;
    await logDebug("Item context menu registered");
  } catch (error) {
    await logDebug("Item menu registration failed", error);
  }

  // Also expose the commands under Tools, which is useful when the item
  // context menu is unavailable (e.g. a different Zotero layout).
  try {
    Zotero.MenuManager.registerMenu({
      menuID: TOOLS_MENU_ID,
      pluginID: config.addonID,
      target: "main/menubar/tools",
      menus: itemMenus,
    });
    await logDebug("Tools menu registered");
  } catch (error) {
    await logDebug("Tools menu registration failed", error);
  }
}

async function onMainWindowUnload(_win: Window): Promise<void> {
  // MenuManager cleans up plugin menus on shutdown. Nothing per-window to do.
}

function onShutdown(): void {
  try {
    (Zotero.MenuManager as any).unregisterMenu?.(MENU_ID);
  } catch {
    // Older versions clean up by pluginID automatically.
  }
  if (readerMenuRegistered) {
    try {
      (Zotero.Reader as any)?.unregisterEventListener?.(
        "createAnnotationContextMenu",
        handleAnnotationContextMenu,
      );
    } catch {
      // Older versions clean up by pluginID automatically.
    }
    readerMenuRegistered = false;
  }
  menuRegistered = false;
  ztoolkit.unregisterAll();
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[config.addonInstance];
}

/**
 * Export the items the menu was opened for. Zotero 11 can have several main
 * windows and library tabs, so the selection is taken from the menu's own
 * window, before anything is awaited.
 */
async function onExportContent(event?: Event, context?: any): Promise<void> {
  const win = ((event?.target as Element | null)?.ownerDocument?.defaultView ??
    Zotero.getMainWindow()) as _ZoteroTypes.MainWindow | null;
  if (!win) return;

  const selected: Zotero.Item[] = (
    context?.items ??
    win.ZoteroPane?.getSelectedItems() ??
    []
  ).filter(Boolean);
  const selectedCollectionIDs = getSelectedCollectionIDs(win);
  if (!selected.length) {
    new ztoolkit.ProgressWindow(config.addonName)
      .createLine({
        text: t("progress.selectItem"),
        type: "fail",
        progress: 100,
      })
      .show();
    return;
  }

  const settings = getSettings();
  await logInfo(
    `Export requested: selected=${selected.length} mode=${settings.exportLocationMode}`,
  );
  if (!settings.joplinToken) {
    new ztoolkit.ProgressWindow(config.addonName)
      .createLine({
        text: t("error.noToken"),
        type: "fail",
        progress: 100,
      })
      .show();
    return;
  }

  let store: JoplinStore;
  let target: ResolvedTarget | null;

  try {
    store = await connectJoplin(settings);
    target = await resolveExportTarget({
      store,
      settings,
      selectedCollectionIDs,
      pickerTitle: t("picker.exportTitle"),
      pickNotebook,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : String(error || t("error.unknown"));
    new ztoolkit.ProgressWindow(config.addonName)
      .createLine({
        text: `${t("error.target")}${message}`,
        type: "fail",
        progress: 100,
      })
      .show();
    return;
  }

  if (!target) return;
  await logInfo(`Export target: ${target.path}`);

  const progressWindow = new ztoolkit.ProgressWindow(config.addonName, {
    closeOnClick: false,
    closeTime: -1,
  })
    .createLine({
      text: t("progress.preparing"),
      type: "default",
      progress: 0,
    })
    .show();

  try {
    const summary = await syncZoteroItemsAsDocument(selected, target.folderId, {
      store,
      settings,
      onProgress: (message, progress) => {
        progressWindow.changeLine({ text: message, progress });
      },
    });

    let text = t("summary.done", {
      created: summary.created,
      updated: summary.updated,
    });
    if (summary.skipped) {
      text += t("summary.skipped", {
        skipped: summary.skipped,
      });
    }
    if (summary.failed) {
      text += t("summary.failed", {
        failed: summary.failed,
      });
    }
    const noticeCount = summary.errors.length;
    if (noticeCount) {
      text += `\n${t("summary.seeLog", {
        count: noticeCount,
      })}`;
    }

    progressWindow.changeLine({
      text,
      type: summary.failed ? "fail" : "success",
      progress: 100,
    });
    await logInfo(
      `Export finished: created=${summary.created} updated=${summary.updated} skipped=${summary.skipped} failed=${summary.failed} notices=${noticeCount}`,
    );
    progressWindow.startCloseTimer(noticeCount ? 12000 : 5000);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : String(error || t("error.unknown"));
    await logWarn(`Export failed: ${message}`);
    progressWindow.changeLine({
      text: `${t("error.exportFailed")}${message}`,
      type: "fail",
      progress: 100,
    });
    progressWindow.startCloseTimer(10000);
  }
}

async function onPrefsEvent(
  type: string,
  data: { [key: string]: any },
): Promise<void> {
  if (type === "load") {
    await registerPrefsScripts(data.window);
  }
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
  onExportContent,
};

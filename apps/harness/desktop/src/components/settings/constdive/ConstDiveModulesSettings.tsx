import { Switch, toast } from "@const/ui";
import { Trash2, Upload } from "lucide-react";
import type {
  ConstDiveConfig,
  NotchTabId,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsRow,
  SettingsSection,
  settingsButton,
} from "../settings-controls";

const MODULE_ROWS: ReadonlyArray<{
  id: NotchTabId;
  labelKey: string;
}> = [
  { id: "chat", labelKey: "constDive.tabChat" },
  { id: "usage", labelKey: "constDive.tabUsage" },
  { id: "controls", labelKey: "constDive.tabControls" },
  { id: "media", labelKey: "constDive.tabMedia" },
  { id: "system", labelKey: "constDive.tabSystem" },
  { id: "timer", labelKey: "constDive.tabTimer" },
  { id: "notes", labelKey: "constDive.tabNotes" },
  { id: "clipboard", labelKey: "constDive.tabClipboard" },
  { id: "shelf", labelKey: "constDive.tabShelf" },
  { id: "calendar", labelKey: "constDive.tabCalendar" },
];

export function ConstDiveModulesSettings({
  config,
  onUpdate,
}: {
  config: ConstDiveConfig;
  onUpdate: (patch: Partial<ConstDiveConfig>) => Promise<void>;
}) {
  const { t } = useTranslation();

  const handleImportIcs = async () => {
    const res = await window.electron?.constdive?.importIcs?.();
    if (res && res.imported > 0) {
      toast.success(
        t("constDive.importedEventsToast").replace(
          "{count}",
          String(res.imported),
        ),
      );
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <SettingsSection title={t("constDive.modulesSectionTitle")}>
        {MODULE_ROWS.map((row) => (
          <SettingsRow
            key={row.id}
            label={t(row.labelKey as any)}
            htmlFor={`constdive-module-${row.id}`}
          >
            <Switch
              id={`constdive-module-${row.id}`}
              checked={config.tabs[row.id] !== false}
              onCheckedChange={(checked) =>
                void onUpdate({
                  tabs: {
                    ...config.tabs,
                    [row.id]: checked,
                  },
                })
              }
            />
          </SettingsRow>
        ))}
      </SettingsSection>

      <SettingsSection title={t("constDive.dataUtilitiesTitle")}>
        <SettingsRow label={t("constDive.importIcsButton")}>
          <button
            type="button"
            onClick={() => void handleImportIcs()}
            className={settingsButton}
          >
            <Upload className="size-3.5" />
            <span>{t("constDive.importIcsButton")}</span>
          </button>
        </SettingsRow>

        <SettingsRow label={t("constDive.clearClipboardButton")}>
          <button
            type="button"
            onClick={() => void window.electron?.constdive?.clearClipboard?.()}
            className={settingsButton}
          >
            <Trash2 className="size-3.5" />
            <span>{t("common.clear")}</span>
          </button>
        </SettingsRow>

        <SettingsRow label={t("constDive.clearShelfButton")}>
          <button
            type="button"
            onClick={() => void window.electron?.constdive?.clearShelf?.()}
            className={settingsButton}
          >
            <Trash2 className="size-3.5" />
            <span>{t("common.clear")}</span>
          </button>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

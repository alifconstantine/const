import { useCallback, useEffect, useState } from "react";
import { LogIn, LogOut, ShieldCheck, User } from "lucide-react";
import type { OptionalAccountSnapshot } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsRow,
  SettingsSection,
  settingsButton,
  settingsPrimaryButton,
} from "../settings-controls";

export function ConstDiveAccountSettings() {
  const { t } = useTranslation();
  const [account, setAccount] = useState<OptionalAccountSnapshot>({
    status: "unauthenticated",
    user: null,
    encryptionAvailable: false,
  });
  const [busy, setBusy] = useState(false);

  const loadAccount = useCallback(async () => {
    const snap = await window.electron?.constdive?.getAccount?.();
    if (snap) setAccount(snap);
  }, []);

  useEffect(() => {
    void loadAccount();
    const off = window.electron?.constdive?.onAccountUpdated?.((snap) => {
      if (snap) setAccount(snap);
    });
    return () => {
      off?.();
    };
  }, [loadAccount]);

  const handleSignIn = async () => {
    setBusy(true);
    try {
      await window.electron?.constdive?.signInAccount?.();
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      const next = await window.electron?.constdive?.signOutAccount?.();
      if (next) setAccount(next);
    } finally {
      setBusy(false);
    }
  };

  const isSignedIn = account.status === "authenticated" && account.user;

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-neutral-900 dark:text-white">
          {t("constDive.accountTitle")}
        </h3>
        <span className="rounded-full bg-black/5 px-2 py-0.5 text-[10.5px] font-medium text-neutral-500 dark:bg-[#2b2b2b] dark:text-[#969696]">
          {t("constDive.accountOptionalBadge")}
        </span>
      </div>
      <p className="text-xs leading-relaxed text-neutral-500 dark:text-[#969696]">
        {t("constDive.accountDesc")}
      </p>

      <SettingsSection>
        {isSignedIn ? (
          <SettingsRow
            label={account.user!.name}
            hint={account.user!.email || t("constDive.accountSignedInAs")}
          >
            <div className="flex items-center gap-3">
              <div className="size-8 rounded-full bg-black/5 dark:bg-[#2b2b2b] flex items-center justify-center overflow-hidden">
                {account.user!.image ? (
                  <img
                    src={account.user!.image}
                    alt={account.user!.name}
                    className="size-full object-cover"
                  />
                ) : (
                  <User className="size-4 text-neutral-500 dark:text-[#969696]" />
                )}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignOut()}
                className={settingsButton}
              >
                <LogOut className="size-3.5" />
                <span>{t("constDive.accountSignOut")}</span>
              </button>
            </div>
          </SettingsRow>
        ) : (
          <SettingsRow
            label={t("constDive.accountTitle")}
            hint={`${t("constDive.accountLocalModeHint")} ${account.encryptionAvailable ? "OS Vault" : "Local"}`}
          >
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="size-4 text-emerald-500" />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignIn()}
                className={settingsPrimaryButton}
              >
                <LogIn className="size-3.5" />
                <span>{t("constDive.accountSignIn")}</span>
              </button>
            </div>
          </SettingsRow>
        )}
      </SettingsSection>
    </div>
  );
}

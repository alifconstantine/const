import { useEffect, useRef, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  Bluetooth,
  Check,
  ChevronDown,
  Coffee,
  ExternalLink,
  Headphones,
  Mic,
  MicOff,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  BluetoothDeviceState,
  ConstDiveControlAction,
  SystemControlsState,
  WifiState,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function sendControl(
  action: ConstDiveControlAction,
  value?: number,
  target?: string,
) {
  void window.electron?.constdive?.controlCommand?.(action, value, target);
}

function ScrubberBar({
  value,
  muted,
  dark,
  ariaLabel,
  onChange,
}: {
  value: number;
  muted?: boolean;
  dark: boolean;
  ariaLabel: string;
  onChange: (nextValue: number, commit: boolean) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const computePct = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return value;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    return Math.max(0, Math.min(100, Math.round(raw)));
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingRef.current = true;
        onChange(computePct(e.clientX), false);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        onChange(computePct(e.clientX), false);
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        onChange(computePct(e.clientX), true);
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(Math.min(100, value + 5), true);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(Math.max(0, value - 5), true);
        } else if (e.key === "Home") {
          e.preventDefault();
          onChange(0, true);
        } else if (e.key === "End") {
          e.preventDefault();
          onChange(100, true);
        }
      }}
      className={`relative h-6 rounded-xl overflow-hidden cursor-pointer select-none outline-none ${
        dark ? "bg-[#2b2b2b]" : "bg-[#e9e9ec]"
      }`}
    >
      <div
        className={`h-full transition-[width] duration-75 ${
          muted
            ? dark
              ? "bg-[#525252]"
              : "bg-[#a3a3a3]"
            : "bg-[#0066ff]"
        }`}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

export function ControlsTab({
  controls,
  wifi,
  bluetoothDevices,
  dark,
}: {
  controls: SystemControlsState;
  wifi: WifiState;
  bluetoothDevices: BluetoothDeviceState[];
  dark: boolean;
}) {
  const { t } = useTranslation();
  const [showOutputs, setShowOutputs] = useState(false);

  const [localVolume, setLocalVolume] = useState(controls.volumePercent);
  const [localBrightness, setLocalBrightness] = useState(
    controls.brightnessPercent ?? 0,
  );
  const volDraggingRef = useRef(false);
  const brightDraggingRef = useRef(false);
  const lastVolSentRef = useRef(0);
  const lastBrightSentRef = useRef(0);

  useEffect(() => {
    sendControl("refresh_controls");
  }, []);

  useEffect(() => {
    if (!volDraggingRef.current) {
      setLocalVolume(controls.volumePercent);
    }
  }, [controls.volumePercent]);

  useEffect(() => {
    if (!brightDraggingRef.current && controls.brightnessPercent !== undefined) {
      setLocalBrightness(controls.brightnessPercent);
    }
  }, [controls.brightnessPercent]);

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const connectedBt = bluetoothDevices.find((d) => d.connected);
  const wifiOn = controls.wifiEnabled ?? wifi.connected;
  const btOn = controls.bluetoothEnabled ?? Boolean(connectedBt);

  const defaultOutput =
    controls.outputDevices.find((d) => d.isDefault) || controls.outputDevices[0];

  const visibleToggles: Array<{
    key: string;
    active: boolean;
    label: string;
    subtitle: string;
    icon: typeof Wifi;
    onClick: () => void;
    onSettings?: () => void;
  }> = [];

  if (controls.wifiAvailable) {
    visibleToggles.push({
      key: "wifi",
      active: Boolean(wifiOn),
      label: t("constDive.wifiLabel"),
      subtitle:
        wifi.connected && wifi.ssid
          ? wifi.ssid
          : wifiOn
            ? t("constDive.stateOn")
            : t("constDive.stateOff"),
      icon: wifiOn ? Wifi : WifiOff,
      onClick: () => sendControl("toggle_wifi"),
      onSettings: () =>
        void window.electron?.constdive?.openOsSettings?.("wifi"),
    });
  }

  if (controls.bluetoothAvailable) {
    visibleToggles.push({
      key: "bluetooth",
      active: Boolean(btOn),
      label: t("constDive.bluetoothLabel"),
      subtitle: connectedBt
        ? connectedBt.batteryPercent !== undefined
          ? `${connectedBt.name} · ${connectedBt.batteryPercent}%`
          : connectedBt.name
        : btOn
          ? t("constDive.stateOn")
          : t("constDive.stateOff"),
      icon: Bluetooth,
      onClick: () => sendControl("toggle_bluetooth"),
      onSettings: () =>
        void window.electron?.constdive?.openOsSettings?.("bluetooth"),
    });
  }

  if (controls.micMuteSupported) {
    visibleToggles.push({
      key: "mic",
      active: !controls.micMuted,
      label: t("constDive.microphoneLabel"),
      subtitle: controls.micMuted
        ? t("constDive.mutedLabel")
        : t("constDive.micActiveShort"),
      icon: controls.micMuted ? MicOff : Mic,
      onClick: () => sendControl("toggle_mic_mute"),
    });
  }

  visibleToggles.push({
    key: "keep_awake",
    active: controls.keepAwake,
    label: t("constDive.keepAwakeLabel"),
    subtitle: controls.keepAwake
      ? t("constDive.stateOn")
      : t("constDive.stateOff"),
    icon: Coffee,
    onClick: () => sendControl("toggle_keep_awake"),
  });

  const gridColsClass =
    visibleToggles.length === 1
      ? "grid-cols-1"
      : visibleToggles.length === 2
        ? "grid-cols-2"
        : visibleToggles.length === 3
          ? "grid-cols-3"
          : "grid-cols-4";

  const VolumeIcon =
    controls.muted || localVolume === 0
      ? VolumeX
      : localVolume < 45
        ? Volume1
        : Volume2;

  const handleVolumeChange = (nextPct: number, commit: boolean) => {
    volDraggingRef.current = !commit;
    setLocalVolume(nextPct);
    const now = performance.now();
    if (commit || now - lastVolSentRef.current >= 35) {
      lastVolSentRef.current = now;
      sendControl("set_volume", nextPct);
    }
  };

  const handleBrightnessChange = (nextPct: number, commit: boolean) => {
    brightDraggingRef.current = !commit;
    setLocalBrightness(nextPct);
    const now = performance.now();
    if (commit || now - lastBrightSentRef.current >= 35) {
      lastBrightSentRef.current = now;
      sendControl("set_brightness", nextPct);
    }
  };

  return (
    <div className="h-full flex flex-col gap-2.5">
      {/* Quick Hardware Toggles (only detected adapters render) */}
      <div className={`grid ${gridColsClass} gap-2 shrink-0`}>
        {visibleToggles.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.key}
              className={`rounded-2xl p-2.5 flex flex-col justify-between gap-2 transition-colors ${cardBg}`}
            >
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={item.onClick}
                  className={`size-8 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${
                    item.active
                      ? "bg-[#0066ff] text-white"
                      : dark
                        ? "bg-[#2b2b2b] text-[#969696] hover:text-white"
                        : "bg-[#e9e9ec] text-[#737373] hover:text-[#161616]"
                  }`}
                >
                  <Icon className="size-4" />
                </button>
                {item.onSettings && (
                  <button
                    type="button"
                    onClick={item.onSettings}
                    aria-label={item.label}
                    className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${
                      dark
                        ? "text-[#969696] hover:bg-[#2b2b2b] hover:text-white"
                        : "text-[#737373] hover:bg-[#e5e5e8] hover:text-[#161616]"
                    }`}
                  >
                    <ExternalLink className="size-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={item.onClick}
                className="text-left cursor-pointer outline-none min-w-0"
              >
                <div className={`text-xs font-medium truncate ${textPrimary}`}>
                  {item.label}
                </div>
                <div className={`text-[11px] truncate ${textMuted}`}>
                  {item.subtitle}
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {/* Adaptive Sliders */}
      <div className="flex-1 min-h-0 flex flex-col gap-2">
        {controls.volumeSupported && (
          <div className={`rounded-2xl ${cardBg} p-3 flex flex-col gap-2 shrink-0`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => sendControl("toggle_mute")}
                  aria-label={t("constDive.mutedLabel")}
                  className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
                >
                  <VolumeIcon
                    className={`size-3.5 ${
                      controls.muted ? textMuted : "text-[#0066ff]"
                    }`}
                  />
                </button>
                <span className={`text-xs font-medium ${textPrimary}`}>
                  {t("constDive.volumeLabel")}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0 min-w-0">
                {controls.outputDevices.length > 1 && defaultOutput && (
                  <button
                    type="button"
                    onClick={() => setShowOutputs((v) => !v)}
                    className={`h-6 px-2 rounded-lg text-[11px] inline-flex items-center gap-1 max-w-[180px] transition-colors cursor-pointer outline-none ${chipBg}`}
                    title={defaultOutput.name}
                  >
                    <Headphones className="size-3 shrink-0" />
                    <span className="truncate">{defaultOutput.name}</span>
                    <ChevronDown
                      className={`size-3 shrink-0 transition-transform ${
                        showOutputs ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
                <span className={`text-xs font-medium tabular-nums w-9 text-right ${textMuted}`}>
                  {controls.muted
                    ? t("constDive.mutedLabel")
                    : `${localVolume}%`}
                </span>
              </div>
            </div>

            <ScrubberBar
              value={localVolume}
              muted={controls.muted}
              dark={dark}
              ariaLabel={t("constDive.volumeLabel")}
              onChange={handleVolumeChange}
            />

            {showOutputs && controls.outputDevices.length > 1 && (
              <ScrollArea className="h-20 w-full pr-2">
                <div className="flex flex-col gap-1 pt-1">
                  {controls.outputDevices.map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      onClick={() => {
                        sendControl("set_audio_output", undefined, dev.id);
                        setShowOutputs(false);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-xl text-[11px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none ${
                        dev.isDefault
                          ? "bg-[#0066ff]/15 text-[#0066ff] font-medium"
                          : dark
                            ? "hover:bg-[#2b2b2b] text-[#d4d4d4]"
                            : "hover:bg-[#e9e9ec] text-[#161616]"
                      }`}
                    >
                      <span className="truncate">{dev.name}</span>
                      {dev.isDefault && <Check className="size-3 shrink-0" />}
                    </button>
                  ))}
                </div>
              </ScrollArea>
            )}
          </div>
        )}

        {controls.brightnessSupported && (
          <div className={`rounded-2xl ${cardBg} p-3 flex flex-col gap-2 shrink-0`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`size-6 rounded-lg inline-flex items-center justify-center ${
                    dark ? "bg-[#2b2b2b]" : "bg-[#f1f1f3]"
                  }`}
                >
                  <Sun className="size-3.5 text-[#0066ff]" />
                </span>
                <span className={`text-xs font-medium ${textPrimary}`}>
                  {t("constDive.brightnessLabel")}
                </span>
              </div>
              <span className={`text-xs font-medium tabular-nums ${textMuted}`}>
                {localBrightness}%
              </span>
            </div>

            <ScrubberBar
              value={localBrightness}
              dark={dark}
              ariaLabel={t("constDive.brightnessLabel")}
              onChange={handleBrightnessChange}
            />
          </div>
        )}
      </div>
    </div>
  );
}

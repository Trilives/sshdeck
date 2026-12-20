import { useCallback, useEffect, useRef, useState } from "react";
import { api, type UpdateInfo } from "../api";
import type { AppSettings, UpdateChannel, UpdateState } from "../types";

const week = 7 * 24 * 60 * 60 * 1000;
const storageKey = "sshdeck.updates";
type History = {
  checkedAt: number;
  installed: string;
  stable?: UpdateInfo;
  preview?: UpdateInfo;
};

function readHistory(installed: string): History {
  const history: History = { installed, checkedAt: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Number.isFinite(saved?.checkedAt) && saved.checkedAt > 0) history.checkedAt = saved.checkedAt;
    // Never display a result that the updater compared against an older installation.
    if (saved?.installed === installed) {
      for (const channel of ["stable", "preview"] as const) {
        const info = saved[channel];
        if (typeof info?.version === "string" && info.version && info.version !== installed) {
          history[channel] = { version: info.version, notes: typeof info.notes === "string" ? info.notes : "" };
        }
      }
    }
  } catch {
    // Bad or unavailable storage should not prevent checking in this session.
  }
  return history;
}

function persist(history: History) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(history));
  } catch {
    // Keep the in-memory schedule when storage is unavailable.
  }
}

export function useUpdates(appVersion: string, settings: AppSettings | null) {
  const [update, setUpdate] = useState<UpdateState>({ status: "idle" });
  const history = useRef<History>();
  const active = useRef<UpdateChannel>();
  const autoInstall = useRef(false);
  const pending = useRef(new Map<UpdateChannel, "startup" | "weekly" | "manual">());
  const channel = settings?.updateChannel;
  autoInstall.current = !!settings?.autoUpdate;

  const installUpdate = useCallback(async (target: UpdateChannel, version: string) => {
    setUpdate({ status: "downloading", version });
    try {
      await api.installUpdate(target);
      setUpdate({ status: "restarting", version });
    } catch (err) {
      setUpdate({ status: "error", error: String(err) });
    }
  }, []);

  const check = useCallback(async (target: UpdateChannel, mode: "startup" | "weekly" | "manual") => {
    const record = history.current;
    if (!record) return;
    const running = pending.current.has(target);
    if (running && mode !== "manual") return;
    pending.current.set(target, mode);
    if (mode === "manual") setUpdate({ status: "checking" });
    if (running) return;
    // Record the attempt before the request, including offline attempts. A manual
    // check bypasses the interval and starts another seven-day window.
    record.checkedAt = Date.now();
    persist(record);
    try {
      const found = await api.checkUpdate(target);
      record[target] = found ?? undefined;
      persist(record);
      if (active.current !== target) return;
      const requested = pending.current.get(target);
      if (!found) {
        setUpdate({ status: requested === "manual" ? "uptodate" : "idle" });
      } else if (requested === "startup" && autoInstall.current) {
        // Preserve opt-in startup installs. Never restart during a live session.
        await installUpdate(target, found.version);
      } else {
        setUpdate({ status: "available", ...found });
      }
    } catch (err) {
      if (pending.current.get(target) === "manual" && active.current === target) {
        setUpdate({ status: "error", error: String(err) });
      }
    } finally {
      pending.current.delete(target);
    }
  }, [installUpdate]);

  useEffect(() => {
    if (!channel || !appVersion) return;
    const startup = !history.current;
    const record = history.current ??= readHistory(appVersion);
    active.current = channel;
    const cached = record[channel];
    setUpdate(cached ? { status: "available", ...cached } : { status: "idle" });

    let timer: number;
    const schedule = (initial = false) => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - record.checkedAt;
      if (!record.checkedAt || elapsed >= week || elapsed < 0) {
        void check(channel, initial ? "startup" : "weekly");
      }
      timer = window.setTimeout(wake, Math.max(1000, record.checkedAt + week - Date.now()));
    };
    const wake = () => schedule();
    schedule(startup);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      active.current = undefined;
    };
  }, [appVersion, channel, check]);

  return {
    update,
    checkForUpdate: () => channel && check(channel, "manual"),
    installUpdate: () => channel && update.version && installUpdate(channel, update.version),
  };
}

import { ProfilePicker, type Profile } from "./ProfilePicker";
import { SettingToggle } from "./SettingToggle";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cloud, CheckCircle2, FolderOpen, History, LockKeyhole, RefreshCw, Settings2, X } from "lucide-react";
import { HostPicker } from "../files/HostPicker";
import { RemoteDirectoryPicker } from "../files/RemoteDirectoryPicker";
import type { Host, Language } from "../types";
import { Button } from "./ui/button";
import { Card, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { ModalOverlay } from "./ui/ModalOverlay";

type Target = { hostId: string; name: string; root: string };
type Status = {
  target: Target | null;
  enabled: boolean;
  profiles: Profile[];
  server: Host | null;
  active: string | null;
  busy: boolean;
  error: string;
  lastSync: number;
  head: number;
  dirty: boolean;
};
type Report = {
  batch?: Report[];
  name: string;
  source: "local" | "remote" | "current";
  local: string;
  head: number;
  device: string;
  modified: number;
  hosts: number;
  forwards: number;
  versions: { number: number; uploaded: number }[];
};
type Props = { lang: Language; hosts: Host[]; onSynced: () => Promise<void> };
const initial: Target = { hostId: "", name: "", root: "~/.sshdeck" };
const date = (ms: number, lang: Language) =>
  ms ? new Date(ms).toLocaleString(lang, { dateStyle: "short", timeStyle: "medium", hour12: false }) : "—";
const muted = "text-xs leading-5 text-slate-500 dark:text-slate-400";
const panel =
  "rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70";
const small = "h-8 px-3 text-xs";
const copy = (lang: Language) => (zh: string, en: string) => (lang === "zh-CN" ? zh : en);

export function CloudSync({ lang, hosts, onSynced }: Props) {
  const l = copy(lang);
  const [status, setStatus] = useState<Status>();
  const [open, setOpen] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function update() {
    try {
      setStatus(await invoke<Status>("cloud_status"));
    } catch (err) {
      setError(String(err));
    }
  }
  useEffect(() => {
    void update();
    const timer = window.setInterval(update, 1500);
    return () => window.clearInterval(timer);
  }, []);
  async function toggle(enabled: boolean) {
    if (enabled) {
      setEnrolling(true);
      return;
    }
    setPending(true);
    setError("");
    try {
      await invoke("cloud_disable");
      await update();
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(false);
    }
  }
  const [switching, setSwitching] = useState("");
  const [switchError, setSwitchError] = useState("");
  const selected = status?.profiles.filter((p) => p.remote) ?? [];
  async function choose(name: string, disconnect = false) {
    const running = hosts.some((h) => h.forwards.some((f) => f.status === "running"));
    if (!disconnect && running) {
      setSwitching(name);
      return;
    }
    setSwitching("");
    setSwitchError("");
    setPending(true);
    try {
      await invoke("cloud_switch", { name, disconnect });
      await onSynced();
      await update();
    } catch (e) {
      if (!disconnect && String(e).includes("Disconnect forwards")) setSwitching(name);
      else setSwitchError(String(e));
    } finally {
      setPending(false);
    }
  }
  const host = status?.server ?? hosts.find((h) => h.id === status?.target?.hostId);
  const ready = !!(host && status?.target);
  const summary = ready
    ? [
        host.name || host.sshHost,
        selected.length
          ? l("已关联 " + selected.length + " 套配置", selected.length + " linked profiles")
          : l("请在「当前配置」中上传或添加云端配置", "Upload or add a profile under Current profile"),
      ].join(" · ")
    : l("配置服务器后，可在「当前配置」中关联云端。", "Choose a server, then link a profile below.");
  const hint = error || (status?.enabled ? status.error : "");
  return (
    <div>
      <SettingToggle
        label={l("云同步", "Cloud sync")}
        checked={!!status?.enabled}
        disabled={!status || pending || status.busy || ((!ready || !selected.length) && !status.enabled)}
        description={summary}
        onChange={toggle}
        actions={
          <>
            <Button
              variant="secondary"
              className={small}
              disabled={!status || pending}
              onClick={() => {
                setError("");
                setOpen(true);
              }}
            >
              {status?.enabled ? <Cloud size={14} /> : <Settings2 size={14} />}
              {status?.enabled ? l("管理", "Manage") : l("配置", "Configure")}
            </Button>
            {hint ? (
              <button
                title={hint}
                aria-label={l("云同步暂不可用", "Cloud sync unavailable")}
                className="grid size-5 place-items-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => setOpen(true)}
              >
                <span className="size-1.5 rounded-full bg-slate-400 dark:bg-slate-500" />
              </button>
            ) : pending || status?.busy ? (
              <RefreshCw size={13} className="animate-spin text-slate-400" />
            ) : null}
          </>
        }
      />
      {status && (
        <ProfilePicker
          lang={lang}
          profiles={status.profiles}
          active={status.active}
          target={status.target}
          enabled={status.enabled}
          disabled={pending}
          configure={() => setOpen(true)}
          update={update}
          choose={choose}
        />
      )}
      {switchError && (
        <p role="alert" className="ml-44 mt-1 text-xs text-rose-600">
          {switchError}
        </p>
      )}
      {switching && (
        <ModalOverlay className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-6 backdrop-blur-sm">
          <Card role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4">
            <CardTitle>{l("切换当前配置", "Switch profile")}</CardTitle>
            <p className="break-all text-sm">
              {l(
                "切换到「" + switching + "」会断开正在运行的转发，是否继续？",
                "Disconnect running forwards and switch to " + switching + "?",
              )}
            </p>
            <div className="flex justify-end gap-2">
              <Button autoFocus variant="secondary" onClick={() => setSwitching("")}>
                {l("取消", "Cancel")}
              </Button>
              <Button onClick={() => void choose(switching, true)}>
                {l("断开并切换", "Disconnect and switch")}
              </Button>
            </div>
          </Card>
        </ModalOverlay>
      )}
      {enrolling && status?.target && (
        <EnableDialog
          lang={lang}
          target={status.target}
          onClose={() => setEnrolling(false)}
          onEnabled={async () => {
            await update();
            setEnrolling(false);
            await onSynced();
          }}
        />
      )}
      {open && status && (
        <SyncDialog
          key={String(status.enabled)}
          lang={lang}
          hosts={hosts}
          status={status}
          onClose={() => setOpen(false)}
          onSynced={onSynced}
          update={update}
        />
      )}
    </div>
  );
}

function EnableDialog({
  lang,
  target,
  onClose,
  onEnabled,
}: {
  lang: Language;
  target: Target;
  onClose: () => void;
  onEnabled: () => Promise<void>;
}) {
  const l = copy(lang);
  const [preview, setPreview] = useState<Report>();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const started = useRef(false);
  async function check() {
    setBusy(true);
    setError("");
    setPreview(undefined);
    try {
      setPreview(
        await invoke<Report>("cloud_sync", { request: { action: "preview", password: password || null } }),
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void check();
    }
  }, []);
  async function enable() {
    if (!preview) return;
    setBusy(true);
    try {
      await invoke("cloud_sync", {
        request: { action: "activate", head: preview.head, local: preview.local, password: password || null },
      });
      await onEnabled();
    } catch (err) {
      setPreview(undefined);
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  const title = l("开启云同步", "Enable cloud sync");
  const committing = !!preview && busy;
  return (
    <ModalOverlay
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-6 backdrop-blur-sm"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !committing) onClose();
      }}
    >
      <Card
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md space-y-4 !bg-white text-sm shadow-float dark:!bg-slate-950"
      >
        <header className="flex items-center gap-2">
          <Cloud className="text-blue-600 dark:text-blue-400" size={20} />
          <CardTitle>{title}</CardTitle>
        </header>
        {preview ? (
          <>
            <div className="max-h-72 space-y-2 overflow-auto">
              {(preview.batch ?? [preview]).map((row) => (
                <div key={row.name} className={panel + " space-y-1"}>
                  <div className="flex items-center justify-between gap-2">
                    <strong className="truncate">{row.name || target.name}</strong>
                    <span className="shrink-0 rounded-lg bg-blue-100 px-2 py-1 text-xs font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                      {l("将同步版本", "Version to sync")} #{row.head + (row.source === "local" ? 1 : 0)}
                    </span>
                  </div>
                  <p>
                    {row.hosts} {l("台主机", "hosts")} · {row.forwards} {l("条转发", "forwards")}
                  </p>
                  <p className={muted + " break-all"}>
                    {row.source === "local"
                      ? l("采用本机版本", "Publish local changes")
                      : row.source === "current"
                        ? l("已是最新", "Up to date")
                        : l("采用云端版本", "Use cloud version")}{" "}
                    · {row.device || l("本机", "This device")} ·{" "}
                    {row.modified ? date(row.modified, lang) : l("首次创建", "New profile")}
                  </p>
                </div>
              ))}
            </div>
            <p className={muted}>
              {l(
                "替换已有数据前会先备份。各套配置独立同步，可在「当前配置」中离线切换。",
                "Existing data is backed up before replacement. Switch between downloaded profiles offline in Current profile.",
              )}
            </p>
          </>
        ) : error ? (
          <>
            <div
              role="alert"
              className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
            >
              <p className="font-medium">
                {l(
                  "云同步未开启，请检查连接和配置。",
                  "Cloud sync is off. Check the connection and profile.",
                )}
              </p>
              <p className="mt-1 max-h-28 overflow-auto break-all text-xs">{error}</p>
            </div>
            <Input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={l(
                "SSH 密码（可选，仅用于本次连接）",
                "SSH password (optional, for this connection only)",
              )}
            />
          </>
        ) : (
          <p className={muted + " flex items-center gap-2"}>
            <RefreshCw size={14} className="animate-spin" />
            {l("正在连接服务器并读取版本…", "Connecting and checking the profile…")}
          </p>
        )}
        <footer className="flex justify-end gap-2">
          <Button variant="secondary" autoFocus disabled={committing} onClick={onClose}>
            {l("取消", "Cancel")}
          </Button>
          {preview ? (
            <Button disabled={busy} onClick={enable}>
              {committing ? l("同步中…", "Syncing…") : l("确认开启", "Enable")}
            </Button>
          ) : (
            error && (
              <Button disabled={busy} onClick={check}>
                {l("重试", "Retry")}
              </Button>
            )
          )}
        </footer>
      </Card>
    </ModalOverlay>
  );
}

function SyncDialog({
  lang,
  hosts,
  status,
  onClose,
  onSynced,
  update,
}: Props & { status: Status; onClose: () => void; update: () => Promise<void> }) {
  const l = copy(lang);
  const locked = status.enabled;
  const [target, setTarget] = useState(status.target ?? initial);
  const [detach, setDetach] = useState(false);
  const [mustDetach, setMustDetach] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [browse, setBrowse] = useState(false);

  const [report, setReport] = useState<Report>();
  const [confirm, setConfirm] = useState<number>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(locked ? status.error : "");
  const [message, setMessage] = useState("");
  const available =
    status.server && !hosts.some((h) => h.id === status.server!.id) ? [status.server, ...hosts] : hosts;
  const host = available.find((h) => h.id === target.hostId);
  const busy = pending || status.busy;
  const changing =
    mustDetach ||
    (status.profiles.some((p) => p.remote) &&
      (target.hostId !== status.target?.hostId || target.root.trim() !== status.target.root));
  const valid = host && target.root.trim() && (!changing || detach);
  function changeTarget(next: Target) {
    setTarget(next);
    setDetach(false);
    setMustDetach(false);
  }
  const ssh = password || null;
  async function perform(task: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      await task();
    } catch (e) {
      setError(String(e));
      if (/permission denied|authentication failed|password|publickey/i.test(String(e)))
        setShowPassword(true);
    } finally {
      setPending(false);
      void update();
    }
  }
  function save() {
    void perform(async () => {
      try {
        await invoke("cloud_configure", {
          target: { ...target, root: target.root.trim(), name: "" },
          detach,
        });
      } catch (e) {
        if (String(e).includes("Confirm unlink")) setMustDetach(true);
        throw e;
      }
      await update();
      onClose();
    });
  }
  async function inspect() {
    setReport(undefined);
    setConfirm(undefined);
    const result = await invoke<Report>("cloud_sync", { request: { action: "inspect", password: ssh } });
    setReport(result);
  }
  const loaded = useRef<number>();
  useEffect(() => {
    if (locked && target.name && loaded.current !== status.head && !busy) {
      loaded.current = status.head;
      void perform(inspect);
    }
  }, [locked, busy, status.head]);
  function restore(version: number) {
    void perform(async () => {
      setConfirm(undefined);
      await invoke("cloud_sync", {
        request: { action: "rollback", version, password: ssh, head: report?.head, local: report?.local },
      });
      await onSynced();
      setMessage(l("已回退并发布为最新版。", "Restored and published as the latest version."));
      await inspect();
    });
  }
  const title = locked ? l("管理云同步", "Manage cloud sync") : l("配置云同步", "Configure cloud sync");
  return (
    <>
      <ModalOverlay
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-6 backdrop-blur-sm"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !browse) {
            if (confirm) setConfirm(undefined);
            else onClose();
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <Card
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="w-full max-w-lg space-y-4 !bg-white text-sm shadow-float dark:!bg-slate-950"
        >
          <header className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
              <Cloud size={21} />
            </span>
            <div className="min-w-0 flex-1">
              <CardTitle>{title}</CardTitle>
              <p className={muted}>
                {locked
                  ? l("关闭云同步后可修改服务器。", "Turn off sync to edit the server.")
                  : l(
                      "保存后，在「当前配置」菜单上传本机配置或从云端添加。",
                      "After saving, use Current profile to upload or add profiles.",
                    )}
              </p>
            </div>
            <Button variant="ghost" className="size-8 p-0" aria-label={l("关闭", "Close")} onClick={onClose}>
              <X size={17} />
            </Button>
          </header>
          {!locked ? (
            <>
              <div className="space-y-1.5">
                <div className="font-medium">{l("同步服务器", "Sync server")}</div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800">
                  <HostPicker
                    remoteOnly
                    hosts={available}
                    value={target.hostId}
                    disabled={busy}
                    language={lang}
                    onChange={(hostId) => {
                      const next = { ...target, hostId };
                      changeTarget(next);
                      setPassword("");
                    }}
                  />
                </div>
                {!available.length && (
                  <p className={muted}>
                    {l("请先在「远程连接」添加主机。", "Add a host in Remote Connections first.")}
                  </p>
                )}
              </div>
              <details className="space-y-2" open={target.root !== initial.root || undefined}>
                <summary className="cursor-pointer break-all text-xs text-slate-500 dark:text-slate-400">
                  {l("远程目录", "Remote directory")} · {target.root}
                </summary>
                <div className="flex gap-2">
                  <Input
                    aria-label={l("远程目录", "Remote directory")}
                    value={target.root}
                    disabled={busy}
                    onChange={(e) => {
                      changeTarget({ ...target, root: e.target.value });
                    }}
                  />
                  <Button
                    variant="secondary"
                    className="w-10 shrink-0 px-0"
                    disabled={!host || busy}
                    aria-label={l("浏览目录", "Browse")}
                    onClick={() => setBrowse(true)}
                  >
                    <FolderOpen size={16} />
                  </Button>
                </div>
              </details>
              {changing && (
                <label className="flex items-start gap-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                  <input
                    type="checkbox"
                    checked={detach}
                    onChange={(e) => setDetach(e.target.checked)}
                    className="mt-1"
                  />
                  {l(
                    "更换服务器或目录会解除所有云端关联。本机配置和原服务器数据都会保留，确认继续。",
                    "Unlink all profiles to change server or folder. Keep all local and remote data.",
                  )}
                </label>
              )}
            </>
          ) : !target.name ? (
            <p className={panel}>
              {l(
                "当前配置仅在本机使用。其他已关联配置会继续同步。请切换到云端配置后查看历史版本。",
                "This profile is local. Linked profiles still sync. Switch to one to view its history.",
              )}
            </p>
          ) : (
            <>
              <div className={panel + " space-y-2"}>
                <div className="flex items-center gap-2">
                  <LockKeyhole size={14} className="text-slate-400" />
                  <strong className="min-w-0 flex-1 truncate">{target.name}</strong>
                  <Button
                    variant="ghost"
                    className={small}
                    disabled={busy}
                    onClick={() => void perform(inspect)}
                  >
                    <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
                    {l("刷新", "Refresh")}
                  </Button>
                </div>
                <p className={muted + " break-all"}>
                  {host?.name} · {host?.sshUser && host.sshUser + "@"}
                  {host?.sshHost} · {target.root}/{target.name}
                </p>
                <div className="border-t border-slate-200 pt-3 dark:border-slate-700">
                  {report?.head ? (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium">
                          {l("当前版本", "Current version")} #{report.head}
                        </span>
                        <span>
                          {report.hosts} {l("台主机", "hosts")} · {report.forwards} {l("条转发", "forwards")}
                        </span>
                      </div>
                      <p className={muted + " mt-1 truncate"}>
                        {report.device} · {date(report.modified, lang)}
                      </p>
                    </>
                  ) : (
                    <p className={muted}>
                      {busy
                        ? l("正在读取…", "Checking…")
                        : report
                          ? l("等待首次同步", "Waiting for first sync")
                          : "—"}
                    </p>
                  )}
                </div>
              </div>
              {status.lastSync > 0 && !error && (
                <p className={muted + " flex items-center gap-1"}>
                  <CheckCircle2 size={14} />
                  {status.dirty
                    ? l("等待同步", "Pending changes")
                    : l("上次同步 ", "Last synced ") + date(status.lastSync, lang)}
                </p>
              )}
              {report && (
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-medium">
                    <History size={15} />
                    {l("历史版本", "Version history")}
                    <span className={muted}>{Math.max(0, report.versions.length - 1)} / 5</span>
                  </div>
                  {report.versions.length <= 1 && (
                    <p className={muted}>
                      {l(
                        "配置变更后，这里会保留最近 5 份备份。",
                        "After changes, the five most recent backups appear here.",
                      )}
                    </p>
                  )}
                  {report.versions.slice(1).map((v) => (
                    <div key={v.number} className="flex items-center justify-between text-xs">
                      <span>
                        #{v.number}　{date(v.uploaded, lang)}
                      </span>
                      <Button
                        className={small}
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirm(v.number)}
                      >
                        {l("回退", "Restore")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {confirm && (
                <div className={panel + " space-y-2"}>
                  <strong>
                    {l("回退至版本", "Restore version")} #{confirm}
                  </strong>
                  <p className={muted}>
                    {l(
                      "这将成为云端最新版，所有使用此配置的设备都会同步。",
                      "This becomes the latest version on every device using this profile.",
                    )}
                  </p>
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" className={small} onClick={() => setConfirm(undefined)}>
                      {l("取消", "Cancel")}
                    </Button>
                    <Button className={small} disabled={busy} onClick={() => restore(confirm)}>
                      {l("确认", "Confirm")}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
          {locked && target.name && host && (
            <details
              open={showPassword}
              onToggle={(e) => setShowPassword(e.currentTarget.open)}
              className="space-y-2"
            >
              <summary className={"cursor-pointer " + muted}>
                {l("使用 SSH 密码连接", "Connect with SSH password")}
              </summary>
              <Input
                type="password"
                autoComplete="off"
                placeholder={l(
                  "仅在本次窗口使用，自动同步需要免密登录",
                  "For this dialog only. Automatic sync requires key-based access.",
                )}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button
                variant="secondary"
                className={small}
                disabled={busy}
                onClick={() => void perform(inspect)}
              >
                {l("连接", "Connect")}
              </Button>
            </details>
          )}
          {error && <p className={muted + " max-h-20 overflow-auto break-all"}>{error}</p>}
          {message && <p className={muted}>{message}</p>}
          <footer className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              {locked ? l("关闭", "Close") : l("取消", "Cancel")}
            </Button>
            {!locked && (
              <Button disabled={!valid || busy} onClick={save}>
                {l("保存配置", "Save server")}
              </Button>
            )}
          </footer>
        </Card>
      </ModalOverlay>
      {browse && host && (
        <RemoteDirectoryPicker
          host={host}
          language={lang}
          onClose={() => setBrowse(false)}
          onChoose={(root) => {
            const next = { ...target, root };
            changeTarget(next);
            setBrowse(false);
          }}
        />
      )}
    </>
  );
}

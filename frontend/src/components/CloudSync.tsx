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
  encrypted: boolean;
  busy: boolean;
  error: string;
  lastSync: number;
  head: number;
  dirty: boolean;
};
type Report = {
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
  const host = hosts.find((h) => h.id === status?.target?.hostId);
  const ready = !!(host && status?.target);
  const summary = ready
    ? [host.name || host.sshHost, status.target!.name].join(" · ")
    : l("先配置同步服务器和名称，再开启云同步。", "Choose a server and profile before enabling sync.");
  const hint = error || (status?.enabled ? status.error : "");
  return (
    <div>
      <SettingToggle
        label={l("云同步", "Cloud sync")}
        checked={!!status?.enabled}
        disabled={!status || pending || status.busy || (!ready && !status.enabled)}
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
            <div className={panel + " space-y-2"}>
              <div className="flex items-center justify-between gap-2">
                <strong className="truncate">{target.name}</strong>
                <span className="shrink-0 rounded-lg bg-blue-100 px-2 py-1 text-xs font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                  {l("将同步版本", "Version to sync")} #{preview.head + (preview.source === "local" ? 1 : 0)}
                </span>
              </div>
              <p>
                {preview.hosts} {l("台主机", "hosts")} · {preview.forwards} {l("条转发", "forwards")}
              </p>
              <p className={muted + " break-all"}>
                {preview.device || l("本机", "This device")} ·{" "}
                {preview.modified ? date(preview.modified, lang) : l("首次创建", "New profile")}
              </p>
            </div>
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
              {preview.source === "local"
                ? l(
                    "将以本机配置创建新的云端版本，其他设备会自动同步。",
                    "This device will publish the next version for all devices.",
                  )
                : preview.source === "remote"
                  ? l(
                      "将先备份本机，再用此云端版本替换本机的主机和转发规则。",
                      "Your hosts and forwards will be backed up, then replaced with this cloud version.",
                    )
                  : l(
                      "本机与云端版本一致，开启后将自动同步后续修改。",
                      "This device is up to date. Future edits will sync automatically.",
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
  const [encrypted, setEncrypted] = useState(status.encrypted);
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [names, setNames] = useState<string[]>();
  const [report, setReport] = useState<Report>();
  const [confirm, setConfirm] = useState<number>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(locked ? status.error : "");
  const [message, setMessage] = useState("");
  const host = hosts.find((h) => h.id === target.hostId);
  const busy = pending || status.busy;
  const same =
    target.hostId === status.target?.hostId &&
    target.root === status.target.root &&
    target.name === status.target.name;
  const needSecret = encrypted && !(same && status.encrypted);
  const mismatch = encrypted && passphrase !== repeat;
  const valid = host && target.name.trim() && target.root.trim() && !mismatch && (!needSecret || passphrase);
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
  function list(next: Target, pw: string | null) {
    if (!next.hostId || !next.root.trim()) return;
    void perform(async () => {
      const options = await invoke<string[]>("cloud_names", {
        hostId: next.hostId,
        root: next.root.trim(),
        password: pw,
      });
      setNames(options);
    });
  }
  function save() {
    void perform(async () => {
      await invoke("cloud_configure", {
        target: { ...target, root: target.root.trim(), name: target.name.trim() },
        encrypted,
        passphrase: encrypted ? passphrase : "",
      });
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
    if (locked && loaded.current !== status.head && !busy) {
      loaded.current = status.head;
      void perform(inspect);
    }
  }, [locked, busy, status.head]);
  function sync(version?: number) {
    void perform(async () => {
      setConfirm(undefined);
      await invoke("cloud_sync", {
        request:
          version === undefined
            ? { action: "auto", password: ssh }
            : { action: "rollback", version, password: ssh, head: report?.head, local: report?.local },
      });
      await onSynced();
      setMessage(
        version !== undefined
          ? l("已回退并发布为最新版。", "Restored and published as the latest version.")
          : l("同步完成。", "Sync complete."),
      );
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
                  ? l("关闭云同步后可修改服务器和配置名称。", "Turn off sync to edit the server and profile.")
                  : l(
                      "多台设备使用相同的服务器、目录和名称即可同步。",
                      "Use the same server, directory and name on all devices.",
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
                    hosts={hosts}
                    value={target.hostId}
                    disabled={busy}
                    language={lang}
                    onChange={(hostId) => {
                      const next = { ...target, hostId };
                      setTarget(next);
                      setPassword("");
                      setNames(undefined);
                      list(next, null);
                    }}
                  />
                </div>
                {!hosts.length && (
                  <p className={muted}>
                    {l("请先在「远程连接」添加主机。", "Add a host in Remote Connections first.")}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="profile-name" className="font-medium">
                  {l("配置名称", "Profile name")}
                </label>
                <div className="flex gap-2">
                  <Input
                    id="profile-name"
                    list="cloud-profiles"
                    placeholder={l("输入新名称或选择已有配置", "Type a new name or choose a profile")}
                    value={target.name}
                    onChange={(e) => setTarget({ ...target, name: e.target.value })}
                  />
                  <datalist id="cloud-profiles">
                    {names?.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                  <Button
                    variant="secondary"
                    disabled={!host || busy}
                    onClick={() => list(target, ssh)}
                    aria-label={l("读取远程配置列表", "List remote profiles")}
                    title={l("读取远程配置列表", "List remote profiles")}
                    className="w-10 shrink-0 px-0"
                  >
                    <RefreshCw size={16} className={pending ? "animate-spin" : ""} />
                  </Button>
                </div>
                {names && (
                  <div className="flex max-h-20 flex-wrap gap-1 overflow-auto">
                    {names.length ? (
                      names.map((n) => (
                        <button
                          key={n}
                          onClick={() => setTarget({ ...target, name: n })}
                          className="max-w-full truncate rounded-lg bg-slate-100 px-2 py-1 text-xs hover:text-blue-600 dark:bg-slate-800"
                        >
                          {n}
                        </button>
                      ))
                    ) : (
                      <span className={muted}>
                        {l(
                          "目录中暂无配置，开启后将创建。",
                          "No profiles yet. Enabling sync will create one.",
                        )}
                      </span>
                    )}
                  </div>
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
                      setNames(undefined);
                      setTarget({ ...target, root: e.target.value });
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
              <div className="space-y-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={encrypted}
                    onChange={(e) => setEncrypted(e.target.checked)}
                  />
                  {l("加密远程配置", "Encrypt cloud profile")}
                </label>
                {encrypted && (
                  <>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={passphrase}
                      placeholder={
                        needSecret
                          ? l("同步密码", "Sync password")
                          : l("留空沿用已保存的密码", "Leave empty to keep password")
                      }
                      onChange={(e) => setPassphrase(e.target.value)}
                    />
                    {passphrase && (
                      <Input
                        type="password"
                        autoComplete="new-password"
                        value={repeat}
                        placeholder={l("确认同步密码", "Confirm sync password")}
                        onChange={(e) => setRepeat(e.target.value)}
                      />
                    )}
                    <p className={muted}>
                      {mismatch
                        ? l("两次密码不一致。", "Passwords do not match.")
                        : l(
                            "密码受当前 Windows 账户保护。其他设备需要相同密码，遗忘后无法恢复。",
                            "Protected by your Windows account. Other devices need this password. Lost passwords cannot be recovered.",
                          )}
                    </p>
                  </>
                )}
              </div>
              <p className={panel + " " + muted}>
                {l(
                  "主机和转发规则自动同步，密钥、SSH 密码和额外参数保留在本机。首次加入已有配置会先备份本机，再使用云端版本。之后各设备以最后修改的版本为准。",
                  "Sync hosts and forwards. Keys, SSH passwords and extra arguments stay local. On first use an existing profile replaces local hosts after backup. A new profile starts with your local hosts.",
                )}
              </p>
            </>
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
                    <Button className={small} disabled={busy} onClick={() => sync(confirm)}>
                      {l("确认", "Confirm")}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
          {host && (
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
                onClick={() => (locked ? sync() : list(target, ssh))}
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
                {l("保存配置", "Save profile")}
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
            setTarget(next);
            setNames(undefined);
            setBrowse(false);
            list(next, ssh);
          }}
        />
      )}
    </>
  );
}

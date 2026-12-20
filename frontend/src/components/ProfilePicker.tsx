import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  LockKeyhole,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import type { Language } from "../types";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import { Card, CardTitle } from "./ui/card";
import { ModalOverlay } from "./ui/ModalOverlay";

export type Profile = { name: string; remote: string | null };
type Listing = { name: string; head: number; modified: number; hosts: number | null; encrypted: boolean };
type Mode = "create" | "manage" | "rename" | "unlink" | "delete" | "upload" | "add";
type Props = {
  lang: Language;
  profiles: Profile[];
  active: string | null;
  target: { hostId: string; root: string } | null;
  enabled: boolean;
  disabled: boolean;
  configure: () => void;
  update: () => Promise<void>;
  choose: (name: string) => Promise<void>;
};
const muted = "text-xs leading-5 text-slate-500 dark:text-slate-400";
const row =
  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 focus-visible:bg-slate-100 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800";
const cloud = <Cloud size={16} className="shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />;

export function ProfilePicker(props: Props) {
  const { lang, profiles, active, disabled, choose } = props;
  const l = (zh: string, en: string) => (lang === "zh-CN" ? zh : en);
  const current = profiles.find((p) => p.name === active);
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<"top" | "bottom">();
  const [mode, setMode] = useState<Mode>();
  useEffect(() => {
    if (!menu) return;
    function dismiss(e: Event) {
      if (!root.current?.contains(e.target as Node)) setMenu(undefined);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [menu]);
  if (!current) return null;
  function open(mode: Mode) {
    setMenu(undefined);
    setMode(mode);
  }
  const label = l("当前配置", "Current profile");
  return (
    <div className="mt-4 grid grid-cols-[160px_240px] items-center gap-4 text-sm">
      <span className="font-medium text-slate-600 dark:text-slate-300">{label}</span>
      <div
        className="relative"
        ref={root}
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            setMenu(undefined);
            root.current?.querySelector("button")?.focus();
          }
        }}
      >
        <button
          disabled={disabled}
          aria-label={label}
          aria-expanded={!!menu}
          title={current.name}
          className="flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-left focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-800 dark:bg-slate-950"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? undefined : box.top > window.innerHeight - box.bottom ? "top" : "bottom");
          }}
        >
          {current.remote && cloud}
          <span className="min-w-0 flex-1 truncate">{current.name}</span>
          <ChevronDown size={15} className="text-slate-400" />
        </button>
        {menu && (
          <div
            role="group"
            aria-label={l("配置列表", "Profiles")}
            className={
              "absolute left-0 z-30 max-h-[44vh] w-[268px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-float dark:border-slate-700 dark:bg-slate-950 " +
              (menu === "top" ? "bottom-full mb-1" : "top-full mt-1")
            }
          >
            {profiles.map((p) => (
              <button
                key={p.name}
                aria-pressed={p === current}
                title={p.remote ? l("云端 · ", "Cloud · ") + p.remote : p.name}
                className={
                  row +
                  (p === current ? " bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" : "")
                }
                onClick={() => {
                  setMenu(undefined);
                  if (p !== current) void choose(p.name);
                }}
              >
                {p.remote ? cloud : <span className="size-4 shrink-0" />}
                <span className="flex-1 truncate">{p.name}</span>
                {p === current && <Check size={15} />}
              </button>
            ))}
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button className={row} onClick={() => open("create")}>
              <Plus size={16} />
              {l("新建本地配置", "New local profile")}
            </button>
            {!current.remote && (
              <button className={row} onClick={() => open("upload")}>
                <CloudUpload size={16} />
                {l("上传当前配置到云端", "Upload current profile")}
              </button>
            )}
            <button className={row} onClick={() => open("add")}>
              <CloudDownload size={16} />
              {l("从云端添加配置", "Add from cloud")}
            </button>
            <button className={row} onClick={() => open("manage")}>
              <Settings2 size={16} />
              {l("管理配置", "Manage profiles")}
            </button>
          </div>
        )}
      </div>
      {mode && <ProfileDialog {...props} current={current} initial={mode} close={() => setMode(undefined)} />}
    </div>
  );
}

function ProfileDialog({
  lang,
  profiles,
  current,
  initial,
  close,
  configure,
  update,
  choose,
  target,
  enabled,
}: Props & { current: Profile; initial: Mode; close: () => void }) {
  const l = (zh: string, en: string) => (lang === "zh-CN" ? zh : en);
  const [mode, setMode] = useState(initial);
  const [item, setItem] = useState(current);
  const [source, setSource] = useState("");
  const [name, setName] = useState(initial === "upload" ? current.name : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [list, setList] = useState<Listing[]>([]);
  const [selected, setSelected] = useState(new Map<string, string>());
  const [password, setPassword] = useState("");
  const [encrypted, setEncrypted] = useState(false);
  const [key, setKey] = useState("");
  const [repeat, setRepeat] = useState("");
  const started = useRef(false);
  const labels = {
    create: l("新建本地配置", "New local profile"),
    manage: l("管理配置", "Manage profiles"),
    upload: l("上传当前配置到云端", "Upload current profile"),
    add: l("从云端添加配置", "Add from cloud"),
    rename: l("重命名", "Rename"),
    delete: l("删除本地配置", "Delete local profile"),
    unlink: l("解除云端关联", "Unlink from cloud"),
  };
  const title = labels[mode];
  const linking = mode === "upload" || mode === "add";
  const needServer = linking && !target;
  const clean = name.trim();
  const duplicate = profiles.some((p) => (mode === "upload" ? p.remote === clean : p.name === clean));
  const invalid =
    mode === "add"
      ? !selected.size || list.some((p) => p.encrypted && selected.has(p.name) && !selected.get(p.name))
      : mode === "delete" || mode === "unlink"
        ? false
        : !clean || duplicate || (mode === "upload" && encrypted && (!key || repeat !== key));
  function change(next: Mode, p: Profile) {
    setMode(next);
    setError("");
    setItem(p);
    setSource(next === "create" ? p.name : "");
    setName(next === "rename" ? p.name : next === "create" ? p.name + l(" 副本", " copy") : "");
  }
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function refresh() {
    if (!target) return;
    void perform(async () => {
      const rows = await invoke<Listing[]>("cloud_names", {
        hostId: target.hostId,
        root: target.root,
        password: password || null,
      });
      setSelected(new Map());
      setList(rows);
    });
  }
  useEffect(() => {
    if (initial === "add" && target && !started.current) {
      started.current = true;
      refresh();
    }
  }, []);
  function submit() {
    void perform(async () => {
      if (linking) {
        const link =
          mode === "upload"
            ? { kind: mode, local: current.name, remote: { name: clean, passphrase: encrypted ? key : "" } }
            : { kind: mode, profiles: Array.from(selected, ([name, passphrase]) => ({ name, passphrase })) };
        await invoke("profile_link", { link, password: password || null });
      } else {
        const edit =
          mode === "create"
            ? { kind: mode, name: clean, source: source || null }
            : { kind: mode, name: item.name, new: clean };
        await invoke("profile_edit", { edit });
      }
      await update();
      if (mode === "create") {
        close();
        await choose(clean);
      } else if (linking) close();
      else setMode("manage");
    });
  }
  const destructive = mode === "delete" || mode === "unlink";
  const cancel = () => {
    if (busy) return;
    if (initial === "manage" && mode !== "manage") {
      setMode("manage");
      setError("");
    } else close();
  };
  const action =
    mode === "create"
      ? l("创建并切换", "Create and switch")
      : mode === "add"
        ? l("添加", "Add") + " (" + selected.size + ")"
        : mode === "upload"
          ? l("上传并关联", "Upload and link")
          : mode === "rename"
            ? l("保存", "Save")
            : title;
  return (
    <ModalOverlay
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-6 backdrop-blur-sm"
      onKeyDown={(e) => {
        if (e.key === "Escape") cancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <Card
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md space-y-4 !bg-white text-sm shadow-float dark:!bg-slate-950"
      >
        <div className="flex items-center gap-2">
          {linking ? cloud : <Settings2 size={17} className="text-blue-600" />}
          <CardTitle className="flex-1">{title}</CardTitle>
          <Button
            variant="ghost"
            className="size-8 p-0"
            aria-label={l("关闭", "Close")}
            disabled={busy}
            onClick={close}
          >
            <X size={16} />
          </Button>
        </div>
        {needServer ? (
          <p className={muted}>
            {l(
              "请先配置同步服务器，保存后再从「当前配置」菜单关联。",
              "Configure a sync server first, then link a profile from Current profile.",
            )}
          </p>
        ) : mode === "manage" ? (
          <>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {profiles.map((p) => (
                <div key={p.name} className="flex items-center gap-1 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {p.remote && cloud}
                      <strong className="truncate font-medium" title={p.name}>
                        {p.name}
                      </strong>
                      {p.name === current.name && <Check className="shrink-0 text-blue-600" size={14} />}
                    </div>
                    <div className={muted + " truncate"}>
                      {p.remote ? l("云端 · ", "Cloud · ") + p.remote : l("仅本机", "Local only")}
                    </div>
                  </div>
                  {(
                    [
                      ["rename", labels.rename, Pencil],
                      ["create", l("复制", "Duplicate"), Copy],
                      ["unlink", labels.unlink, Unlink],
                      ["delete", labels.delete, Trash2],
                    ] as const
                  ).map(([kind, label, Icon]) =>
                    kind === "unlink" && !p.remote ? null : (
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        key={kind}
                        title={
                          kind === "delete" && p.name === current.name
                            ? l("请先切换到其他配置", "Switch to another profile first")
                            : label
                        }
                        aria-label={label + " " + p.name}
                        disabled={kind === "delete" && p.name === current.name}
                        onClick={() => change(kind, p)}
                      >
                        <Icon size={15} />
                      </Button>
                    ),
                  )}
                </div>
              ))}
            </div>
            <p className={muted}>
              {l(
                "重命名仅修改本机显示名称。删除当前配置前，请先切换到其他配置。",
                "Renaming only changes the local label. Switch away before deleting the current profile.",
              )}
            </p>
          </>
        ) : destructive ? (
          <p className="break-all leading-6">
            {mode === "unlink"
              ? l(
                  "解除「" +
                    item.name +
                    "」与云端「" +
                    item.remote +
                    "」的关联？本机和服务器上的数据都会保留。",
                  "Unlink " + item.name + " from " + item.remote + "? Both copies will be kept.",
                )
              : l(
                  "删除本机的「" + item.name + "」、历史记录和本地备份？此操作无法撤销，云端数据会保留。",
                  "Delete " +
                    item.name +
                    ", its local history and backups? This cannot be undone. Cloud data will be kept.",
                )}
          </p>
        ) : mode === "add" ? (
          <>
            <div className="flex items-center justify-between">
              <span className={muted}>{l("选择要添加到本机的配置", "Select profiles to add")}</span>
              <Button variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={refresh}>
                <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
                {l("刷新", "Refresh")}
              </Button>
            </div>
            <div className="max-h-64 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
              {!list.length && (
                <p className={muted + " p-4 text-center"}>
                  {busy
                    ? l("正在读取…", "Loading…")
                    : error
                      ? l("暂时无法读取配置", "Could not load profiles")
                      : l("云端暂无配置", "No cloud profiles yet")}
                </p>
              )}
              {list.map((p) => {
                const linked = profiles.some((v) => v.remote === p.name);
                const checked = selected.has(p.name);
                return (
                  <div key={p.name} className="px-3">
                    <label className="flex min-h-12 items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-label={p.name}
                        checked={linked || checked}
                        disabled={linked || busy}
                        onChange={() => {
                          const next = new Map(selected);
                          if (checked) next.delete(p.name);
                          else next.set(p.name, "");
                          setSelected(next);
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate" title={p.name}>
                        {p.name}
                      </span>
                      {p.encrypted && <LockKeyhole size={13} />}
                      <span className={muted}>
                        {linked
                          ? l("已关联", "Linked")
                          : [
                              p.hosts === null ? null : p.hosts + l(" 台主机", " hosts"),
                              "#" + p.head,
                              p.modified ? new Date(p.modified).toLocaleDateString(lang) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                      </span>
                    </label>
                    {checked && p.encrypted && (
                      <Input
                        type="password"
                        autoComplete="new-password"
                        className="mb-3 h-8"
                        placeholder={l("同步密码", "Profile password")}
                        value={selected.get(p.name)}
                        onChange={(e) => setSelected(new Map(selected).set(p.name, e.target.value))}
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <p className={muted}>
              {l(
                "同名配置会自动添加编号，当前配置保持不变。",
                "Duplicate names get a number. Your current profile stays selected.",
              )}
            </p>
          </>
        ) : (
          <>
            <label className="block space-y-2">
              <span>{mode === "upload" ? l("云端名称", "Cloud name") : l("配置名称", "Profile name")}</span>
              <Input
                autoFocus
                maxLength={180}
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {duplicate && clean && (
              <p className="text-xs text-rose-500">
                {l("名称已使用，请换一个名称。", "Name already in use.")}
              </p>
            )}
            {mode === "create" && (
              <label className="block space-y-2">
                <span>{l("配置来源", "Profile source")}</span>
                <Select value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">{l("空白配置", "Empty profile")}</option>
                  {profiles.map((p) => (
                    <option key={p.name} value={p.name}>
                      {l("复制自 ", "Copy from ") + p.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {mode === "upload" && (
              <>
                <p className={muted}>
                  {l(
                    "仅上传主机和转发规则，不会覆盖云端同名配置。",
                    "Upload hosts and forwarding rules only. Existing cloud names cannot be overwritten.",
                  )}
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={encrypted}
                    onChange={(e) => setEncrypted(e.target.checked)}
                  />
                  {l("加密远程配置", "Encrypt remote profile")}
                </label>
                {encrypted && (
                  <>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder={l("同步密码", "Profile password")}
                    />
                    <Input
                      type="password"
                      autoComplete="new-password"
                      value={repeat}
                      onChange={(e) => setRepeat(e.target.value)}
                      placeholder={l("确认同步密码", "Confirm password")}
                    />
                    <p className={muted}>
                      {key !== repeat
                        ? l("两次密码不一致", "Passwords do not match")
                        : l(
                            "请妥善保管同步密码，忘记后无法恢复。",
                            "Keep the password safe. It cannot be recovered.",
                          )}
                    </p>
                  </>
                )}
              </>
            )}
          </>
        )}
        {linking && !needServer && (
          <>
            {!enabled && (
              <p className={muted}>
                {l(
                  "本次操作会立即连接服务器。关联后，开启云同步即可自动更新。",
                  "This connects now. Enable Cloud sync for automatic updates.",
                )}
              </p>
            )}
            <details className={muted}>
              <summary className="cursor-pointer">{l("使用 SSH 密码连接", "Use SSH password")}</summary>
              <Input
                type="password"
                className="mt-2"
                autoComplete="off"
                placeholder={l("仅限本次操作", "For this operation only")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </details>
          </>
        )}
        {error && (
          <p role="alert" className="break-all text-xs text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        {mode !== "manage" && (
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={cancel}>
              {l("取消", "Cancel")}
            </Button>
            {needServer ? (
              <Button
                onClick={() => {
                  close();
                  configure();
                }}
              >
                {l("配置服务器", "Configure server")}
              </Button>
            ) : (
              <Button
                variant={destructive ? "danger" : "default"}
                disabled={busy || invalid}
                onClick={submit}
              >
                {busy && <RefreshCw size={14} className="animate-spin" />}
                {action}
              </Button>
            )}
          </div>
        )}
      </Card>
    </ModalOverlay>
  );
}

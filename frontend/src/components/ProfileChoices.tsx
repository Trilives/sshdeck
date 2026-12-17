import { useState } from "react";
import { LockKeyhole, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import type { Language } from "../types";

type Seed = { kind: "existing" | "blank" | "current" } | { kind: "copy"; name: string };
export type Choice = { name: string; seed: Seed; encrypted: boolean; passphrase: string; repeat: string };
export type Cached = {
  name: string;
  selected: boolean;
  encrypted: boolean;
  head: number;
  cached: boolean;
  seed: Seed | null;
};
export type Listing = {
  name: string;
  head: number;
  modified: number;
  hosts: number | null;
  encrypted: boolean;
};

export function priorChoices(saved: Cached[]): Choice[] {
  return saved
    .filter((p) => p.selected)
    .map((p) => ({
      name: p.name,
      encrypted: p.encrypted,
      seed: p.seed ?? { kind: "existing" },
      passphrase: "",
      repeat: "",
    }));
}
export function choicesValid(choices: Choice[], saved: Cached[]) {
  return (
    choices.length > 0 &&
    choices.every(
      (p) =>
        !p.encrypted ||
        (p.passphrase === p.repeat &&
          (!!p.passphrase || saved.some((v) => v.name === p.name && v.encrypted))),
    )
  );
}
export function ProfileChoices({
  lang,
  remote,
  choices,
  saved,
  setChoices,
  busy,
  refresh,
}: {
  lang: Language;
  remote: Listing[] | undefined;
  choices: Choice[];
  saved: Cached[];
  setChoices: (v: Choice[]) => void;
  busy: boolean;
  refresh: () => void;
}) {
  const l = (zh: string, en: string) => (lang === "zh-CN" ? zh : en);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [source, setSource] = useState("current");
  const names = [
    ...new Set([
      ...(remote ?? []).map((p) => p.name),
      ...saved.map((p) => p.name),
      ...choices.map((p) => p.name),
    ]),
  ];
  const title = name.trim();
  const invalid =
    !!title && (names.includes(title) || title === "." || title === ".." || /[\\/:*?"<>|]/.test(title));
  function add() {
    if (!title || invalid) return;
    const seed: Seed =
      source === "current" || source === "blank" ? { kind: source } : { kind: "copy", name: source.slice(5) };
    const encrypted = seed.kind === "copy" && !!remote?.find((v) => v.name === seed.name)?.encrypted;
    setChoices([...choices, { name: title, seed, encrypted, passphrase: "", repeat: "" }]);
    setName("");
    setSource("current");
    setAdding(false);
  }
  function patch(row: Choice, changes: Partial<Choice>) {
    setChoices(choices.map((p) => (p === row ? { ...p, ...changes } : p)));
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="font-medium">{l("同步到本机", "Sync to this device")}</span>
        <span className="flex-1 text-xs text-slate-500">
          {l("已选", "Selected")} {choices.length}
        </span>
        <Button variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={refresh}>
          <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
          {l("刷新", "Refresh")}
        </Button>
      </div>
      <div className="max-h-56 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
        {!names.length && (
          <p className="p-4 text-center text-xs text-slate-500">
            {busy
              ? l("正在读取配置…", "Loading profiles…")
              : remote
                ? l("暂无配置，可在下方新建。", "No profiles yet. Create one below.")
                : l("刷新以获取服务器上的配置", "Refresh to list server profiles")}
          </p>
        )}
        {names.map((n) => {
          const row = choices.find((p) => p.name === n);
          const info = remote?.find((p) => p.name === n);
          const cached = saved.find((p) => p.name === n);
          const draft = row && row.seed.kind !== "existing" && !info;
          const stored = !!cached?.encrypted;
          return (
            <div key={n} className="px-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-blue-600"
                  aria-label={n}
                  checked={!!row}
                  disabled={busy}
                  onChange={() =>
                    setChoices(
                      row
                        ? choices.filter((p) => p !== row)
                        : [
                            ...choices,
                            {
                              name: n,
                              seed: info ? { kind: "existing" } : (cached?.seed ?? { kind: "existing" }),
                              encrypted: info?.encrypted ?? stored,
                              passphrase: "",
                              repeat: "",
                            },
                          ],
                    )
                  }
                />
                <span className="min-w-0 flex-1 truncate font-medium" title={n}>
                  {n}
                </span>
                {(row?.encrypted ?? info?.encrypted ?? stored) && (
                  <LockKeyhole className="text-slate-400" size={13} />
                )}
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {draft
                    ? row.seed.kind === "blank"
                      ? l("空白配置", "Empty")
                      : row.seed.kind === "copy"
                        ? l("复制自 ", "Copy of ") + row.seed.name
                        : l("来自本机", "From this device")
                    : info
                      ? [
                          info.hosts === null ? null : info.hosts + l(" 台主机", " hosts"),
                          "#" + info.head,
                          info.modified ? new Date(info.modified).toLocaleDateString(lang) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : cached?.cached
                        ? l("已缓存", "Cached")
                        : l("待同步", "Pending")}
                </span>
              </label>
              {draft && (
                <label className="mb-2 flex items-center gap-2 text-xs text-slate-500">
                  <input
                    type="checkbox"
                    checked={row.encrypted}
                    onChange={(e) => patch(row, { encrypted: e.target.checked })}
                  />
                  {l("加密远程配置", "Encrypt remote profile")}
                </label>
              )}
              {row?.encrypted && (
                <div className="mb-3 space-y-2">
                  <Input
                    className="h-8"
                    type="password"
                    autoComplete="new-password"
                    value={row.passphrase}
                    placeholder={
                      stored
                        ? l("留空沿用已保存的同步密码", "Leave blank to keep password")
                        : l("同步密码", "Sync password")
                    }
                    onChange={(e) =>
                      patch(row, { passphrase: e.target.value, repeat: draft ? row.repeat : e.target.value })
                    }
                  />
                  {draft && row.passphrase && (
                    <Input
                      type="password"
                      className="h-8"
                      value={row.repeat}
                      autoComplete="new-password"
                      placeholder={l("确认同步密码", "Confirm sync password")}
                      onChange={(e) => patch(row, { repeat: e.target.value })}
                    />
                  )}
                  {row.passphrase !== row.repeat && (
                    <p className="text-xs text-rose-500">{l("两次密码不一致", "Passwords do not match")}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {adding ? (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
          <div className="flex gap-2">
            <Input
              autoFocus
              aria-label={l("配置名称", "Profile name")}
              placeholder={l("新配置名称", "New profile name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              variant="ghost"
              aria-label={l("取消新建", "Cancel new profile")}
              className="size-10 shrink-0 p-0"
              onClick={() => setAdding(false)}
            >
              <X size={15} />
            </Button>
          </div>
          {invalid && (
            <p className="text-xs text-rose-500">
              {l("名称重复或包含无效字符", "Duplicate or invalid name")}
            </p>
          )}
          <div className="flex gap-2">
            <Select
              aria-label={l("配置来源", "Profile source")}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="current">{l("从当前本机配置创建", "Use current local hosts")}</option>
              <option value="blank">{l("创建空白配置", "Start blank")}</option>
              {remote?.map((p) => (
                <option key={p.name} value={"copy:" + p.name}>
                  {l("复制自 ", "Copy from ") + p.name}
                </option>
              ))}
            </Select>
            <Button className="shrink-0" disabled={!title || invalid || busy} onClick={add}>
              {l("添加", "Add")}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="ghost"
          className="h-8 px-2 text-xs text-blue-600 dark:text-blue-400"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          <Plus size={14} />
          {l("新建配置", "New profile")}
        </Button>
      )}
      {choices.some((c) => c.encrypted) && (
        <p className="text-xs leading-5 text-slate-500">
          {l(
            "同步密码由 Windows 账户保护。请妥善保管，忘记后无法恢复。",
            "Passwords are protected by Windows and cannot be recovered if lost.",
          )}
        </p>
      )}
    </div>
  );
}

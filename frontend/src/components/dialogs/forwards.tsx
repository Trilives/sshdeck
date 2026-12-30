import { Hash, LoaderCircle, Network, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { cn, hostEndpoint } from "../../lib/utils";
import type { Forward, Host, Language } from "../../types";
import { HostForwards, type ForwardActions } from "../HostForwards";
import { Button } from "../ui/button";
import { Card, CardDescription, CardTitle } from "../ui/card";
import { Input } from "../ui/input";

function ForwardModal({ titleId, onClose, compact, children }: {
  titleId: string;
  onClose?: () => void;
  compact?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
      className={cn("m-auto w-full rounded-2xl bg-transparent p-0 text-inherit shadow-float backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm", compact ? "max-w-md" : "max-w-[54rem]")}
    >
      {children}
    </dialog>
  );
}

export function HostForwardsDialog({ language, host, actions, onClose, children }: {
  language: Language;
  host: Host;
  actions: ForwardActions;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const title = `${t(language, "portForwarding")} — ${host.name}`;
  const endpoint = hostEndpoint(host);
  return (
    <ForwardModal titleId={titleId} onClose={onClose}>
      <Card className="border-blue-200 bg-white dark:border-blue-900 dark:bg-slate-950">
        <header className="mb-4 flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300">
            <Network size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <CardTitle id={titleId} className="truncate" title={title}>{title}</CardTitle>
            <CardDescription className="truncate" title={endpoint}>{endpoint}</CardDescription>
          </div>
          <Button variant="ghost" className="size-8 shrink-0 p-0" aria-label={t(language, "close")} onClick={onClose}>
            <X size={18} aria-hidden />
          </Button>
        </header>
        <HostForwards language={language} host={host} actions={actions} />
      </Card>
      {/* The native modal makes notifications outside it inaccessible. */}
      {children}
    </ForwardModal>
  );
}

export function ChangePortDialog({ language, host, forward, onClose, onSave }: {
  language: Language;
  host: Host;
  forward: Forward;
  onClose: () => void;
  onSave: (port: number) => Promise<void>;
}) {
  const titleId = useId();
  const hintId = useId();
  const [value, setValue] = useState(forward.mode === "local" ? forward.targetPort : forward.bindPort);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const port = Number(value);
  const valid = /^\d+$/.test(value) && port > 0 && port <= 65535;
  const hint = forward.mode === "dynamic" ? "changePortDynamic" : forward.mode === "remote" ? "changePortRemote" : "changePortLocal";
  const name = `${host.name} / ${forward.name}`;
  const route = `${forward.bindDisplay} → ${forward.targetDisplay}`;

  async function save() {
    if (!valid || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(port);
    } catch (err) {
      setError(String(err));
      setSaving(false);
    }
  }

  return (
    <ForwardModal compact titleId={titleId} onClose={saving ? undefined : onClose}>
      <Card className="border-blue-200 bg-white dark:border-blue-900 dark:bg-slate-950">
        <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <CardTitle id={titleId} className="flex items-center gap-2">
            <Hash size={18} className="text-blue-600 dark:text-blue-300" aria-hidden />
            {t(language, "changePort")}
          </CardTitle>
          <div className="my-4 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-900">
            <div className="truncate text-sm font-medium" title={name}>{name}</div>
            <div className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">
              <span className="uppercase">{forward.mode}</span> · {route}
            </div>
          </div>
          <label className="grid gap-2 text-sm font-medium">
            {t(language, "newPort")}
            <Input
              inputMode="numeric"
              autoComplete="off"
              value={value}
              readOnly={saving}
              aria-describedby={hintId}
              aria-invalid={!valid}
              onFocus={(event) => event.target.select()}
              onChange={(event) => { setValue(event.target.value.trim()); setError(""); }}
            />
          </label>
          <div id={hintId} className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
            {t(language, hint)} {t(language, forward.status === "running" ? "portReconnect" : "portStayStopped")}
            {(!valid || error) && (
              <p role="alert" className="mt-1 break-words text-rose-600 dark:text-rose-400">
                {error || t(language, "portRange")}
              </p>
            )}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>{t(language, "cancel")}</Button>
            <Button type="submit" disabled={saving || !valid}>
              {saving && <LoaderCircle size={15} className="animate-spin" aria-hidden />}
              {t(language, "save")}
            </Button>
          </div>
        </form>
      </Card>
    </ForwardModal>
  );
}

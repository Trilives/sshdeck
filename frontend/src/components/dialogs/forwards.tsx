import { Network, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { t } from "../../i18n";
import { hostEndpoint } from "../../lib/utils";
import type { Host, Language } from "../../types";
import { HostForwards, type ForwardActions } from "../HostForwards";
import { Button } from "../ui/button";
import { Card, CardDescription, CardTitle } from "../ui/card";

export function HostForwardsDialog({ language, host, actions, onClose, children }: {
  language: Language;
  host: Host;
  actions: ForwardActions;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const title = `${t(language, "portForwarding")} — ${host.name}`;
  const endpoint = hostEndpoint(host);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto w-full max-w-3xl rounded-2xl bg-transparent p-0 text-inherit shadow-float backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm"
    >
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
    </dialog>
  );
}

import { Plus, Power } from "lucide-react";
import { t } from "../i18n";
import type { Forward, Host, Language } from "../types";
import { ForwardRow } from "./ForwardRow";
import { Button } from "./ui/button";

export interface ForwardActions {
  onNewForward: (host: Host) => void;
  onDisconnectHost: (host: Host) => void;
  onConnectForward: (host: Host, forward: Forward) => void;
  onDisconnectForward: (host: Host, forward: Forward) => void;
  onOpenForwardWeb: (forward: Forward) => void;
  onChangePort: (host: Host, forward: Forward) => void;
  onEditForward: (host: Host, forward: Forward) => void;
  onDeleteForward: (host: Host, forward: Forward) => void;
}

export function HostForwards({ language: lang, host, actions }: {
  language: Language;
  host: Host;
  actions: ForwardActions;
}) {
  const forwards = host.forwards ?? [];
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={() => actions.onNewForward(host)}>
          <Plus size={15} />
          {t(lang, "newForward")}
        </Button>
        <Button variant="secondary" onClick={() => actions.onDisconnectHost(host)} disabled={!forwards.some((item) => item.status === "running")}>
          <Power size={15} />
          {t(lang, "stopAll")}
        </Button>
      </div>

      {forwards.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400 dark:border-slate-800 dark:text-slate-500">
          {t(lang, "noForwards")}
        </p>
      ) : (
        <div className="forward-rules grid max-h-64 auto-rows-max grid-cols-1 gap-2 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
          {forwards.map((forward) => (
            <ForwardRow
              key={forward.id}
              language={lang}
              forward={forward}
              onConnect={() => actions.onConnectForward(host, forward)}
              onDisconnect={() => actions.onDisconnectForward(host, forward)}
              onOpenWeb={() => actions.onOpenForwardWeb(forward)}
              onChangePort={() => actions.onChangePort(host, forward)}
              onEdit={() => actions.onEditForward(host, forward)}
              onDelete={() => actions.onDeleteForward(host, forward)}
            />
          ))}
        </div>
      )}
    </>
  );
}

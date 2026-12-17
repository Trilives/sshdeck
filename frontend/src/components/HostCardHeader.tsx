import { ChevronDown, ChevronRight, Pin, PinOff, Server } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { cn } from "../lib/utils";
import type { Host, Language } from "../types";
import { Button } from "./ui/button";

export function HostCardHeader(props: {
  language: Language;
  host: Host;
  expanded: boolean;
  compact: boolean;
  summary: ReactNode;
  dragHandle?: ReactNode;
  onToggle: () => void;
  onTogglePin: () => void;
}) {
  const lang = props.language;
  const endpoint = `${props.host.sshUser ? `${props.host.sshUser}@` : ""}${props.host.sshHost || "?"}:${props.host.sshPort || "22"}`;

  return (
    <div className={cn(
      "flex w-full items-center gap-2 pr-4 transition hover:bg-slate-50 dark:hover:bg-slate-900",
      props.compact && "gap-1 pr-2",
    )}>
      <button
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className={cn("flex min-w-0 flex-1 items-center gap-3 px-5 py-4 text-left", props.compact && "gap-2 px-3 py-2.5")}
      >
        {props.expanded ? <ChevronDown size={18} className="shrink-0 text-slate-400" /> : <ChevronRight size={18} className="shrink-0 text-slate-400" />}
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
          <Server size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span title={props.host.name} className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{props.host.name}</span>
            {props.host.pinned && (
              <span title={t(lang, "pinned")} className="shrink-0 text-blue-600 dark:text-blue-300">
                <Pin size={13} className="fill-current" aria-label={t(lang, "pinned")} role="img" />
              </span>
            )}
          </div>
          <div title={endpoint} className="truncate text-xs text-slate-500 dark:text-slate-400">{endpoint}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-slate-500 empty:hidden dark:text-slate-400">{props.summary}</div>
      </button>
      <Button
        variant="ghost"
        onClick={props.onTogglePin}
        aria-label={t(lang, props.host.pinned ? "unpin" : "pin")}
        title={t(lang, props.host.pinned ? "unpin" : "pin")}
      >
        {props.host.pinned ? (
          <PinOff size={15} className="text-slate-400" />
        ) : (
          <Pin size={15} className="text-blue-600 dark:text-blue-300" />
        )}
      </Button>
      {props.dragHandle}
    </div>
  );
}

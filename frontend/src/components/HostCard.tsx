import type { ReactNode } from "react";
import { HostForwards, type ForwardActions } from "./HostForwards";
import { HostCardHeader } from "./HostCardHeader";
import type { RenderHostCard } from "./SortableHostList";
import { t } from "../i18n";
import type { Host, Language } from "../types";

export function HostCard(props: {
  language: Language;
  host: Host;
  expanded: boolean;
  compact: boolean;
  renderCard: RenderHostCard;
  dragHandle?: ReactNode;
  onToggle: () => void;
  onTogglePin: () => void;
  forwardActions: ForwardActions;
}) {
  const lang = props.language;
  const forwards = props.host.forwards ?? [];
  const runningCount = forwards.filter((item) => item.status === "running").length;
  return props.renderCard(
      <HostCardHeader
        language={lang}
        host={props.host}
        expanded={props.expanded}
        compact={props.compact}
        dragHandle={props.dragHandle}
        summary={(
          <>
            {runningCount > 0 && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                {runningCount} {t(lang, "runningCount")}
              </span>
            )}
            {!props.compact && <span>{forwards.length} {t(lang, "forwardsCount")}</span>}
          </>
        )}
        onToggle={props.onToggle}
        onTogglePin={props.onTogglePin}
      />,

      props.expanded && (
        <div className="host-detail-content min-w-0 border-t border-slate-200 px-5 py-4 dark:border-slate-800">
          <HostForwards language={lang} host={props.host} actions={props.forwardActions} />
        </div>
      ),
  );
}

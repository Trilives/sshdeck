import { Card } from "../components/ui/card";
import { PageHeader } from "../components/PageHeader";
import type { ForwardActions } from "../components/HostForwards";
import { HostCard } from "../components/HostCard";
import { SortableHostList } from "../components/SortableHostList";
import { t } from "../i18n";
import type { Host, Language } from "../types";

export function PortForwardingPage(props: {
  language: Language;
  hosts: Host[];
  autoSortHosts: boolean;
  twoColumnHosts: boolean;
  onMoveHost: (id: string, targetId: string) => Promise<boolean>;
  expandedIds: Set<string>;
  onToggle: (hostId: string) => void;
  onTogglePin: (host: Host) => void;
  forwardActions: ForwardActions;
}) {
  const lang = props.language;
  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader page="forwarding">{t(lang, "configTitle")}</PageHeader>
      {props.hosts.length === 0 ? (
        <Card className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {t(lang, "noForwardingHosts")}
        </Card>
      ) : (
        <SortableHostList
          hosts={props.hosts}
          language={lang}
          autoSort={props.autoSortHosts}
          twoColumn={props.twoColumnHosts}
          expandedIds={props.expandedIds}
          anchorPrefix="forwarding-host-"
          onMove={props.onMoveHost}
        >
          {(host, renderCard, dragHandle) => (
            <HostCard
              language={lang}
              host={host}
              dragHandle={dragHandle}
              compact={props.twoColumnHosts}
              renderCard={renderCard}
              expanded={props.expandedIds.has(host.id)}
              onToggle={() => props.onToggle(host.id)}
              onTogglePin={() => props.onTogglePin(host)}
              forwardActions={props.forwardActions}
            />
          )}
        </SortableHostList>
      )}
    </div>
  );
}

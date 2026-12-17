import { useId, type ReactNode } from "react";

export function SettingToggle(props: {
  actions?: ReactNode;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const descriptionId = useId();
  return (
    <div className="grid grid-cols-[160px_1fr] gap-4 text-sm">
      <span className="pt-0.5 font-medium text-slate-600 dark:text-slate-300">{props.label}</span>
      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <label className="relative inline-flex cursor-pointer items-center has-[:disabled]:cursor-default has-[:disabled]:opacity-50">
            <input
              type="checkbox"
              role="switch"
              className="peer sr-only"
              aria-label={props.label}
              aria-describedby={descriptionId}
              checked={props.checked}
              disabled={props.disabled}
              onChange={(event) => props.onChange(event.target.checked)}
            />
            <span className="h-5 w-9 rounded-full bg-slate-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-blue-600 peer-checked:after:translate-x-4 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 dark:bg-slate-700" />
          </label>
          {props.actions}
        </div>
        <p id={descriptionId} className="whitespace-pre-line text-slate-500 dark:text-slate-400">
          {props.description}
        </p>
      </div>
    </div>
  );
}

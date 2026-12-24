import { useT } from "@/lib/i18n";

import * as base from "./base";
import type { DateFieldProps, HeaderActionsProps, SegmentedControlProps, ToggleProps } from "./types";

export * from "./base";

// The same controls with their wording in the language chosen in Settings.

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>) {
  const t = useT();
  return <base.SegmentedControl {...props} options={props.options.map((option) => ({ ...option, label: t(option.label) }))} />;
}

export function Toggle(props: ToggleProps) {
  const t = useT();
  return <base.Toggle {...props} label={t(props.label)} detail={props.detail ? t(props.detail) : undefined} />;
}

export function DateField(props: DateFieldProps) {
  const t = useT();
  return <base.DateField {...props} label={t(props.label)} />;
}

export function HeaderActions(props: HeaderActionsProps) {
  const t = useT();
  const actions = props.actions.map((action) =>
    action.menu ? { ...action, label: t(action.label), menu: action.menu.map((item) => ({ ...item, label: t(item.label) })) } : { ...action, label: t(action.label) },
  );
  return <base.HeaderActions {...props} actions={actions} />;
}

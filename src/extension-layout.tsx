import type { ActionProps, GroupProps, SidebarLayoutProps, SlotProps, ValueProps } from './extension-layout-api';

// Public @nimrod/layout exports only. These are placeholders, never live host nodes.
export function Slot(props: SlotProps) {
  const node = document.createElement('nimrod-slot');
  node.setAttribute('name', props.name);
  return node;
}

export function SidebarLayout(props: SidebarLayoutProps) {
  return <div class={props.class} data-nimrod-sidebar-layout="" data-nimrod-sidebar-side={props.side ?? 'left'}>
    {props.children}
  </div>;
}

export function Action(props: ActionProps) {
  return <button type="button" class={props.class} data-nimrod-action={props.name}>{props.children}</button>;
}

function bindings(props: GroupProps | ValueProps) {
  return {
    class: props.class,
    'data-nimrod-part': props.part,
    'data-nimrod-title': props.title,
    'data-nimrod-visible': props.visible,
  };
}

export function Value(props: ValueProps) {
  return <span {...bindings(props)} data-nimrod-text={String(props.name)} />;
}

export function Group(props: GroupProps) {
  return props.as === 'div'
    ? <div {...bindings(props)}>{props.children}</div>
    : <span {...bindings(props)}>{props.children}</span>;
}

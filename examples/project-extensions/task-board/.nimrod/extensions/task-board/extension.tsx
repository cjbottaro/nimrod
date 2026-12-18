import { defineExtension } from '@nimrod/sdk';
import { createSignal, For } from 'solid-js';
import {
  ActionButton, Badge, Column, ItemDetail, ItemTitle, RefreshButton, Row,
  SessionAge, SessionHarness, SessionName, SessionStatus,
  type ExtensionViews,
} from '@nimrod/ui';
import { tasks } from './tasks';
import './board.css';

const ui: ExtensionViews = {
  Collection(props) {
    const [group, setGroup] = createSignal('');
    const groups = () => ['', ...new Set(props.rows.map(row => row.item.group))];
    return (
      <section class="task-board-panel">
        <Row class="task-board-toolbar">
          <Badge>{props.attention}/{props.count} in focus</Badge>
          <ActionButton action="focus-next" />
          <RefreshButton />
        </Row>
        <label>Group <select aria-label="Task group" value={group()} onChange={event => {
          props.cancelNavigation(); setGroup(event.currentTarget.value);
        }}><For each={groups()}>{name => <option value={name}>{name || 'All'}</option>}</For></select></label>
        {props.error && <p role="status">{props.error}</p>}
        <For each={props.rows.filter(row => !group() || row.item.group === group())}>{row => (
          <section class="task-board-item">
            <button type="button" aria-busy={row.creating} onClick={() => void props.createSession(row.item.id)}>
              {row.item.title} · {row.item.detail}
              {typeof row.item.data?.estimateMinutes === 'number' && <Badge>{row.item.data.estimateMinutes} min</Badge>}
              {row.item.attention && <Badge class="task-board-focus">In focus</Badge>}
            </button>
            <For each={row.sessions}>{session => <button type="button" aria-current={session.selected ? 'true' : undefined}
              aria-busy={session.opening} onClick={() => void props.openSession(row.item.id, session.id)}>
              {session.label} · {session.harness}{session.model ? ` · ${session.model}` : ''}
              <small> · {session.status.label}</small>
            </button>}</For>
          </section>
        )}</For>
      </section>
    );
  },
  Toolbar(props) {
    return (
      <Row class="task-board-toolbar">
        <Badge>{props.attention}/{props.count} in focus</Badge>
        <ActionButton action="focus-next" />
        <RefreshButton />
      </Row>
    );
  },
  Item(props) {
    const estimate = () => {
      const minutes = props.item.data?.estimateMinutes;
      return typeof minutes === 'number' ? `${minutes} min` : undefined;
    };
    return (
      <Column>
        <Row>
          <ItemTitle />
          {props.item.attention && <Badge class="task-board-focus">In focus</Badge>}
        </Row>
        <Row>
          <ItemDetail />
          {estimate() && <Badge>{estimate()}</Badge>}
        </Row>
      </Column>
    );
  },
  Session() {
    return (
      <Row class="task-board-session">
        <SessionStatus />
        <SessionName />
        <small><SessionAge /><SessionHarness /></small>
      </Row>
    );
  },
};

export default defineExtension({
  activate() {
    let focus = 0;
    return {
      ui,
      list: () => tasks.map((task, index) => ({ ...task, attention: index === focus })),
      actions: {
        'focus-next'() {
          focus = (focus + 1) % tasks.length;
          return { refresh: true };
        },
        refresh() { return { refresh: true }; },
      },
    };
  },
});

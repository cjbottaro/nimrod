import { defineExtension } from '@nimrod/sdk';
import {
  ActionButton, Badge, Column, ItemDetail, ItemTitle, RefreshButton, Row,
  SessionAge, SessionHarness, SessionName, SessionStatus,
  type ExtensionViews,
} from '@nimrod/ui';
import { tasks } from './tasks';
import './board.css';

const ui: ExtensionViews = {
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

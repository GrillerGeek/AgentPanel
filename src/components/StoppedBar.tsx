import { programName } from "../state/agentRuntime";
import { useStore } from "../state/store";
import { Button } from "./Button";
import { Icon } from "./Icon";

/**
 * Says below a restored terminal that the agent in it stopped with the app, and
 * offers to start it again. Typing in the terminal dismisses it too.
 */
export function StoppedBar({ paneId, connected, historyRestored, onDismiss }: {
  paneId: string;
  /** The pane's shell is there to run a command. */
  connected: boolean;
  /** The terminal shows the text saved from last time. */
  historyRestored: boolean;
  onDismiss: () => void;
}) {
  const pane = useStore((s) => s.terminals.flatMap((t) => t.panes).find((p) => p.id === paneId));
  const restartAgent = useStore((s) => s.restartAgent);
  const dismissStopped = useStore((s) => s.dismissStopped);
  if (!pane?.stopped || !pane.lastAgentCommand) return null;

  const name = programName(pane.lastAgentCommand);
  return (
    <div className="stopped-bar">
      <span className="stopped-bar-text" role="status">
        {name} stopped when AgentPanel closed.{historyRestored && " The text above is history."}
      </span>
      <Button disabled={!connected} title={`Runs ${pane.lastAgentCommand}`} onClick={() => restartAgent(paneId)}>
        Start {name} again
      </Button>
      <Button
        variant="quiet"
        className="stopped-bar-close"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={() => { dismissStopped(paneId); onDismiss(); }}
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}

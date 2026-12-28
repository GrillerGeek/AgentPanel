import { useEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { sessionStatusText } from "../state/activity";
import { programName } from "../state/agentRuntime";
import { checkStarted, reviewTargets, useStore, type ReviewTarget } from "../state/store";
import { parseDraftKey } from "../lib/diffDrafts";
import { useEscapeToClose } from "../lib/useEscapeToClose";
import { Button } from "./Button";
import { Icon } from "./Icon";

/** How long to wait for a started agent before offering to start it again. */
const START_WAIT_MS = 10_000;

/** Sends a worktree's `count` unsent review comments to one of its agents: straight away if one
 *  runs, after a choice if several do. If none does, it starts one instead. */
export function SendReview({ worktreeId, count }: { worktreeId: string; count: number }) {
  // These change most of what `reviewTargets` reads, and the timer covers the rest.
  useStore((s) => s.terminals);
  useStore((s) => s.agentStatus);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(() => {
      refresh();
      for (const t of reviewTargets(useStore.getState(), worktreeId)) {
        if (t.starting) void checkStarted(t.paneId).then(refresh);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [worktreeId]);
  const targets = reviewTargets(useStore.getState(), worktreeId);

  const startCommand = useStore((s) => s.settings.agentCommands[0]);
  const drafts = useStore((s) => Object.keys(s.diffDrafts).filter((key) => parseDraftKey(key)?.worktreeId === worktreeId).length);
  const sendReviewToAgent = useStore((s) => s.sendReviewToAgent);
  const runAgentInActive = useStore((s) => s.runAgentInActive);

  const buttonRef = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [starting, setStarting] = useState(false);
  const several = targets.length > 1;
  const none = targets.length === 0;
  useEffect(() => { if (!several) setChoosing(false); }, [several]);
  useEffect(() => {
    if (!starting) return;
    if (!none) { setStarting(false); return; }
    const timer = setTimeout(() => setStarting(false), START_WAIT_MS);
    return () => clearTimeout(timer);
  }, [starting, none]);

  const send = (paneId: string) => {
    setChoosing(false);
    void sendReviewToAgent(worktreeId, paneId);
  };
  const variant = count ? "primary" : "standard";
  const starts = none && count > 0 && !!startCommand;
  const agent = (targets.length === 1 && targets[0].agent) || "agent";
  const isStarting = none ? starting : !several && targets[0].starting;

  return (
    <>
      {drafts > 0 && <span className="send-drafts">{drafts} draft{drafts === 1 ? "" : "s"} not included</span>}
      {count > 0 && isStarting ? (
        <Button variant={variant} disabled>Starting {none ? programName(startCommand) : agent}…</Button>
      ) : starts ? (
        <Button
          variant={variant}
          title={`Run "${startCommand}" in this worktree. Send the comments once it is ready.`}
          onClick={() => {
            setStarting(true);
            runAgentInActive(startCommand, worktreeId);
          }}
        >
          Start {programName(startCommand)} to send
        </Button>
      ) : (
        <div className="send-review">
          <Button
            ref={buttonRef}
            variant={variant}
            disabled={count === 0 || none}
            title={none && count > 0 ? "Start an agent in this worktree first" : "Insert every unsent comment into the agent's terminal"}
            aria-haspopup={several ? "menu" : undefined}
            aria-expanded={several ? choosing : undefined}
            onClick={(e) => {
              if (several) setChoosing(true);
              else if (e.detail < 2) send(targets[0].paneId); // not again on a double-click
            }}
          >
            Send {count || ""} to {agent}
            {several && <Icon name="down" />}
          </Button>
          {several && choosing && (
            <AgentMenu
              targets={targets}
              onChoose={send}
              onClose={() => {
                setChoosing(false);
                buttonRef.current?.focus();
              }}
            />
          )}
        </div>
      )}
    </>
  );
}

/** Sends one comment once more, with the same choice of agent. */
export function SendAgain({ worktreeId, commentId }: { worktreeId: string; commentId: string }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  /** the agents to choose from, while the menu is open */
  const [choices, setChoices] = useState<ReviewTarget[] | null>(null);
  const send = (paneId: string) => {
    setChoices(null);
    void useStore.getState().sendReviewToAgent(worktreeId, paneId, commentId);
  };
  return (
    <div className="send-review">
      <Button
        ref={buttonRef}
        variant="quiet"
        aria-expanded={choices ? true : undefined}
        onClick={(e) => {
          if (e.detail > 1) return; // not again on a double-click
          const targets = reviewTargets(useStore.getState(), worktreeId);
          if (targets.length > 1) setChoices(targets);
          else if (targets.length === 1) send(targets[0].paneId);
          else useStore.getState().pushToast("No agent is running in this worktree. Start one, then send the comment again.", "info");
        }}
      >
        Send again
      </Button>
      {choices && (
        <AgentMenu
          targets={choices}
          onChoose={send}
          onClose={() => {
            setChoices(null);
            buttonRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function AgentMenu({ targets, onChoose, onClose }: {
  targets: ReviewTarget[];
  onChoose: (paneId: string) => void;
  onClose: () => void;
}) {
  const backdropRef = useEscapeToClose<HTMLDivElement>(onClose);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => menuRef.current?.querySelector("button")?.focus(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") onClose();
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const items = [...menuRef.current!.querySelectorAll("button")];
    const at = items.findIndex((item) => item === document.activeElement);
    items[(at + step + items.length) % items.length].focus();
  };

  return (
    <>
      <div ref={backdropRef} className="ctx-menu-backdrop" onClick={onClose} />
      <div ref={menuRef} className="send-menu" role="menu" aria-label="Send to" onKeyDown={onKeyDown}>
        {targets.map((t) => (
          <button key={t.paneId} type="button" role="menuitem" tabIndex={-1} onClick={() => onChoose(t.paneId)}>
            <span className={`agent-dot agent-${t.state}`} aria-hidden />
            <span className="send-menu-tab">{t.label}</span>
            <span className="send-menu-state">{t.starting ? "Starting" : sessionStatusText(t.state)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

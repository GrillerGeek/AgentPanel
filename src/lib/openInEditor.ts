import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../state/store";

/** Open a local worktree with the command from Settings, and say so if it can't be run. */
export function openInEditor(command: string, path: string): void {
  invoke("open_in_editor", { command, path }).catch((err) => {
    console.error("open_in_editor failed", err);
    useStore.getState().pushToast(`Couldn't run "${command}" — is it on your PATH?`, "error");
  });
}

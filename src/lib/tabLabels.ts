/**
 * Base tab label. The branch/worktree is already shown permanently in the tab-bar
 * context chip on the left, so we don't repeat it on each tab:
 *  - a default tab (title == branch)        -> "Terminal" (generic)
 *  - an agent tab  (title == "branch · cmd")-> "cmd"      (generic)
 *  - a custom-renamed tab                   -> shown as-is (not generic)
 *
 * `generic` labels get numbered when several share the same text; custom names
 * are left exactly as the user typed them.
 */
function labelInfo(title: string, branch?: string): { text: string; generic: boolean } {
  if (!branch) return { text: title, generic: false };
  if (title === branch) return { text: "Terminal", generic: true };
  const prefix = `${branch} · `;
  if (title.startsWith(prefix)) return { text: title.slice(prefix.length), generic: true };
  return { text: title, generic: false };
}

/** Resolve display labels for a worktree's tabs, numbering repeated generic ones. */
export function displayLabels(titles: string[], branch?: string): string[] {
  const infos = titles.map((t) => labelInfo(t, branch));
  const counts = new Map<string, number>();
  for (const i of infos) if (i.generic) counts.set(i.text, (counts.get(i.text) ?? 0) + 1);
  const seen = new Map<string, number>();
  return infos.map((i) => {
    if (i.generic && (counts.get(i.text) ?? 0) > 1) {
      const n = (seen.get(i.text) ?? 0) + 1;
      seen.set(i.text, n);
      return `${i.text} ${n}`;
    }
    return i.text;
  });
}

/** The ids that tie a tab in the tab bar to its terminal area. */
export const tabElementId = (tabId: string) => `tab-${tabId}`;
export const tabPanelId = (tabId: string) => `tabpanel-${tabId}`;

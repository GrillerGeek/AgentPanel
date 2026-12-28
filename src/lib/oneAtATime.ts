/** Starts `work`, which must not fail. Calls while it runs make it run once more after
 *  that, however many there are, so that the last one is never lost. */
export function oneAtATime(work: () => Promise<void>): () => void {
  let running = false;
  let again = false;
  return async () => {
    again = true;
    if (running) return;
    running = true;
    while (again) {
      again = false;
      await work();
    }
    running = false;
  };
}

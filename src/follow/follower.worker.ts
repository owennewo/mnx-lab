/** The follower off the main thread, so that following a long score never costs the picture a frame. One worker, one `Start`. */
import type { HeardNote, Start } from './contract.ts';
import { TrackingFollower } from './trackingFollower.ts';

export type FollowerMessage = { readonly start: Start } | { readonly until: number; readonly notes: readonly HeardNote[] };

const scope = self as unknown as { onmessage: ((event: MessageEvent<FollowerMessage>) => void) | null; postMessage(message: unknown): void };
let follower: TrackingFollower | null = null;
scope.onmessage = ({ data }) => {
  if ('start' in data) follower = new TrackingFollower(data.start);
  else if (follower) scope.postMessage(follower.hear(data.until, data.notes));
};

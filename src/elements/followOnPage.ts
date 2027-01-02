/**
 * The page as a view of somebody playing along (docs/play-along.md): the notes where they are light and the page scrolls with
 * them, as they do for the synth. Unsure of the place, the lights are grey, and so are those of another place they may be.
 * A take's beat is drawn over them (./targetOnPage.ts). A press on the page sends whoever plays there.
 */
import { litAt } from '../playalong/lit.ts';
import type { FollowSession } from './followSession.ts';
import type { PageLead } from './playbackHost.ts';
import { pageBeats, type PageBeat } from './targetOnPage.ts';

/** More doubt than this shows. */
const UNSURE = 0.5;
/** A place this likely is worth lighting too. */
const LIKELY = 0.2;

/** Give the page to whoever is playing along, until the function returned is called. */
export function followOnPage(session: FollowSession, page: { lead(lead: PageLead | null): void; beat(beat: PageBeat | null): void }): () => void {
  let lit: ReturnType<typeof litAt> | null = null, beats: ReturnType<typeof pageBeats> | null = null, of: unknown = null, said = '';
  const show = () => {
    const { timeline, performance, document, following: { cursor, target } } = session;
    if (!timeline || !performance || !document) { of = null; page.beat(null); if (said) { said = ''; page.lead(null); } return; }
    if (of !== performance) { of = performance; lit = litAt(performance, document); beats = pageBeats(timeline, performance); said = ''; }
    page.beat(target && beats!(target.picture, cursor));
    const highlight = lit!(cursor.beat), maybe = cursor.ghosts.filter(g => g.alpha > LIKELY).flatMap(g => lit!(g.beat)), unsure = !cursor.waiting && cursor.doubt > UNSURE;
    const now = JSON.stringify([session.bar, unsure, highlight, maybe]);
    if (now === said) return;
    said = now;
    page.lead({ ordinal: session.bar, highlight: [...highlight], maybe, unsure, goTo: bar => session.goTo(bar) });
  };
  const hide = session.show({ frame: show, moving: false });
  show();
  return () => { hide(); page.beat(null); page.lead(null); };
}

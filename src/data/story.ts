/**
 * The frame the game is played inside.
 *
 * An idle RPG asks for hours of unattended time; without a reason to be in
 * these zones the loop is a number going up next to a picture of a wolf. The
 * beats here are short on purpose - one card on arrival, never blocking - but
 * they give every zone a reason to exist and the run an ending to reach.
 */

export interface StoryBeat {
  /** Zone this beat plays on first arrival, or '' for the prologue. */
  zone: string;
  /** Chapter number shown on the card; the prologue is 0. */
  chapter: number;
  title: string;
  body: string;
  /** What the player is being asked to do here, in one line. */
  objective: string;
}

export const PROLOGUE: StoryBeat = {
  zone: '',
  chapter: 0,
  title: 'story.prologue.title',
  body: 'story.prologue.body',
  objective: 'story.prologue.objective',
};

export const CHAPTERS: StoryBeat[] = [
  { zone: 'meadows', chapter: 1, title: 'story.meadows.title', body: 'story.meadows.body',
    objective: 'story.meadows.objective' },
  { zone: 'thornwood', chapter: 2, title: 'story.thornwood.title', body: 'story.thornwood.body',
    objective: 'story.thornwood.objective' },
  { zone: 'crypt', chapter: 3, title: 'story.crypt.title', body: 'story.crypt.body',
    objective: 'story.crypt.objective' },
  { zone: 'wastes', chapter: 4, title: 'story.wastes.title', body: 'story.wastes.body',
    objective: 'story.wastes.objective' },
  { zone: 'frostpeak', chapter: 5, title: 'story.frostpeak.title', body: 'story.frostpeak.body',
    objective: 'story.frostpeak.objective' },
  { zone: 'abyss', chapter: 6, title: 'story.abyss.title', body: 'story.abyss.body',
    objective: 'story.abyss.objective' },
  { zone: 'spire', chapter: 7, title: 'story.spire.title', body: 'story.spire.body',
    objective: 'story.spire.objective' },
  { zone: 'throne', chapter: 8, title: 'story.throne.title', body: 'story.throne.body',
    objective: 'story.throne.objective' },
];

export const EPILOGUE: StoryBeat = {
  zone: 'throne',
  chapter: 9,
  title: 'story.epilogue.title',
  body: 'story.epilogue.body',
  objective: 'story.epilogue.objective',
};

export const BEAT_BY_ZONE: Record<string, StoryBeat> =
  Object.fromEntries(CHAPTERS.map((c) => [c.zone, c]));

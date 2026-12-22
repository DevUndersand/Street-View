/**
 * Built-in starter city content (GDD §10, TDD §13).
 *
 * The city is fixed: one named city with a built-in premise, style guide and
 * opening instructions. Only its place library is editable; the starter
 * destinations here seed that library on first run. They are cast-agnostic —
 * no fixed residents — and the apartment is never part of the library (it is
 * defined per run in the New Game wizard).
 */

import { CITY_TAG, DEFAULT_CITY_NAME } from '@/city/cityTag';

export interface DefaultPlace {
  id: string;
  name: string;
  backdrop: string;
  icon: string;
  color: string;
  summary: string;
  description: string;
}

export interface DefaultCityContent {
  cityName: string;
  premise: string;
  styleGuide: string;
  openingInstructions: string;
  places: DefaultPlace[];
}

export const DEFAULT_CITY: DefaultCityContent = {
  cityName: DEFAULT_CITY_NAME,
  premise: `You have just moved to ${CITY_TAG} — a riverside city of old brick, late trams and amber windows that stay lit long after midnight. You arrive with the keys to an empty apartment and $5,000 to your name. The rent will come due, the streets are full of strangers, and from here the life you build is yours to choose.`,
  styleGuide:
    'Voice & tense: second person, present tense for narration (“You step off the tram…”). Dialogue sits inside quoted lines and keeps each character’s own cadence; past tense only appears inside recaps.\n\n' +
    'Genre & mood: grounded urban romance and everyday drama, warm and a little nocturnal — real jobs, thin walls, late buses, small kindnesses, and the quiet weight of starting over. Humor comes from people, not quips.\n\n' +
    'Prose rules: concrete, sensory detail over abstract summary (rain on a window, bread at closing time). Keep paragraphs short and readable, and let silences and small gestures carry feeling. Never name a stat, meter, dollar amount or game mechanic in narration or dialogue.\n\n' +
    'What to avoid: purple prose, melodrama, moralizing, brand-name clutter, and narrating the protagonist’s private feelings or decisions as settled facts — describe the city and what happens, then leave room for the player to answer.',
  openingInstructions: `Write the protagonist’s first morning in the new apartment as 3–5 short paragraphs of second-person, present-tense narration: half-unpacked boxes, bare walls, a borrowed lamp, a kettle if they thought to bring one, and the sound of ${CITY_TAG} waking outside. Let two or three specific details from the street below pull them toward the window — a tram bell, a café sign, a neighbour’s radio. End with the day open in front of them and a small nudge out the door. Do not introduce any named characters, no dialogue, and no decisions made on the protagonist’s behalf.`,
  places: [
    {
      id: 'corner_cafe',
      name: 'The Corner Café',
      backdrop: 'cafe',
      icon: 'coffee',
      color: '#e0a066',
      summary:
        'A corner café with a window seat, good coffee and a radio singing over the espresso machine.',
      description:
        'The Corner Café sits on the ground floor of a narrow brick building where two streets meet at an awkward angle. Inside there are scuffed wooden tables, a long window counter that catches the afternoon light, and a radio that stays tuned to jazz on Fridays. Regulars leave books on the shelf by the door. The owner knows most people’s orders and asks few questions.',
    },
    {
      id: 'old_town_diner',
      name: 'The Old Town Diner',
      backdrop: 'diner',
      icon: 'diner',
      color: '#e58e6f',
      summary: 'Late-night omelettes, bottomless coffee and a counter stool with your name on it.',
      description:
        'Fluorescent light, red vinyl booths and a griddle that has seen decades of breakfast. The Old Town Diner serves generous plates all day and most of the night; the evening crowd mixes night-shift workers, students and people in no hurry to go home. A handwritten board by the register lists the daily pies.',
    },
    {
      id: 'fifth_street_library',
      name: 'Fifth Street Library',
      backdrop: 'library',
      icon: 'book',
      color: '#8fc4dd',
      summary: 'Quiet tables upstairs; the noticeboard is good for cheap classes and flyers.',
      description:
        'Stone steps rise from Fifth Street into a hushed lobby of marble and brass. Upstairs the reading room has green lamps and long tables; the noticeboard by the stairs advertises cheap classes, gigs, rooms to rent and lost cats. The librarians are quietly helpful and the internet terminals are always warm.',
    },
    {
      id: 'fifth_street_bookshop',
      name: 'Fifth Street Bookshop',
      backdrop: 'bookshop',
      icon: 'book',
      color: '#c4a1ff',
      summary: 'A narrow secondhand bookshop with a reading nook and a resident cat.',
      description:
        'Shelves lean close together in the lamplight; creaking floorboards and the smell of old paper fill every corner. A battered armchair by the front window is the best seat on the street, usually shared with the shop cat. The owner buys and sells used books, and the half-hidden back room is full of things not yet dusted.',
    },
    {
      id: 'marlowe_park',
      name: 'Marlowe Park',
      backdrop: 'park',
      icon: 'park',
      color: '#8fe0b4',
      summary: 'A pocket park with a pond, creaky benches and cherry trees along the path.',
      description: `Tucked between apartment blocks, Marlowe Park is small enough to walk around in ten minutes and lovely enough to stay all afternoon. A pond rings with frogs on warm evenings; the path loops under cherry trees, past a chess board and a drinking fountain that half of ${CITY_TAG} seems to know is broken.`,
    },
    {
      id: 'lantern_row',
      name: 'Lantern Row',
      backdrop: 'street',
      icon: 'street',
      color: '#f2c46d',
      summary: 'The city’s lantern-lit main street — trams, shop windows and slow evening walks.',
      description:
        'Lantern Row runs from the river bridge up toward the old town, lined with amber street lamps, small shopfronts and tram stops. In the evening the windows warm up one by one and the pavement fills with people walking nowhere in particular. It is the easiest place in the city to meet someone by accident.',
    },
    {
      id: 'bellweather_lounge',
      name: 'Bellweather Lounge',
      backdrop: 'bar',
      icon: 'drink',
      color: '#e08fb3',
      summary: 'Low lights, live sets on weekends and the kind of regulars who know each other.',
      description:
        'Down a short flight of stairs off Lantern Row, the Bellweather Lounge is all velvet, low tables and amber glass. The bar serves a short list of good cocktails and cheap beer; on weekends a small stage holds jazz trios and singer-songwriters. You can sit alone at the bar without feeling lonely, or disappear into a corner booth and watch the room.',
    },
    {
      id: 'harbor_market',
      name: 'Harbor Market',
      backdrop: 'market',
      icon: 'market',
      color: '#7fd1c1',
      summary: 'Produce stalls and secondhand finds under the old harbor canopy.',
      description:
        'Every morning vendors haul crates of vegetables, flowers, bread and odds and ends beneath the iron-and-glass canopy by the harbor. It is loud, brightly lit and easy to lose an hour in; the best stalls face the water, where gulls patrol the railing and the wind carries a salt smell over the crowd.',
    },
  ],
};

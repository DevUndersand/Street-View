/**
 * Built-in starter city content: St. Clair Falls.
 *
 * A compact, walkable North American "small big city" pairing historic granite
 * and red-brick blocks with sleek glass-and-timber infill, four real seasons
 * (temperate summers, snowy winters), four optional districts for future map
 * and grouping support, 10 cast-agnostic starter destinations, and 9 annual
 * major holidays.
 *
 * The protagonist's apartment is never part of the library (it is defined per
 * run in the New Game wizard).
 */

import type { CitySeasonNotes, ImportantDate } from '@/city/calendarDates';
import { CITY_TAG, DEFAULT_CITY_NAME } from '@/city/cityTag';

export interface CityDistrict {
  id: string;
  name: string;
  summary: string;
}

export interface DefaultPlace {
  id: string;
  name: string;
  backdrop: string;
  icon: string;
  color: string;
  districtId: string;
  summary: string;
  description: string;
}

export interface DefaultCityContent {
  cityName: string;
  premise: string;
  styleGuide: string;
  openingInstructions: string;
  districts: CityDistrict[];
  seasonNotes: CitySeasonNotes;
  importantDates: ImportantDate[];
  places: DefaultPlace[];
}

export const DEFAULT_CITY: DefaultCityContent = {
  cityName: DEFAULT_CITY_NAME,
  premise: `You have just moved to ${CITY_TAG} — a compact northern river city built around a granite courthouse square, old red-brick mill blocks, and a gleaming glass-and-timber waterfront beside the falls. You arrive with the keys to an empty apartment and $5,000 to your name. It is big enough for late-night shows, good coffee, and a real skyline, yet small enough that the same familiar faces keep turning up at your gym, the market, and the corner booth down the street.`,
  styleGuide:
    'Voice & tense: second person, present tense for narration (“You cross the lower bridge…”). Dialogue sits inside quoted lines and keeps each character’s own cadence; past tense only appears inside recaps.\n\n' +
    'Genre & mood: grounded urban romance and everyday slice-of-life drama — real jobs, thin walls, crisp river air, seasonal shifts, and the quiet weight of starting over in a city small enough to feel yours. Humor comes from people, not quips.\n\n' +
    'Prose rules: concrete, sensory detail over abstract summary (river mist on glass, cold brick under gloves, espresso steam, drifting snow). Keep paragraphs short and readable, and let silences and small gestures carry feeling. Never name a stat, meter, dollar amount or game mechanic in narration or dialogue.\n\n' +
    'What to avoid: purple prose, melodrama, moralizing, brand-name clutter, and narrating the protagonist’s private feelings or decisions as settled facts — describe the city and what happens, then leave room for the player to answer.',
  openingInstructions: `Write the protagonist’s first morning in the new apartment as 3–5 short paragraphs of second-person, present-tense narration: half-unpacked boxes, bare floor, a borrowed lamp, and the distant low hum of the falls carrying inland across ${CITY_TAG}. Let two or three concrete details from the street below pull them toward the window — brick rooftops, morning light off glass, a cyclist or early coffee-goer passing the square. End with the day open in front of them and a small nudge out the door. Do not introduce any named characters, no dialogue, and no decisions made on the protagonist’s behalf.`,
  districts: [
    {
      id: 'falls_mill',
      name: 'The Falls & Mill District',
      summary:
        'Restored red-brick mills, steel footbridges, and timber boardwalks overlooking the river rapids.',
    },
    {
      id: 'market_square',
      name: 'Market Square & Old Town',
      summary:
        'Granite civic blocks, cobbled lanes, heritage storefronts, and glass-front galleries.',
    },
    {
      id: 'campus_edge',
      name: 'Campus Edge',
      summary:
        'Shaded elm streets, red-brick quads, independent shops, and the glass atrium library.',
    },
    {
      id: 'northside_path',
      name: 'Northside River Path',
      summary:
        'Leafy inner neighborhoods, apartment walk-ups, and paved running trails along the water.',
    },
  ],
  seasonNotes: {
    spring:
      'Snowmelt sends the falls roaring and fills the air with cool river mist. Crisp blue mornings give way to mild afternoons, coffee windows open early, and campus lawns come alive with blankets, joggers, and weekend pop-up book swaps.',
    summer:
      'Temperate, breezy warmth that stays comfortable instead of scorching, with long daylight past nine. Patio tables spill onto the cobblestones of Market Square, river-mist breezes cool the park paths, and outdoor concerts and weekend markets anchor every week.',
    autumn:
      `Peak ${CITY_TAG}: crimson and gold maples framing dark granite facades, cool scarf weather, and crisp river air. Cider stands, harvest fairs, and packed Friday-night basement sets give the whole city its sharpest, warmest energy.`,
    winter:
      'Real northern snow softens every brick stoop, iron railing, and stone arch while warm lights outline the glass pavilion by the falls. Commuters trade jackets and scarves between sunlit glass lobbies, steaming late-night diner booths, and cozy cellar bars.',
  },
  importantDates: [
    {
      id: 'hol_new_years_day',
      kind: 'holiday',
      scale: 'major',
      title: 'New Year’s Day',
      detail: `Quiet snowy morning across ${CITY_TAG}; shops open late and regulars nurse coffee in warm booths.`,
      month: 1,
      day: 1,
    },
    {
      id: 'hol_valentines_day',
      kind: 'holiday',
      scale: 'major',
      title: 'Valentine’s Day',
      detail: `A genuinely big deal in ${CITY_TAG} — florists spill onto snowy sidewalks, restaurants book out weeks ahead, and lights turn warm rose across Market Square.`,
      month: 2,
      day: 14,
      locationId: 'market_square_row',
    },
    {
      id: 'hol_easter',
      kind: 'holiday',
      scale: 'major',
      title: 'Easter',
      detail:
        'Long spring holiday weekend — quiet Sunday mornings, family brunches, bakery boxes, and sunny river walks once shops reopen.',
      month: 4,
      day: 5,
      locationId: 'lower_falls_green',
    },
    {
      id: 'hol_river_thaw_festival',
      kind: 'festival',
      scale: 'major',
      title: 'River Thaw Festival',
      detail:
        'Annual spring kick-off celebrating the roaring falls with food trucks, live music, and outdoor stalls along the riverfront.',
      month: 4,
      day: 18,
      locationId: 'lower_falls_green',
    },
    {
      id: 'hol_midsummer_falls_fest',
      kind: 'festival',
      scale: 'major',
      title: 'Midsummer Falls Fest',
      detail:
        'The biggest summer weekend: late-night market stalls, acoustic sets by the bridge, and dusk fireworks over the rapids.',
      month: 7,
      day: 18,
      locationId: 'old_mill_market',
    },
    {
      id: 'hol_autumn_harvest_fair',
      kind: 'festival',
      scale: 'major',
      title: 'Autumn Harvest Fair',
      detail:
        'Peak foliage block party with cider booths, baked goods, craft vendors, and live brass down the cobbled row.',
      month: 10,
      day: 17,
      locationId: 'market_square_row',
    },
    {
      id: 'hol_first_frost_lighting',
      kind: 'festival',
      scale: 'major',
      title: 'First Frost Lighting',
      detail:
        'Evening tree and riverfront light-up marking the start of deep winter, hot chocolate stalls, and late shopping.',
      month: 12,
      day: 5,
      locationId: 'market_square_row',
    },
    {
      id: 'hol_christmas_day',
      kind: 'holiday',
      scale: 'major',
      title: 'Christmas Day',
      detail: `Peaceful snow-covered holiday across ${CITY_TAG}; storefronts shutter, windows glow warm, and the town slows down for family and close friends.`,
      month: 12,
      day: 25,
    },
    {
      id: 'hol_new_years_eve',
      kind: 'festival',
      scale: 'major',
      title: 'New Year’s Eve at the Falls',
      detail:
        'Snowy countdown along the illuminated river boardwalk followed by packed cellar bars and late diner runs.',
      month: 12,
      day: 31,
      locationId: 'lower_falls_green',
    },
  ],
  places: [
    {
      id: 'granite_and_pour',
      name: 'Granite & Pour',
      backdrop: 'cafe',
      icon: 'coffee',
      color: '#e0a066',
      districtId: 'market_square',
      summary:
        'A minimalist roastery tucked into a historic granite corner storefront with wide oak tables and morning sun.',
      description:
        'Thick stone walls and tall arched windows frame a sleek matte-black espresso bar and blonde oak seating. Commuters drift in for drip coffee at seven; freelancers, students, and off-shift regulars linger over oat lattes and flaky pastries until the afternoon rush fades.',
    },
    {
      id: 'falls_view_diner',
      name: 'Falls View Late Diner',
      backdrop: 'diner',
      icon: 'diner',
      color: '#e58e6f',
      districtId: 'falls_mill',
      summary:
        'Classic booth diner near the lower bridge serving breakfast-for-dinner, pies, and endless refills past midnight.',
      description:
        'Warm neon reflects off brushed chrome and deep red vinyl booths facing the dark rush of the river. It draws night-shift workers, hungry bandmates, and insomniacs alike — the kind of place where the coffee never stops pouring and nobody rushes you out.',
    },
    {
      id: 'st_clair_athenaeum',
      name: 'St. Clair Athenaeum',
      backdrop: 'library',
      icon: 'book',
      color: '#8fc4dd',
      districtId: 'campus_edge',
      summary:
        'An old stone archive joined to a bright cantilevered glass reading atrium with quiet study bays.',
      description: `Original limestone stacks and brass desk lamps open straight into a soaring modern glass wing flooded with daylight — or drifting snow in winter. The downstairs lobby board tracks workshops, local readings, study groups, and rooms to rent across ${CITY_TAG}.`,
    },
    {
      id: 'elm_street_books',
      name: 'Elm Street Books & Vinyl',
      backdrop: 'bookshop',
      icon: 'book',
      color: '#c4a1ff',
      districtId: 'campus_edge',
      summary:
        'A brick-walled secondhand bookshop with rolling ladders, local zines, and a corner bin of used records.',
      description:
        'Warm floorboards creak beneath packed timber shelves and a turntable spinning low behind the register. Handwritten staff cards recommend beaten-up paperbacks alongside crisp indie magazines, and a velvet bench by the front window is prime real estate on rainy afternoons.',
    },
    {
      id: 'lower_falls_green',
      name: 'Lower Falls Green',
      backdrop: 'park',
      icon: 'park',
      color: '#8fe0b4',
      districtId: 'falls_mill',
      summary:
        'Terraced riverfront park with stone overlooks, shade maples, and timber boardwalks beside the rapids.',
      description:
        'Modern cedar walkways thread between historic granite retaining walls right above the churning river. Lunch-break benches, paved running loops, and wide grassy terraces make it the city’s favorite outdoor hangout from spring thaw through snowy dusk walks.',
    },
    {
      id: 'market_square_row',
      name: 'Market Square Row',
      backdrop: 'street',
      icon: 'street',
      color: '#f2c46d',
      districtId: 'market_square',
      summary:
        'A cobbled main strip uniting heritage brick shops, glass-front galleries, bike lanes, and warm evening lights.',
      description:
        'Running straight from the granite courthouse to the edge of the river, Market Square Row is where old and new meet shoulder to shoulder. Vintage bakeries and brick pubs sit beside sleek glass lobbies and late-open food windows — easily the simplest place in town to run into someone by accident.',
    },
    {
      id: 'the_foundry_cellar',
      name: 'The Foundry Cellar',
      backdrop: 'bar',
      icon: 'drink',
      color: '#e08fb3',
      districtId: 'market_square',
      summary:
        'Vaulted stone basement bar pairing modern craft cocktails with acoustic gigs, trivia, and late-night warmth.',
      description:
        'Down a narrow brick stairwell off Market Square, candlelit stone arches wrap around a sleek walnut bar and a low corner stage. Weeknights bring quiet booths and trivia regulars; Fridays and Saturdays pack out with local indie trios and warm conversation long after the snow starts outside.',
    },
    {
      id: 'old_mill_market',
      name: 'Old Mill Market',
      backdrop: 'market',
      icon: 'market',
      color: '#7fd1c1',
      districtId: 'falls_mill',
      summary:
        'A restored brick mill hall with glass skylights housing bakers, produce stalls, and weekend artisans.',
      description: `Exposed timber trusses and towering factory windows brighten a lively year-round indoor market. Warm sourdough, fresh cut flowers, coffee counters, and rotating street-food stalls make it the weekend heartbeat of ${CITY_TAG} — rain, sun, or blizzard.`,
    },
    {
      id: 'northside_rec',
      name: 'Northside Rec & Weights',
      backdrop: 'gym',
      icon: 'gym',
      color: '#7fa8f5',
      districtId: 'northside_path',
      summary:
        'Bright modern fitness center and indoor court gym tucked just off the paved river running trail.',
      description:
        'High glass walls overlook the river path so morning lifters catch sunrise over the water before work. With free weights, cardio decks, stretching mats, and lively evening pickup basketball, it is a staple anchor in half the city’s weekly routine.',
    },
    {
      id: 'foundry_hall_studio',
      name: 'Foundry Hall Studio',
      backdrop: 'classroom',
      icon: 'classroom',
      color: '#a6c8e0',
      districtId: 'campus_edge',
      summary:
        'Sun-filled glass-and-brick seminar room hosting evening writing classes, art workshops, and local meetups.',
      description:
        'An airy studio room where original red brick meets floor-to-ceiling panes facing the maple quad. By day it runs small seminars; on weeknights and weekends it opens up for pottery, sketching, language exchanges, and community talks.',
    },
  ],
};

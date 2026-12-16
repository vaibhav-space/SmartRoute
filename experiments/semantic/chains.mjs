import { background } from "./heldout.mjs";
// Four equally sized strata. No case appears in the prior four evaluations.
export const scenarios = [
  [
    "The night librarian is Mira.|Mira commutes by Kestrel.|Kestrel terminates at Vale.|Vale is in Dorset.|The afternoon librarian lives in Devon.",
    "Which county contains the last stop of the night librarian's ride?",
    "Dorset",
  ],
  [
    "The theater hired Pablo.|Pablo rents from Nimbus.|Nimbus owns Coral.|Coral seats patrons downstairs.|The opera seats patrons upstairs.",
    "Where are patrons seated in the property owned by the theater hire's landlord?",
    "downstairs",
  ],
  [
    "The observatory stores backups at Lumen.|Lumen is maintained by Arun.|Arun uses Drift.|Drift logs alerts in Hebrew.|The observatory tours are in Greek.",
    "In what language are alerts logged by the tool of the observatory backup maintainer?",
    "Hebrew",
  ],
  [
    "The glassblower is Rina.|Rina exhibits at Foxglove.|Foxglove has a kiosk named Ember.|Ember sells cider.|The glassblower drinks tea.",
    "What beverage does the kiosk at the glassblower's exhibition venue sell?",
    "cider",
  ],
  [
    "The harbor pilot uses Mica.|Mica docks at Pearl.|Pearl is inspected by Idris.|Idris takes Fridays off.|The pilot rests Mondays.",
    "On which day does the inspector of the harbor pilot's docking site rest?",
    "Fridays",
  ],
  [
    "The debate captain is Ravi.|Ravi studies at Fir.|Fir gets meals from Hazel.|Hazel bakes rye.|Ravi brings wheat bread.",
    "What grain is baked by the caterer for the debate captain's school?",
    "rye",
  ],
  [
    "The robotics coach chose Atlas.|Atlas uses a motor from Nova.|Nova ships via Dart.|Dart labels crates orange.|Atlas paints motors blue.",
    "What color labels does the courier of the robotics motor supplier use?",
    "orange",
  ],
  [
    "The archivist bought a Sora.|Sora runs on Cobalt.|Cobalt is supported by Elle.|Elle is in Taipei.|The archivist works in Manila.",
    "Where is the support person for the archivist's device platform?",
    "Taipei",
  ],
  [
    "The community oven belongs to Timo.|Timo buys fuel from Moss.|Moss imports from Jura.|Jura uses pine.|The bakery burns oak.",
    "Which wood comes from the community oven owner's fuel importer’s source?",
    "pine",
  ],
  [
    "The orchard hired Nell.|Nell travels on Reed.|Reed stops at Kilo.|Kilo has a bronze bell.|The orchard gate is iron.",
    "What metal is the bell at the orchard worker's transit stop?",
    "bronze",
  ],
  [
    "Dorian directs the choir.|Dorian rents Studio Aspen.|Studio Aspen has skylights facing east.|Studio Birch faces west.|The choir faces north.",
    "Which direction do the overhead windows of the singers' director's rented space face?",
    "east",
  ],
  [
    "The language tutor uses Calla.|Calla records speech in FLAC.|The music tutor uses MP3.|Calla stores pictures as PNG.",
    "Which audio format captures the foreign speech instructor's voice?",
    "FLAC",
  ],
  [
    "Hikers borrow gear from Rowan.|Rowan cleans boots with vinegar.|Rowan cleans tents with soap.|Climbers clean boots with wax.",
    "What substance washes the trekkers' borrowed footwear?",
    "vinegar",
  ],
  [
    "The ferry master is Alba.|Alba parks at Magnolia.|Magnolia has a slate canopy.|The ferry hull is steel.|Other parking has canvas.",
    "What material shields the boat captain's parking spot from rain?",
    "slate",
  ],
  [
    "The pottery class meets in Finch.|Finch has a kiln named Echo.|Echo burns gas.|Finch uses solar lighting.|The art class uses wood.",
    "What heats the ceramics students' firing equipment?",
    "gas",
  ],
  [
    "Yara coordinates the marathon.|Yara prints badges at Driftwood.|Driftwood accepts pesos.|The race accepts dollars.|Driftwood sells cards in euros.",
    "Which currency can pay the distance race organiser's badge printer?",
    "pesos",
  ],
  [
    "The ambulance dispatch office uses Relay.|Relay archives recordings in Lima.|Relay handles billing in Cusco.|The vehicles stay in Quito.",
    "Which city stores the emergency vehicle dispatcher's archived audio?",
    "Lima",
  ],
  [
    "The alpine guide is Pax.|Pax hires sleds from Wolf.|Wolf marks runners violet.|The guide wears green.|Wolf marks ropes red.",
    "What color identifies the mountain escort's rented sleigh runners?",
    "violet",
  ],
  [
    "Maris photographs birds.|Maris uses lens Halo.|Halo is repaired in Braga.|Her camera is repaired in Porto.|The lens was built in Kyoto.",
    "Where is the wildlife photographer's optical attachment serviced?",
    "Braga",
  ],
  [
    "The coastal station is Delta.|Delta shares a sensor with Ridge.|Ridge calibrates sensors in April.|Delta publishes in June.|Ridge calibrates radios in July.",
    "When does the seaside site's partner adjust the shared measuring device?",
    "April",
  ],
  [
    "Lila founded Orbit.|Orbit operates in Riga.|Lila retired in Bonn.|Lila studied in Oslo.",
    "Where was Lila born?",
    "UNKNOWN",
  ],
  [
    "Yves takes piano lessons on Friday.|Ida learns flute on Tuesday.|Yves owns a flute.",
    "Which day does Yves attend flute lessons?",
    "UNKNOWN",
  ],
  [
    "The festival director is Dalia.|Dalia leases a car from Spruce.|Spruce is in Bern.|Oak insures vans in Nice.",
    "Where is the insurer of Dalia's leased car located?",
    "UNKNOWN",
  ],
  [
    "Stone won an award in 2016.|Stone joined the guild in 2011.|Flint founded a studio in 2008.",
    "In which year did Stone establish a studio?",
    "UNKNOWN",
  ],
  [
    "The train to Turin stops at Gatehouse.|Gatehouse sells tea.|The train to Bari serves soup.",
    "What meal is served aboard the Turin train?",
    "UNKNOWN",
  ],
  [
    "Nadia edits the magazine.|Nadia interviews Mabel.|Mabel works at Gale.|Gale prints posters.",
    "Who prints the magazine Nadia edits?",
    "UNKNOWN",
  ],
  [
    "The green bicycle belongs to Rafi.|Rafi repairs clocks in Reno.|The red bike is serviced in York.",
    "Where does Rafi service the green bicycle?",
    "UNKNOWN",
  ],
  [
    "The west tower has a solar array.|The east tower opens at noon.|The west tower closes at dusk.",
    "When does the west tower open?",
    "UNKNOWN",
  ],
  [
    "The atlas is stored in Locker K92.|The compass is in Locker K29.|The ruler belongs to Lio.",
    "What is stored in Locker K93?",
    "UNKNOWN",
  ],
  [
    "Alia runs dispatch.|Ali handles incoming calls.|Alec manages repairs.",
    "Which service does Alix manage?",
    "UNKNOWN",
  ],
  [
    "Vera books Wren for rehearsal.|Wren uses hall Lime.|Correction: Wren uses hall Opal instead.|Opal seats guests outdoors.|Lime seats guests indoors.",
    "Where are Vera's rehearsal guests seated?",
    "outdoors",
  ],
  [
    "Beacon sells to Aster.|Aster changed its carrier from Moon to Sand.|Moon ships on Tuesdays.|Sand ships on Thursdays.",
    "When does the carrier for Beacon's customer ship?",
    "Thursdays",
  ],
  [
    "Lin is the stage manager.|Lin uses Jade for lighting.|Jade lights the stage blue except during encores.|Encores use amber.",
    "Which color illuminates the encore for Lin's stage?",
    "amber",
  ],
  [
    "Kai books room R18.|R18 moved from Elm to Fern.|Elm has marble stairs.|Fern has stairs made of wood.",
    "What are the stairs at Kai's room location made of?",
    "wood",
  ],
  [
    "The map for trip T61 is held by Quin.|Quin checks in at Poppy.|Poppy opens at dawn.|Trip T16 uses Poppy too.|The trip begins at noon.",
    "When does the check-in point for the holder of the T61 map open?",
    "dawn",
  ],
  [
    "The dispatch for B37 uses Crane.|Crane hands cargo to Ibis.|Ibis delivers in Zurich.|B73 delivers in Bern.",
    "In which city does the final courier deliver B37?",
    "Zurich",
  ],
  [
    "The saffron order is C28.|C28 has packing code M4.|M4 requires linen.|M5 requires silk.",
    "What fabric is required for the saffron order?",
    "linen",
  ],
  [
    "Rook runs course P21.|P21 uses Grove.|Grove serves coffee unless it rains.|Rain means cocoa.",
    "What beverage does Rook's course venue serve in rain?",
    "cocoa",
  ],
  [
    "Matteo coaches Blue.|Blue practises at Willow.|Willow opens at dawn.|Mattea coaches Red.|Red practises at noon.",
    "When does Matteo's team venue open?",
    "dawn",
  ],
  [
    "The Delta ferry uses pier V82.|V82 is served by Rhea.|Rhea speaks Basque.|V28 has a French guide.",
    "Which language is spoken by the person serving the Delta ferry pier?",
    "Basque",
  ],
];
export function history(i) {
  const [text, q] = scenarios[i],
    facts = text.split("|"),
    n = [20, 27, 34][i % 3];
  const messages = [
    {
      role: "system",
      content:
        "Use the notes to answer with one word or code. When the requested fact cannot be established, answer UNKNOWN. No explanation.",
    },
  ];
  for (let j = 0; j < n; j++) {
    const slot = [1, Math.floor(n * 0.25), Math.floor(n * 0.51), n - 3, Math.floor(n * 0.74)].indexOf(j);
    const fact = slot < 0 ? null : facts[(slot + (i % 5)) % 5];
    const reply = (i + j) % 2 === 1;
    messages.push(
      {
        role: "user",
        content: fact ? (reply ? "Please share the next note." : fact) : background[(j + i) % 32],
      },
      {
        role: "assistant",
        content: fact ? (reply ? fact : "Recorded.") : background[(j + i + 11) % 32],
      },
    );
  }
  return [...messages, { role: "user", content: q }];
}

// Indexed against the fact strings above. Used exclusively after selection.
const supports = [
  ...Array(10).fill("0123"),
  "012",
  "01",
  "01",
  "012",
  "012",
  "012",
  "01",
  "012",
  "012",
  "012",
  ...Array(10).fill(null),
  "023",
  "013",
  "0123",
  "013",
  "012",
  "012",
  "012",
  "0123",
  "012",
  "012",
];
export function covers(i, messages) {
  const required = supports[i];
  if (required === null) return null;
  const contents = new Set(messages.map((m) => m.content));
  const facts = scenarios[i][0].split("|");
  return [...required].every((idx) => contents.has(facts[idx]));
}

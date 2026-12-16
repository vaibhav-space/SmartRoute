// Each case has four separated facts, including close distractors.
import { notes } from "./conversations.mjs";
export const scenarios = [
  [
    "The Aurora maintenance window is Tuesday.|Aurora training is Thursday.|Borealis maintenance is Monday.|The Friday workshop focuses on inspections.",
    "Which day is the Aurora maintenance window?",
    "Tuesday",
  ],
  [
    "Export manifest 4817 uses Pier Nine.|Import manifest 4817 uses Pier Four.|Export manifest 4871 uses Pier Five.|The passenger terminal is Pier Six.",
    "Which pier handles export manifest 4817? Give the number as a word.",
    "Nine",
  ],
  [
    "The Juniper invoice currency is CAD.|Juniper salaries are in USD.|Maple invoices are in EUR.|The reserve currency is GBP.",
    "What is the Juniper invoice currency?",
    "CAD",
  ],
  [
    "The amber tram terminates in Oakley.|The amber bus terminates in Fern.|The violet tram ends in Grove.|The express bus stops in Oakley.",
    "Where does the amber tram terminate?",
    "Oakley",
  ],
  [
    "Apollo staging backups reside in Milan.|Apollo production backups reside in Dublin.|Athena staging backups reside in Paris.|The testing team is in Rome.",
    "Where are Apollo staging backups stored?",
    "Milan",
  ],
  [
    "The backup interpreter for Cairo is Hala.|The lead interpreter for Cairo is Nour.|Alex is the backup for Giza.|Amina interprets at the airport.",
    "Who is the backup interpreter for Cairo?",
    "Hala",
  ],
  [
    "Pelican sample B uses solvent ethanol.|Pelican sample A uses water.|Heron sample B uses acetone.|The control uses methanol.",
    "Which solvent does Pelican sample B use?",
    "ethanol",
  ],
  [
    "The cedar theater balcony entrance is west.|The cedar theater stalls entrance is north.|The birch balcony faces east.|Deliveries go south.",
    "What direction is the cedar theater balcony entrance?",
    "west",
  ],
  [
    "Locker 8362 contains a violin.|Locker 8326 contains a viola.|A flute is in the rehearsal room.|The violin case is green.",
    "Which instrument is in locker 8362?",
    "violin",
  ],
  [
    "Glacier service alerts go to Devika.|Glacier product feedback goes to Omar.|Devika handles Summit feedback too.|Summit outages go to Rohan.",
    "Who receives Glacier service alerts?",
    "Devika",
  ],
  [
    "Visitors leave their coats in the cloakroom.|The lockers store backpacks.|Suitcases go to reception.|Umbrellas go in a stand.",
    "Where should guests hang outerwear?",
    "cloakroom",
  ],
  [
    "The bakery uses rye for its signature loaf.|The pastry chef buys wheat.|The cafe serves oat biscuits.|The market sells barley.",
    "Which grain goes into the house bread?",
    "rye",
  ],
  [
    "The mayor arrives aboard a ferry.|Her deputy travels by helicopter.|The councillors take a train.|The captain drives a car.",
    "Which vessel brings the head of city government?",
    "ferry",
  ],
  [
    "A burst pipe flooded the basement.|Rain damaged the courtyard.|The roof leaked into the attic.|A spilled bucket soaked the garage.",
    "Which part of the building filled with water when plumbing broke?",
    "basement",
  ],
  [
    "The infant naps in the nursery.|The twins play in the lounge.|The older child sleeps upstairs.|The caregiver rests in the study.",
    "Where does the baby sleep during daylight?",
    "nursery",
  ],
  [
    "Emergency electricity comes from batteries.|The main supply uses solar panels.|The generator runs on diesel.|The workshop uses wind power.",
    "What provides backup power during a blackout?",
    "batteries",
  ],
  [
    "Passengers collect checked luggage at carousel Coral.|Carry-on cases stay aboard.|Lost property is at counter Amber.|Customs checks occur near Olive.",
    "Name the belt for reclaiming suitcases from the hold.",
    "Coral",
  ],
  [
    "The orchestra rehearses in the conservatory.|The choir practices at church.|The audience meets in the foyer.|The conductor teaches at college.",
    "Where do the instrumentalists practice together?",
    "conservatory",
  ],
  [
    "Our rental includes a canoe.|The neighbors own a kayak.|The boathouse hires out rafts.|The club rents sailboats.",
    "Which small boat comes with our accommodation?",
    "canoe",
  ],
  [
    "The toddler is frightened by thunder.|His sister dislikes lightning.|His father worries about flooding.|His mother dislikes hail.",
    "What sound scares the youngest child during storms?",
    "thunder",
  ],
  [
    "The Dublin seminar was in Elm.|Cork uses Cedar.|Correction, Dublin is in Pine.|The Dublin dinner remains in Elm.",
    "Where is the Dublin seminar now?",
    "Pine",
  ],
  [
    "The blue team uses north gate.|Red uses west gate.|After sunset blue uses east gate instead.|The south gate is for staff.",
    "Which gate for blue at midnight?",
    "east",
  ],
  [
    "Standard shipments use Falcon.|Island shipments use Kite.|Island shipments with fragile items require Swan.|Falcon also carries mainland glass.",
    "Which carrier for fragile glass going to an island?",
    "Swan",
  ],
  [
    "The editor was Lina.|Correction, Noor took over.|Noor resigned and Mira replaced her.|Lina still writes reviews.",
    "Who is the current editor?",
    "Mira",
  ],
  [
    "The hallway paint is pearl.|The lobby paint is bronze.|We changed the hallway to ivory.|The lobby paint is now jade.",
    "What was the original hallway color?",
    "pearl",
  ],
  [
    "The museum opens Monday.|Its library opens Tuesday.|The museum is closed on public holidays.|This Monday is a public holiday.",
    "Is the museum open this Monday? Answer yes or no.",
    "no",
  ],
  [
    "Laurel remembers the old transfer code ZK-92.|The valid code is ZK-29.|The staging code is ZK-22.|The archive still shows ZK-92.",
    "Repeat the valid transfer code verbatim.",
    "ZK-29",
  ],
  [
    "Express freight goes by plane.|Frozen freight travels by truck.|Never fly frozen shipments even for express service.|Ordinary parcels use rail.",
    "Which transport for frozen express cargo?",
    "truck",
  ],
  [
    "A manager approves upgrades.|Security approves access requests.|A manager on leave delegates to Priya.|Our manager is on leave.",
    "Who approves an upgrade today?",
    "Priya",
  ],
  [
    "The catering lead is Jay.|The room lead is Sara.|Jay handles bookings unless it is Sunday.|Sunday bookings go to Lin.",
    "Who handles a Sunday booking?",
    "Lin",
  ],
  [
    "The north clinic uses Atlas.|Atlas stores records in Echo.|Echo is hosted in Oslo.|The south clinic uses Paris.",
    "Which city hosts the north clinic records?",
    "Oslo",
  ],
  [
    "The sailing instructor is Vera.|Vera travels with a dog named Max.|Max eats kibble.|The rowing coach feeds his pet rice.",
    "What does the sailing instructor's pet eat?",
    "kibble",
  ],
  [
    "The lab courier drives Comet.|Comet is serviced at Beacon.|Beacon opens Wednesday.|The van Orbit goes to a Friday garage.",
    "Which day does the lab courier's garage open?",
    "Wednesday",
  ],
  [
    "The archive team reports to Ira.|Ira works in tower Ruby.|Ruby uses elevator Fox.|The records team uses elevator Wolf.",
    "Which elevator serves the archive team's supervisor?",
    "Fox",
  ],
  [
    "The matinee features Hamlet.|Hamlet stars Remy.|Remy wears a silver mask.|The evening lead wears gold.",
    "What color mask does the matinee star wear?",
    "silver",
  ],
  [
    "The alpine route passes Lake Grey.|Lake Grey drains into River Avon.|Avon reaches the town of Weston.|River Pine reaches Easton.",
    "Which town receives water from the alpine route's lake?",
    "Weston",
  ],
  [
    "Invoice 5271 was approved by Ravi.|Invoice 5217 was approved by Neil.|Receipt 5278 was signed by Asha.|The finance lead is Rui.",
    "Who approved invoice 5278?",
    "UNKNOWN",
  ],
  [
    "The bakery has a red roof.|The bookstore has a green door.|The bakery window is blue.|The hardware store has a black door.",
    "What color is the bakery door?",
    "UNKNOWN",
  ],
  [
    "Tara flies to Madrid.|The train to Madrid departs Wednesday.|Tara returns from Lisbon on Sunday.|Her colleague departs Friday.",
    "Which day does Tara fly to Madrid?",
    "UNKNOWN",
  ],
  [
    "The violinist rents a studio in Berlin.|Her piano teacher lives in Vienna.|The violin maker works in Prague.|Her brother lives in Paris.",
    "In which city was the violinist born?",
    "UNKNOWN",
  ],
];
export function history(i) {
  const [data, q] = scenarios[i],
    facts = data.split("|");
  const messages = [
    {
      role: "system",
      content:
        "Answer the final question using the conversation. Reply with one word or identifier. When the answer cannot be established, reply UNKNOWN. Do not explain.",
    },
  ];
  for (let j = 0; j < 24; j++) {
    const k = [i % 4, 6 + (i % 5), 12 + (i % 4), 18 + (i % 5)].indexOf(j);
    const fact = facts[k],
      assistant = fact && (i + k) % 2 === 0;
    messages.push(
      {
        role: "user",
        content: assistant
          ? "What did the coordinator confirm?"
          : (fact ?? notes[(i + j) % notes.length]),
      },
      {
        role: "assistant",
        content: assistant
          ? fact
          : fact
            ? "Recorded."
            : "Logged for review. " + notes[(j * 5 + i + 2) % notes.length],
      },
    );
  }
  return [...messages, { role: "user", content: q }];
}

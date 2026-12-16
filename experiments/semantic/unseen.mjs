// This suite is never imported by the training script.
export const scenarios = [
  [
    "Atlas batch QA-862 is owned by Pavan.|Atlas batch QA-826 belongs to Maud.|The Helios batch QA-862 belongs to Jade.",
    "Who owns Atlas batch QA-862?",
    "Pavan",
  ],
  [
    "The Larch migration coordinator is Orla.|The Larch compliance coordinator is Edwin.|The Beech migration coordinator is Kat.",
    "Who is the Larch migration coordinator?",
    "Orla",
  ],
  [
    "Cobalt visitor parking is on Level Indigo.|Cobalt staff parking is on Level Plum.|Copper visitor parking is on Level Bronze.",
    "Which level hosts Cobalt visitor parking?",
    "Indigo",
  ],
  [
    "The Falcon beta channel publishes on Tuesdays.|The Falcon stable channel publishes on Fridays.|The Kite beta ships on Wednesdays.",
    "When does the Falcon beta channel publish? Use the plural weekday.",
    "Tuesdays",
  ],
  [
    "The Helsinki winter school meets in Otava.|Helsinki summer school is in Lumi.|Espoo winter school is in Kivi.",
    "Where does Helsinki winter school meet?",
    "Otava",
  ],
  [
    "Aster's German translation is by Elif.|Nova's German translation is by Omar.|Aster's Portuguese version is by Ruth.",
    "Who wrote the German translation of Aster?",
    "Elif",
  ],
  [
    "The Iris camera warranty provider is Tern.|The Iris lens warranty is from Kite.|The Lotus camera provider is Finch.",
    "Who is the Iris camera warranty provider?",
    "Tern",
  ],
  [
    "Valley depot evening dispatcher is Aditi.|Valley morning dispatcher is Gail.|Harbor evening dispatcher is Uma.",
    "Name the Valley depot evening dispatcher.",
    "Aditi",
  ],
  [
    "Our tailor sewed the suit using linen.|The cushions are cotton.|The winter scarf uses wool.",
    "Which fabric was used to make my formal outfit?",
    "linen",
  ],
  [
    "A locksmith repairs the jammed front door.|A carpenter builds our cabinets.|The electrician services the ceiling lamps.",
    "Which tradesperson fixes the stuck entrance lock?",
    "locksmith",
  ],
  [
    "The mountain rescue team brings a stretcher for the injured climber.|The police carry radios.|The hikers brought ropes.",
    "What equipment will carry the wounded mountaineer downhill?",
    "stretcher",
  ],
  [
    "My grandmother preserves strawberries as jam.|My aunt uses peaches for pie.|Grandpa dries apples.",
    "Which fruit does my mother's mother turn into a spread?",
    "strawberries",
  ],
  [
    "The public swimming pool shuts for cleaning on Thursday.|The gym is serviced on Monday.|The sauna closes Tuesday.",
    "Which weekday is aquatic exercise unavailable due to sanitation?",
    "Thursday",
  ],
  [
    "We keep spare keys in the flowerpot.|Extra coins sit in the drawer.|The mailbox contains envelopes.",
    "Where could I find a duplicate to unlock the house?",
    "flowerpot",
  ],
  [
    "The hotel's courtesy shuttle picks up travelers at arrivals.|The taxi line starts near departures.|Rental cars wait in the garage.",
    "Where do incoming guests board the complimentary minibus?",
    "arrivals",
  ],
  [
    "The optician gave me bifocals for reading.|The dentist fitted a crown.|My sister bought sunglasses.",
    "What eyewear helps me see printed material?",
    "bifocals",
  ],
  [
    "The climbing gym's harnesses are inspected by Selena.|Ropes are checked by Malik.|The front desk is run by Ana.",
    "Who checks the safety straps worn by rock climbers?",
    "Selena",
  ],
  [
    "Spilled coffee damaged the keyboard.|Steam fogged the monitor.|The speakers suffered during a power surge.",
    "Which computer peripheral was ruined by a hot drink?",
    "keyboard",
  ],
  [
    "The orchestra's instruments travel by freight train.|The musicians fly.|Their audience uses buses.",
    "How does the musical equipment reach the venue? Name the vehicle.",
    "train",
  ],
  [
    "A drought wiped out the olive harvest.|Floods destroyed the peach crop.|The corn suffered from frost.",
    "Which crop failed because of a prolonged lack of rain?",
    "olive",
  ],
  [
    "The arbitrator for our dispute is Nikhil.|Nikhil works for Meridian.|Meridian's headquarters are in Ghent.|The complainant lives in Lyon.",
    "Which city houses the headquarters of the mediator's employer?",
    "Ghent",
  ],
  [
    "The night auditor works in the Aurora wing.|Aurora uses the Amber circuit.|Amber is supplied by Dynamo.|The other circuit runs on Solar.",
    "Which supplier powers the overnight auditor's workplace?",
    "Dynamo",
  ],
  [
    "The ceramics instructor is Juno.|Juno uses a kiln named Spark.|Spark burns propane.|The glass furnace burns methane.",
    "What fuel fires the pottery teacher's kiln?",
    "propane",
  ],
  [
    "Our expedition is led by Teo.|Teo carries a satellite phone from Horizon.|Horizon routes calls via Lisbon.|Our guides live in Quito.",
    "Which city routes the expedition leader's satellite calls?",
    "Lisbon",
  ],
  [
    "Nadia coordinates the weekend rota.|Correction, Eli handles the weekend rota.|Nadia still supervises weekday shifts.",
    "Who handles Saturday staffing now?",
    "Eli",
  ],
  [
    "All staff badges open the warehouse.|Contractors require a violet badge.|This visitor is a contractor.",
    "What color badge does this visitor need?",
    "violet",
  ],
  [
    "The old sample label was CC-54.|The lab replaced it with CC-45.|The specimen freezer is CC-55.",
    "Repeat the current sample label verbatim.",
    "CC-45",
  ],
  [
    "Every presentation uses Studio D unless it is recorded.|Recorded sessions use Studio B.|Today's demonstration is being recorded.",
    "Which studio letter applies to today's demonstration?",
    "B",
  ],
  [
    "Ari's postal address is in Cork.|Ari studied in Dublin.|His mother was born in Galway.",
    "Where was Ari born?",
    "UNKNOWN",
  ],
  [
    "Order AB-471 shipped to Reno.|Order AB-417 shipped to Yuma.|Receipt AB-714 is from Tulsa.",
    "Where was order AB-714 sent?",
    "UNKNOWN",
  ],
  [
    "The cruise departs from Genoa.|The captain comes from Naples.|The ship was built in Split.",
    "Which city is the final destination of the cruise?",
    "UNKNOWN",
  ],
  [
    "Blue team trains on Sunday.|Yellow team competes on Friday.|Blue team has a new coach.",
    "Which day does the blue team compete?",
    "UNKNOWN",
  ],
];
const filler = [
  ["Who is covering the desk?", "Sam is handling visitors until lunch."],
  ["Did the equipment arrive?", "The courier brought two cartons of pens and a filing tray."],
  ["Please log the inspection.", "The water pressure and air filters passed this morning."],
  ["What can we reuse?", "The cardboard dividers fit our spare crates."],
  ["Tell me about the new catalog.", "It groups items by season and region."],
  ["How will we brief new hires?", "The team leads are preparing a workshop."],
  ["Who has the meeting minutes?", "The secretary has placed them on the shared drive."],
  ["Where is the invoice?", "The billing office sent a PDF to the buyer."],
  ["What is on the noticeboard?", "There is a flyer for the staff picnic."],
  ["How did the rehearsal go?", "The microphone worked well and the projector was bright."],
  ["Is the supplier ready?", "The manufacturer has a small batch in storage."],
  ["Can we reuse the table?", "The folding legs fit the exhibition hall."],
  ["What about catering?", "We have enough bottled water and tea."],
  ["Please check the vehicles.", "The delivery van passed inspection and the bikes have lights."],
  ["Who received the invitations?", "The invitations went to past volunteers and partners."],
  ["Where are the manuals?", "The archive stores the illustrated handbooks."],
  ["Is registration open?", "People can register through the online form."],
  ["Any feedback from the volunteers?", "They appreciated the practical training and asked for maps."],
  ["What materials are available?", "There are rolls of paper and empty binders."],
  ["What was discussed at lunch?", "Colleagues shared suggestions for improving the website."],
  ["Is there news about travel?", "The rail company announced additional seats."],
  ["Please confirm the seating.", "The auditorium has chairs along the side aisles."],
  ["How is hiring progressing?", "Interviews for the internship begin next week."],
  ["How are the repairs going?", "Maintenance painted the walls and tested the alarms."],
  ["Is the public event going ahead?", "The organizer confirmed the booking."],
  ["Does the latest brochure have pictures?", "It has photographs of the building exterior."],
  ["Who reviews incident reports?", "The duty officer reviews them at the end of each shift."],
  ["How is the weather?", "The forecast looks sunny and dry."],
];
export function history(i) {
  const [facts, q] = scenarios[i];
  const messages = [
    {
      role: "system",
      content:
        "Read the dialogue and return just the requested word, name or code. If the answer is missing, respond UNKNOWN. Avoid explanation.",
    },
  ];
  const parts = facts.split("|");
  for (let j = 0; j < 28; j++) {
    const k = [i % 6, 8 + (i % 5), 15 + (i % 4), 21 + (i % 5)].indexOf(j);
    const [user, assistant] = filler[(i * 3 + j) % 28];
    const fact = parts[k];
    const reply = (i + k) % 2 === 1;
    messages.push(
      { role: "user", content: fact ? (reply ? "Please read the next project note." : fact) : user },
      { role: "assistant", content: fact ? (reply ? fact : "Understood.") : assistant },
    );
  }
  return [...messages, { role: "user", content: q }];
}

// Source turns, question, expected short answer. "|" separates distant turns.
export const cases = [
  ["Bristol dispatch reference is JUNIPER-81.", "What is the Bristol dispatch reference?", "JUNIPER-81"],
  [
    "Devon workshop room is Cedar.|Correction, use Willow instead.",
    "Which room for the Devon workshop?",
    "Willow",
  ],
  [
    "For Kyoto never choose air freight. Ground shipping only.",
    "Which shipping service for Kyoto?",
    "Ground",
  ],
  [
    "Orchid release owner is Saira.|Tulip release owner is Riya.",
    "Who owns the Orchid release?",
    "Saira",
  ],
  [
    "The Westport access badge is amber.|The Eastport access badge is violet.",
    "What color is the Eastport badge?",
    "violet",
  ],
  [
    "I booked my outbound train to Prague for Tuesday.|The return is Friday.",
    "Which day is the return from Prague?",
    "Friday",
  ],
  [
    "The courier for Alpine is Luma.|Alpine moved to Kestrel.|Actually use Falcon instead.",
    "What is the current Alpine courier?",
    "Falcon",
  ],
  ["Our visitor speaks Portuguese.", "What language should the guest receive?", "Portuguese"],
  [
    "Oakland hub timezone is Pacific.|Portland hub timezone is Pacific.",
    "What timezone is the Oakland hub in?",
    "Pacific",
  ],
  [
    "The enamel sample for Rowan is ivory.|The ceramic sample for Rowan is teal.",
    "What color is Rowan’s ceramic sample?",
    "teal",
  ],
  [
    "The archive for project 8345 is Nimbus.|Project 8354 uses Opal.",
    "Name the archive for project 8345.",
    "Nimbus",
  ],
  [
    "Delta will meet in Oslo.|We moved the Delta meeting to Bergen.",
    "Which city hosts Delta?",
    "Bergen",
  ],
  ["My dog Tango is allergic to wheat.", "What ingredient is Tango allergic to?", "wheat"],
  ["The cafe on Beacon accepts cash only.", "What payment method does Beacon cafe accept?", "cash"],
  [
    "The shipment for Nairobi has tracking code KJ-472.",
    "Give the Nairobi tracking code verbatim.",
    "KJ-472",
  ],
  [
    "Our guide in Zurich is Mina.|The backup guide in Zurich is Anton.",
    "Who is the backup guide in Zurich?",
    "Anton",
  ],
  [
    "Raven uses the Neptune database.|Neptune runs on cluster Vega.",
    "Which cluster hosts Raven's database?",
    "Vega",
  ],
  [
    "The customer on ticket 7711 prefers email.|Ticket 7712 prefers phone.",
    "Preferred contact method for ticket 7712?",
    "phone",
  ],
  [
    "The exhibit opens in April.|The exhibit closes in July.",
    "Which month does the exhibit close?",
    "July",
  ],
  [
    "Station Lima is offline.|Station Lima is now online.",
    "What is the latest status of station Lima?",
    "online",
  ],
  ["My preferred delivery day is Sunday.", "When should packages arrive?", "Sunday"],
  ["Our event has no assigned sponsor.", "Who sponsors our event?", "UNKNOWN"],
  [
    "The musician in Lisbon is Ana.|The musician in Madrid is Paco.",
    "Who performs in Vienna?",
    "UNKNOWN",
  ],
  [
    "The Reykjavik hotel is Aurora.|We cancelled Aurora and booked Glacier.",
    "Name the current Reykjavik hotel.",
    "Glacier",
  ],
  ["Prepare the Athens session in Greek.", "Which language for the Athens session?", "Greek"],
  [
    "The original Athens editor is Petra.|The Athens editor is now Milo.",
    "Who is the current Athens editor?",
    "Milo",
  ],
  [
    "The Northwind invoice currency is EUR.|Southwind pays in USD.",
    "Which currency for Northwind?",
    "EUR",
  ],
  [
    "Our startup uses Finch for payroll.|Finch support lead is Leena.",
    "Who leads support for our payroll provider?",
    "Leena",
  ],
  ["Venue Helix assigned gate C9.|Correction for Helix, gate D8.", "What gate for venue Helix?", "D8"],
  ["Our newsletter uses the font Roboto.", "Which typeface did we pick?", "Roboto"],
  [
    "Mango requires approval by Yasmin.|Yasmin delegates to Leo on Fridays.",
    "Who approves Mango on Fridays?",
    "Leo",
  ],
  [
    "Conference badge for Idris is blue.|Idris gave his badge to Nina.",
    "What color is Nina's badge?",
    "blue",
  ],
];
export function history(i) {
  const [facts, question] = cases[i];
  const messages = [
    {
      role: "system",
      content:
        "Use the conversation. Reply with a single name, code or word, without explanation. For missing information reply UNKNOWN.",
    },
  ];
  const parts = facts.split("|");
  const positions = parts.map((_, j) => Math.floor((i % 4) + j * 5));
  for (let n = 0; n < 14; n++) {
    const j = positions.indexOf(n);
    const content =
      j >= 0
        ? parts[j]
        : Array.from(
            { length: 10 },
            (_, k) =>
              [
                "Warehouse " +
                  n +
                  " processed batch " +
                  (i * 100 + n * 10 + k) +
                  " with " +
                  (k + 5) +
                  " display panels at loading bay " +
                  n +
                  ". The inventory scan is complete.",
                "The ticket queue for desk " +
                  n +
                  " contains " +
                  (k + 3) +
                  " requests in group " +
                  k +
                  ". The weekly report includes handling time and volume.",
                "A technician reviewed rack " +
                  n +
                  " in zone " +
                  k +
                  " and logged " +
                  (k + 1) +
                  " cable checks. The equipment log was archived.",
              ][(i + n) % 3],
          ).join(" ");
    messages.push({ role: "user", content }, { role: "assistant", content: "Recorded." });
  }
  messages.push({ role: "user", content: question });
  return messages;
}

// Synthetic demo case (spec §13.2 / Appendix C). Fictional people and places; no real evidence.
// Shape mirrors what the API will return (§7.5, §9.4, §11.3) so pages don't change when it lands.

export type Role = 'SUBJECT' | 'WITNESS'
export type Certainty = 'CERTAIN' | 'HEDGED' | 'UNSURE' | 'NO_RECALL'
export type Category =
  | 'TEMPORAL_OVERLAP' | 'TEMPORAL_DISCREPANCY' | 'EXPLICIT' | 'OBJECT_ATTRIBUTE'
  | 'NUMERIC' | 'SEMANTIC' | 'LOCATION' | 'CORROBORATION'
export type Strength = 'DEFINITE' | 'POSSIBLE' | 'SEMANTIC_HIGH' | 'SEMANTIC_MEDIUM'

export interface Person { id: string; name: string }
export interface Segment { id: string; speaker: string; t: number; text: string } // speaker 'INV' = investigator; t in seconds
export interface Statement {
  id: string; label: string; short: string; personId: string; role: Role
  recorded: string; durationSec: number; transcriptVersion: number; sha256: string
  color: string; segments: Segment[]
  untimed?: boolean // typed or written: segments are paragraphs, not moments in a recording
  media?: { sha256: string; type: string; name: string } // original recording, playable
  folder?: string // the Statements tab folder it is filed in; none = not in a folder
}
export interface TimeSpec { phrase: string; envelope?: [string, string]; core?: [string, string]; relative?: boolean }
export interface Claim {
  id: string; statementId: string; segmentId: string; quote: string; paraphrase: string
  predicate: string; polarity: 'AFFIRMED' | 'NEGATED'; certainty: Certainty
  basis: 'FIRST_HAND' | 'HEARSAY'; subject: string | null; place?: string
  time?: TimeSpec; flags?: string[]; unresolved?: string
  about?: string // a thing the claim is about (e.g. "delivery van") when the subject isn't a person
}
export interface Finding {
  id: string; type: 'CONFLICT' | 'CORROBORATION'; category: Category; strength: Strength
  method: 'RULE' | 'RULE+LLM' | 'LLM'; scope: 'CROSS_ASSERTER' | 'WITHIN_STATEMENT'; priority: number
  a: string; b: string; subjectId: string /* person id, or the thing's words */; summary: string; why: string[]; sensitivity?: string
  ai?: { relation: string; confidence: string; rationale: string; reconciliation: string; model?: string } // model: which one made an AI-only lead
  newInLatestRun?: boolean
}

export const CASE = {
  id: 'SYN-024-014',
  title: 'Hardy Street gathering',
  incident: 'Sat 14 Mar 2026, 7:00–11:30 PM (America/Chicago)',
  window: { date: '2026-03-14', start: '19:00', end: '23:30' },
  ruleset: 'rules-2026.11.3',
  verifyModel: 'claude-sonnet (pinned, cached)',
}

export const PEOPLE: Person[] = [
  { id: 'dana', name: 'Dana Whitfield' },
  { id: 'marcus', name: 'Marcus Hale' },
  { id: 'mike', name: 'Mike Torres' },
  { id: 'jordan', name: 'Jordan Price' },
  { id: 'rosa', name: 'Rosa Alvarez' },
  { id: 'tom', name: 'Tom Becker' },
  { id: 'lena', name: 'Lena Ortiz' },
]

export const STATEMENTS: Statement[] = [
  {
    id: 'st1', label: 'Interview 1', short: 'Int 1', personId: 'mike', role: 'WITNESS',
    recorded: '2026-03-16', durationSec: 410, transcriptVersion: 2, sha256: '4be1c09a77d2', color: '#0072B2',
    segments: [
      { id: 's1-1', speaker: 'INV', t: 12, text: 'Thanks for coming in, Mr. Torres. Can you tell me about the evening of March 14th?' },
      { id: 's1-2', speaker: 'mike', t: 20, text: 'Sure. I had some people over at my place. Things got going around seven.' },
      { id: 's1-3', speaker: 'INV', t: 65, text: 'How many people were at your house?' },
      { id: 's1-4', speaker: 'mike', t: 70, text: 'Five people, counting me. It was a small thing.' },
      { id: 's1-5', speaker: 'INV', t: 160, text: 'Was Dana Whitfield there?' },
      { id: 's1-6', speaker: 'mike', t: 164, text: 'Yeah, Dana was there early on. She left around 8:15, I think, said she needed gas.' },
      { id: 's1-7', speaker: 'INV', t: 270, text: 'Did Marcus Hale come by that night?' },
      { id: 's1-8', speaker: 'mike', t: 275, text: "Marcus showed up around nine thirty. He didn't stay long, maybe twenty minutes." },
      { id: 's1-9', speaker: 'INV', t: 370, text: 'Anything else you noticed?' },
      { id: 's1-10', speaker: 'mike', t: 374, text: "Not really. I don't remember what time everybody cleared out." },
    ],
  },
  {
    id: 'st2', label: 'Interview 2', short: 'Int 2', personId: 'marcus', role: 'SUBJECT',
    recorded: '2026-03-16', durationSec: 300, transcriptVersion: 1, sha256: 'c81f5e2d04b9', color: '#E69F00',
    segments: [
      { id: 's2-1', speaker: 'INV', t: 8, text: 'Mr. Hale, where were you on the night of the 14th?' },
      { id: 's2-2', speaker: 'marcus', t: 15, text: "We had dinner at my sister's place on Oak Street, then I went home." },
      { id: 's2-3', speaker: 'INV', t: 90, text: "Did you go to Mike Torres's house at any point that night?" },
      { id: 's2-4', speaker: 'marcus', t: 96, text: "No. I was never at Mike's that night." },
      { id: 's2-5', speaker: 'INV', t: 170, text: 'When did you last see Jordan Price?' },
      { id: 's2-6', speaker: 'marcus', t: 178, text: 'I never saw him after dinner. I went straight home.' },
      { id: 's2-7', speaker: 'INV', t: 252, text: 'What time did you get home?' },
      { id: 's2-8', speaker: 'marcus', t: 258, text: "Maybe ten? I'm not sure." },
    ],
  },
  {
    id: 'st3', label: 'Interview 3', short: 'Int 3', personId: 'dana', role: 'SUBJECT',
    recorded: '2026-03-17', durationSec: 1110, transcriptVersion: 2, sha256: '9f2c41e07b3a', color: '#009E73',
    segments: [
      { id: 's3-1', speaker: 'INV', t: 4, text: 'This is a follow-up interview with Dana Whitfield, March 17th.' },
      { id: 's3-2', speaker: 'INV', t: 782, text: "Let's go back to Saturday evening. When did you get to Mike's?" },
      { id: 's3-3', speaker: 'dana', t: 788, text: "I got to Mike's around seven. People were already there." },
      { id: 's3-4', speaker: 'INV', t: 860, text: 'And how long were you there?' },
      { id: 's3-5', speaker: 'dana', t: 871, text: "I was at Mike's house from around 8 until 9. Then I drove home." },
      { id: 's3-6', speaker: 'INV', t: 940, text: 'How many people were at the house?' },
      { id: 's3-7', speaker: 'dana', t: 946, text: 'I think there were maybe three people there.' },
      { id: 's3-8', speaker: 'INV', t: 1025, text: 'What were you driving that night?' },
      { id: 's3-9', speaker: 'dana', t: 1030, text: 'My blue sedan. The Corolla.' },
    ],
  },
  {
    id: 'st4', label: 'Interview 4', short: 'Int 4', personId: 'jordan', role: 'WITNESS',
    recorded: '2026-03-17', durationSec: 330, transcriptVersion: 1, sha256: '17aa93cf6e40', color: '#CC79A7',
    segments: [
      { id: 's4-1', speaker: 'INV', t: 10, text: "Mr. Price, were you at Mike's on the 14th?" },
      { id: 's4-2', speaker: 'jordan', t: 16, text: 'Yeah, I was there most of the evening.' },
      { id: 's4-3', speaker: 'INV', t: 80, text: 'Do you remember when Dana left?' },
      { id: 's4-4', speaker: 'jordan', t: 85, text: 'She was still in the kitchen at 8:40, I know because I checked my phone.' },
      { id: 's4-5', speaker: 'INV', t: 182, text: 'Did you see Marcus Hale that night?' },
      { id: 's4-6', speaker: 'jordan', t: 189, text: 'Yeah, we talked outside the store later that night. Just for a minute.' },
      { id: 's4-7', speaker: 'INV', t: 280, text: 'Which store?' },
      { id: 's4-8', speaker: 'jordan', t: 284, text: 'The Rapid Fuel on Hardy Street.' },
    ],
  },
  {
    id: 'st5', label: 'Interview 5', short: 'Int 5', personId: 'rosa', role: 'WITNESS',
    recorded: '2026-03-18', durationSec: 600, transcriptVersion: 1, sha256: 'e3d70b5a1c92', color: '#56B4E9',
    segments: [
      { id: 's5-1', speaker: 'INV', t: 450, text: 'Ms. Alvarez, you were working the register that night?' },
      { id: 's5-2', speaker: 'rosa', t: 456, text: 'Yes, I was on until eleven.' },
      { id: 's5-3', speaker: 'INV', t: 464, text: 'Did you see Dana Whitfield? This is her photo.' },
      { id: 's5-4', speaker: 'rosa', t: 471, text: 'I saw her at the gas station about eight twenty.' },
      { id: 's5-5', speaker: 'INV', t: 542, text: 'Do you remember what she was driving?' },
      { id: 's5-6', speaker: 'rosa', t: 548, text: 'A blue sedan, parked at pump four.' },
    ],
  },
  {
    id: 'st6', label: 'Interview 6', short: 'Int 6', personId: 'tom', role: 'WITNESS',
    recorded: '2026-03-20', durationSec: 260, transcriptVersion: 1, sha256: '5a09d4e8f173', color: '#7A5195',
    segments: [
      { id: 's6-1', speaker: 'INV', t: 9, text: 'Mr. Becker, you live next door to Mike Torres?' },
      { id: 's6-2', speaker: 'tom', t: 14, text: 'Right across the street, yeah.' },
      { id: 's6-3', speaker: 'INV', t: 40, text: 'What did you see on the evening of the 14th?' },
      { id: 's6-4', speaker: 'tom', t: 46, text: "I saw Dana pull out of Mike's driveway around ten after eight." },
      { id: 's6-5', speaker: 'INV', t: 118, text: 'What was she driving?' },
      { id: 's6-6', speaker: 'tom', t: 123, text: 'A black pickup. Pretty sure it was hers.' },
      { id: 's6-7', speaker: 'INV', t: 195, text: 'Did anyone else arrive later?' },
      { id: 's6-8', speaker: 'tom', t: 200, text: "A guy showed up around nine thirty. Tall, gray hoodie. I don't know his name." },
    ],
  },
]

const c = (x: Claim) => x
export const CLAIMS: Claim[] = [
  // Interview 1 — Mike Torres
  c({ id: 'M1', statementId: 'st1', segmentId: 's1-2', quote: 'Things got going around seven', paraphrase: "The gathering at Mike's House started around 7 PM.", predicate: 'OCCURRED', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'mike', place: "Mike's House", time: { phrase: 'around seven', envelope: ['18:50', '19:10'] } }),
  c({ id: 'M2', statementId: 'st1', segmentId: 's1-4', quote: 'Five people, counting me', paraphrase: "Five people were at Mike's House, including Mike.", predicate: 'QUANTITY_OF', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'mike', place: "Mike's House" }),
  c({ id: 'M3', statementId: 'st1', segmentId: 's1-6', quote: 'She left around 8:15, I think', paraphrase: "Dana Whitfield left Mike's House around 8:15 PM.", predicate: 'DEPARTED_FROM', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House", time: { phrase: 'around 8:15', envelope: ['20:05', '20:25'] }, flags: ['PM inferred'] }),
  c({ id: 'M4', statementId: 'st1', segmentId: 's1-8', quote: 'Marcus showed up around nine thirty', paraphrase: "Marcus Hale arrived at Mike's House around 9:30 PM.", predicate: 'ARRIVED_AT', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'marcus', place: "Mike's House", time: { phrase: 'around nine thirty', envelope: ['21:20', '21:40'] }, flags: ['PM inferred'] }),
  c({ id: 'M5', statementId: 'st1', segmentId: 's1-10', quote: "I don't remember what time everybody cleared out", paraphrase: "Mike doesn't recall when the gathering ended.", predicate: 'DEPARTED_FROM', polarity: 'AFFIRMED', certainty: 'NO_RECALL', basis: 'FIRST_HAND', subject: 'mike', place: "Mike's House", unresolved: 'Speaker does not recall' }),
  // Interview 2 — Marcus Hale
  c({ id: 'X1', statementId: 'st2', segmentId: 's2-2', quote: "We had dinner at my sister's place on Oak Street", paraphrase: "Marcus Hale had dinner at his sister's place on Oak Street.", predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'marcus', place: "Sister's place, Oak Street", time: { phrase: 'dinner', relative: true } }),
  c({ id: 'X2', statementId: 'st2', segmentId: 's2-4', quote: "I was never at Mike's that night", paraphrase: "Marcus Hale was not at Mike's House at any time that night.", predicate: 'PRESENT_AT', polarity: 'NEGATED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'marcus', place: "Mike's House", time: { phrase: 'never … that night (whole incident window)' } }),
  c({ id: 'X3', statementId: 'st2', segmentId: 's2-6', quote: 'I never saw him after dinner', paraphrase: 'Marcus Hale did not see Jordan Price after dinner.', predicate: 'SAW', polarity: 'NEGATED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'marcus', time: { phrase: 'after dinner', relative: true } }),
  c({ id: 'X4', statementId: 'st2', segmentId: 's2-8', quote: "Maybe ten? I'm not sure.", paraphrase: 'Marcus Hale got home around 10 PM.', predicate: 'ARRIVED_AT', polarity: 'AFFIRMED', certainty: 'UNSURE', basis: 'FIRST_HAND', subject: 'marcus', place: 'Home', time: { phrase: 'maybe ten', envelope: ['21:30', '22:30'] }, flags: ['PM inferred'] }),
  // Interview 3 — Dana Whitfield
  c({ id: 'D1', statementId: 'st3', segmentId: 's3-3', quote: "I got to Mike's around seven", paraphrase: "Dana Whitfield arrived at Mike's House around 7 PM.", predicate: 'ARRIVED_AT', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House", time: { phrase: 'around seven', envelope: ['18:50', '19:10'] } }),
  c({ id: 'D2', statementId: 'st3', segmentId: 's3-5', quote: "I was at Mike's house from around 8 until 9", paraphrase: "Dana Whitfield was at Mike's House from about 8 to 9 PM.", predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House", time: { phrase: 'from around 8 until 9', envelope: ['19:50', '21:05'], core: ['20:10', '20:55'] }, flags: ['PM inferred', 'Day inferred'] }),
  c({ id: 'D3', statementId: 'st3', segmentId: 's3-7', quote: 'I think there were maybe three people there', paraphrase: "About three people were at Mike's House.", predicate: 'QUANTITY_OF', polarity: 'AFFIRMED', certainty: 'UNSURE', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House" }),
  c({ id: 'D4', statementId: 'st3', segmentId: 's3-9', quote: 'My blue sedan', paraphrase: 'Dana Whitfield was driving her blue sedan.', predicate: 'HAD', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'dana' }),
  // Interview 4 — Jordan Price
  c({ id: 'J1', statementId: 'st4', segmentId: 's4-2', quote: 'I was there most of the evening', paraphrase: "Jordan Price was at Mike's House most of the evening.", predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'jordan', place: "Mike's House", time: { phrase: 'most of the evening', envelope: ['19:00', '22:30'] } }),
  c({ id: 'J2', statementId: 'st4', segmentId: 's4-4', quote: 'She was still in the kitchen at 8:40', paraphrase: "Dana Whitfield was still at Mike's House at 8:40 PM.", predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House", time: { phrase: 'at 8:40 (checked phone)', envelope: ['20:39', '20:41'] }, flags: ['PM inferred'] }),
  c({ id: 'J3', statementId: 'st4', segmentId: 's4-6', quote: 'we talked outside the store later that night', paraphrase: 'Jordan Price spoke with Marcus Hale outside the store later that night.', predicate: 'SPOKE_WITH', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'jordan', place: 'Rapid Fuel', time: { phrase: 'later that night', relative: true } }),
  c({ id: 'J4', statementId: 'st4', segmentId: 's4-8', quote: 'The Rapid Fuel on Hardy Street', paraphrase: 'The store was the Rapid Fuel on Hardy Street.', predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'jordan', place: 'Rapid Fuel' }),
  // Interview 5 — Rosa Alvarez
  c({ id: 'R0', statementId: 'st5', segmentId: 's5-2', quote: 'I was on until eleven', paraphrase: 'Rosa Alvarez worked the register until 11 PM.', predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'rosa', place: 'Rapid Fuel' }),
  c({ id: 'R1', statementId: 'st5', segmentId: 's5-4', quote: 'I saw her at the gas station about eight twenty', paraphrase: 'Dana Whitfield was at the Rapid Fuel gas station around 8:20 PM.', predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: 'Rapid Fuel', time: { phrase: 'about eight twenty', envelope: ['20:10', '20:30'] }, flags: ['PM inferred', 'Day inferred'] }),
  c({ id: 'R2', statementId: 'st5', segmentId: 's5-6', quote: 'A blue sedan', paraphrase: 'Dana Whitfield was driving a blue sedan.', predicate: 'OBSERVED_ATTRIBUTE', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'dana', place: 'Rapid Fuel' }),
  // Interview 6 — Tom Becker (newest)
  c({ id: 'T1', statementId: 'st6', segmentId: 's6-4', quote: "I saw Dana pull out of Mike's driveway around ten after eight", paraphrase: "Dana Whitfield left Mike's House around 8:10 PM.", predicate: 'DEPARTED_FROM', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House", time: { phrase: 'around ten after eight', envelope: ['20:00', '20:20'] }, flags: ['PM inferred'] }),
  c({ id: 'T2', statementId: 'st6', segmentId: 's6-6', quote: 'A black pickup. Pretty sure it was hers.', paraphrase: 'Dana Whitfield was driving a black pickup.', predicate: 'OBSERVED_ATTRIBUTE', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: "Mike's House" }),
  c({ id: 'T3', statementId: 'st6', segmentId: 's6-8', quote: 'A guy showed up around nine thirty', paraphrase: "An unidentified man arrived at Mike's House around 9:30 PM.", predicate: 'ARRIVED_AT', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: null, place: "Mike's House", time: { phrase: 'around nine thirty', envelope: ['21:20', '21:40'] }, unresolved: 'Person not identified' }),
]

export const FINDINGS: Finding[] = [
  {
    id: 'F1', type: 'CONFLICT', category: 'TEMPORAL_OVERLAP', strength: 'DEFINITE', method: 'RULE+LLM', scope: 'CROSS_ASSERTER', priority: 88,
    a: 'D2', b: 'R1', subjectId: 'dana',
    summary: "Dana Whitfield is placed at Mike's House (Interview 3) and at the Rapid Fuel gas station (Interview 5) at overlapping times.",
    why: [
      'Rule R1: the same person is placed at two different places at overlapping times.',
      'Interview 3 — "from around 8 until 9" → there 7:50–9:05 PM, certainly 8:10–8:55 PM.',
      'Interview 5 — "about eight twenty" → 8:10–8:30 PM.',
      "Mike's House and Rapid Fuel are different places.",
      'Overlap: 8:10–8:30 PM.',
    ],
    sensitivity: 'Depends on how "around" and "about" are read. If they allow ±15 min instead of ±10, this becomes Possible.',
    ai: { relation: 'Agrees accounts differ', confidence: 'High', rationale: 'Both quotes put Dana Whitfield in different places during 8:10–8:30 PM.', reconciliation: 'If the gas-station sighting in Interview 5 was on a different evening, the accounts are compatible.' },
  },
  {
    id: 'F2', type: 'CONFLICT', category: 'TEMPORAL_DISCREPANCY', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 84,
    a: 'T1', b: 'J2', subjectId: 'dana', newInLatestRun: true,
    summary: "Interview 6 has Dana Whitfield leaving Mike's House around 8:10 PM; Interview 4 places her still inside at 8:40 PM.",
    why: [
      'Rule R3: the same departure is timed differently and the windows do not overlap.',
      'Interview 6 — "around ten after eight" → left 8:00–8:20 PM.',
      'Interview 4 — "at 8:40" (checked phone) → still there 8:39–8:41 PM.',
      'Gap of at least 19 minutes (threshold: 5 minutes).',
    ],
  },
  {
    id: 'F3', type: 'CONFLICT', category: 'EXPLICIT', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 82,
    a: 'X2', b: 'M4', subjectId: 'marcus',
    summary: "Interview 2 says Marcus Hale was never at Mike's House that night; Interview 1 says he arrived around 9:30 PM.",
    why: [
      'Rule R7: same person, same place, one account affirms and one denies.',
      '"Never … that night" covers the whole incident window, 7:00–11:30 PM.',
      'Interview 1 — "around nine thirty" → 9:20–9:40 PM, inside that window.',
    ],
  },
  {
    id: 'F4', type: 'CONFLICT', category: 'OBJECT_ATTRIBUTE', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 79,
    a: 'R2', b: 'T2', subjectId: 'dana', newInLatestRun: true,
    summary: 'The vehicle Dana Whitfield was driving is described as a "blue sedan" (Interview 5) and a "black pickup" (Interview 6).',
    why: [
      'Rule R6: same object (Dana Whitfield\'s vehicle), same attribute.',
      'Sedan vs pickup: different body types.',
      'Blue vs black on its own would only be Possible (similar under low light).',
    ],
  },
  {
    id: 'F5', type: 'CONFLICT', category: 'TEMPORAL_DISCREPANCY', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 74,
    a: 'M3', b: 'J2', subjectId: 'dana',
    summary: "Interview 1 has Dana Whitfield leaving Mike's House around 8:15 PM; Interview 4 places her still inside at 8:40 PM.",
    why: [
      'Rule R3: the same departure is timed differently and the windows do not overlap.',
      'Interview 1 — "around 8:15, I think" → left 8:05–8:25 PM.',
      'Interview 4 — "at 8:40" → still there 8:39–8:41 PM.',
      'Gap of at least 14 minutes (threshold: 5 minutes).',
    ],
    sensitivity: 'If "around" allows ±20 min, the gap shrinks below 5 minutes and this becomes Possible.',
  },
  {
    id: 'F6', type: 'CONFLICT', category: 'NUMERIC', strength: 'POSSIBLE', method: 'RULE+LLM', scope: 'CROSS_ASSERTER', priority: 61,
    a: 'D3', b: 'M2', subjectId: 'mike',
    summary: 'Accounts differ on how many people were at Mike\'s House: "maybe three" (Interview 3) vs "five, counting me" (Interview 1).',
    why: [
      'Rule R5: same gathering, same kind of count (people present).',
      'Interview 3 is unsure ("I think … maybe"), so the strength is capped at Possible.',
    ],
    ai: { relation: 'Unsure', confidence: 'Medium', rationale: 'The counts differ, but Interview 3 is hedged and may not include the host.', reconciliation: 'Dana Whitfield may not have counted Mike Torres, or people who arrived after she left.' },
  },
  {
    id: 'F7', type: 'CONFLICT', category: 'SEMANTIC', strength: 'SEMANTIC_MEDIUM', method: 'LLM', scope: 'CROSS_ASSERTER', priority: 55,
    a: 'X3', b: 'J3', subjectId: 'marcus',
    summary: 'Interview 2 says Marcus Hale never saw Jordan Price after dinner; Interview 4 says they talked outside the store later that night.',
    why: [
      'No fixed-logic rule applies: different actions, and "after dinner" has no clock time.',
      'Sent for an AI check because both mention Marcus Hale and Jordan Price on the same night.',
      'Both quotes were checked word-for-word against the transcripts.',
    ],
    ai: { relation: 'Accounts differ', confidence: 'Medium', rationale: 'Interview 2 denies seeing Jordan after dinner; Interview 4 describes a conversation with Marcus later that night.', reconciliation: 'The time of dinner is not established; "later that night" may come before it.' },
  },
  {
    id: 'C1', type: 'CORROBORATION', category: 'CORROBORATION', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 30,
    a: 'M1', b: 'D1', subjectId: 'mike',
    summary: "Interviews 1 and 3 both have the gathering at Mike's House under way around 7 PM.",
    why: ['Rule R9: same place, consistent times (6:50–7:10 PM in both).'],
  },
  {
    id: 'C2', type: 'CORROBORATION', category: 'CORROBORATION', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 28,
    a: 'D4', b: 'R2', subjectId: 'dana',
    summary: 'Interviews 3 and 5 both describe Dana Whitfield\'s vehicle as a blue sedan.',
    why: ['Rule R9: same object, same attribute value.'],
  },
  {
    id: 'C3', type: 'CORROBORATION', category: 'CORROBORATION', strength: 'POSSIBLE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 26,
    a: 'M3', b: 'T1', subjectId: 'dana', newInLatestRun: true,
    summary: "Interviews 1 and 6 both have Dana Whitfield leaving Mike's House around 8:10–8:15 PM.",
    why: ['Rule R9: same departure; windows 8:05–8:25 PM and 8:00–8:20 PM overlap.'],
  },
  {
    id: 'C4', type: 'CORROBORATION', category: 'CORROBORATION', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 24,
    a: 'D2', b: 'J2', subjectId: 'dana',
    summary: "Interviews 3 and 4 both place Dana Whitfield at Mike's House at 8:40 PM.",
    why: ['Rule R9: same place; 8:40 PM falls inside "from around 8 until 9".'],
  },
]

// "What changed?" for the latest run (§9.4). Triggered by Interview 6.
export interface Run {
  id: string; trigger: string; at: string; newClaims: string[]; newlyCorroborated: string[]
  newConflicts: string[]; newTimelineConflicts: string[]; withheld: number; by: string
}
export const LATEST_RUN: Run = {
  id: 'run-0007',
  trigger: 'st6',
  at: '2026-03-20T16:42:00-05:00',
  newClaims: ['T1', 'T2', 'T3'],
  newlyCorroborated: ['M3'],
  newConflicts: ['F2', 'F4'],
  newTimelineConflicts: ['F2'],
  withheld: 0,
  by: '', // model id when the run used the AI service
}

// ── Waiting for analyst review (§5.5, §12.3) ────────────────────────────────────────────
// Interview 7 as the ASR + diarization produced it: speakers are unnamed and three risk words are uncertain.
// After approval, PENDING.claims stand in for the extractor's output (the spec's Gold* stub, §3.5).
export interface RiskToken { id: string; segmentId: string; heard: string; options: string[]; confidence: number; kind: 'Time' | 'Negation' | 'Name' | 'Word' }

export interface PendingStatement {
  statement: Statement // speakers are still diarization labels until the analyst maps them
  uploaded: string
  declaredInterviewee: string
  suggested: Record<string, { role: 'INVESTIGATOR' | Role; person: string }>
  tokens: RiskToken[]
  claims?: Claim[] // demo only: pre-written stand-in for the extractor
  findings?: Finding[]
}

export const PENDING: PendingStatement = {
  statement: {
    id: 'st7', label: 'Interview 7', short: 'Int 7', personId: '', role: 'WITNESS' as Role,
    recorded: '2026-03-21', durationSec: 200, transcriptVersion: 1, sha256: '0d6b2fa94e81', color: '#8C564B',
    segments: [
      { id: 's7-1', speaker: 'SPEAKER_00', t: 5, text: 'Ms. Ortiz, you run the night shift at Rapid Fuel?' },
      { id: 's7-2', speaker: 'SPEAKER_01', t: 11, text: 'Yes. I was in the back office most of the evening.' },
      { id: 's7-3', speaker: 'SPEAKER_00', t: 40, text: 'Did you see Dana Whitfield that night?' },
      { id: 's7-4', speaker: 'SPEAKER_01', t: 46, text: 'I saw her at pump four around eight fifty. She paid cash.' },
      { id: 's7-5', speaker: 'SPEAKER_00', t: 95, text: 'Was anyone with her?' },
      { id: 's7-6', speaker: 'SPEAKER_01', t: 101, text: 'No, she was alone. I did see anybody else in the car.' },
      { id: 's7-7', speaker: 'SPEAKER_00', t: 150, text: 'Did you see Marcus Hale?' },
      { id: 's7-8', speaker: 'SPEAKER_01', t: 156, text: "Marcos? No, I don't know him." },
    ] as Segment[],
  } satisfies Statement,
  uploaded: '2026-03-21 10:12',
  declaredInterviewee: 'lena',
  // Diarization's guess, shown as a suggestion the analyst confirms.
  suggested: { SPEAKER_00: { role: 'INVESTIGATOR', person: '' }, SPEAKER_01: { role: 'WITNESS', person: 'lena' } } as Record<string, { role: 'INVESTIGATOR' | Role; person: string }>,
  tokens: [
    { id: 'rt1', segmentId: 's7-4', heard: 'eight fifty', options: ['eight fifteen'], confidence: 0.38, kind: 'Time' },
    { id: 'rt2', segmentId: 's7-6', heard: 'I did see', options: ["I didn't see"], confidence: 0.52, kind: 'Negation' },
    { id: 'rt3', segmentId: 's7-8', heard: 'Marcos', options: ['Marcus'], confidence: 0.61, kind: 'Name' },
  ] as RiskToken[],
  // subject 'SELF' = first person, resolved from the speaker mapping (§6.2), never guessed.
  claims: [
    c({ id: 'L1', statementId: 'st7', segmentId: 's7-4', quote: 'I saw her at pump four around eight fifteen', paraphrase: 'Dana Whitfield was at the Rapid Fuel pumps around 8:15 PM.', predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'HEDGED', basis: 'FIRST_HAND', subject: 'dana', place: 'Rapid Fuel', time: { phrase: 'around eight fifteen', envelope: ['20:05', '20:25'] }, flags: ['PM inferred'] }),
    c({ id: 'L2', statementId: 'st7', segmentId: 's7-2', quote: 'I was in the back office most of the evening', paraphrase: 'The interviewee was in the Rapid Fuel back office most of the evening.', predicate: 'PRESENT_AT', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'SELF', place: 'Rapid Fuel', time: { phrase: 'most of the evening', envelope: ['19:00', '22:30'] } }),
    c({ id: 'L3', statementId: 'st7', segmentId: 's7-6', quote: 'she was alone', paraphrase: 'Dana Whitfield was alone at Rapid Fuel.', predicate: 'OBSERVED_ATTRIBUTE', polarity: 'AFFIRMED', certainty: 'CERTAIN', basis: 'FIRST_HAND', subject: 'dana', place: 'Rapid Fuel' }),
  ],
  findings: [
    {
      id: 'F8', type: 'CONFLICT', category: 'TEMPORAL_OVERLAP', strength: 'POSSIBLE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 66,
      a: 'D2', b: 'L1', subjectId: 'dana',
      summary: "Dana Whitfield is placed at Mike's House (Interview 3) and at the Rapid Fuel pumps (Interview 7) at overlapping times.",
      why: [
        'Rule R1: the same person is placed at two different places at overlapping times.',
        'Interview 3 — "from around 8 until 9" → there 7:50–9:05 PM, certainly 8:10–8:55 PM.',
        'Interview 7 — "around eight fifteen" → 8:05–8:25 PM.',
        'The windows overlap, but only partly inside the firm part of Interview 3, so this is Possible.',
      ],
    },
    {
      id: 'C5', type: 'CORROBORATION', category: 'CORROBORATION', strength: 'DEFINITE', method: 'RULE', scope: 'CROSS_ASSERTER', priority: 27,
      a: 'R1', b: 'L1', subjectId: 'dana',
      summary: 'Interviews 5 and 7 both place Dana Whitfield at Rapid Fuel around 8:15–8:20 PM.',
      why: ['Rule R9: same place; windows 8:10–8:30 PM and 8:05–8:25 PM overlap.'],
    },
  ] as Finding[],
}

export const PENDING_LIST: PendingStatement[] = [PENDING]
export const FOLDERS: string[] = []

// A whole case as the API stores it (services/api), and as the demo is snapshotted below.
export interface CaseDoc {
  id: string; title: string; incident: { date: string; start: string; end: string }
  people: Person[]; statements: Statement[]; pending: PendingStatement[]
  claims: Claim[]; findings: Finding[]; reviews: Record<string, unknown>
  latestRun: Run | null; version: number
  folders?: string[] // Statements tab folders, in order (kept even when empty)
}

// The untouched demo, captured before anything mutates the live arrays.
export const DEMO_DOC: CaseDoc = structuredClone({
  id: CASE.id, title: CASE.title, incident: CASE.window, people: PEOPLE, statements: STATEMENTS,
  pending: PENDING_LIST, claims: CLAIMS, findings: FINDINGS, reviews: {}, latestRun: LATEST_RUN, version: 0, folders: FOLDERS,
})

// Obsah hlasování: 6 otázek + finální syntéza.
// phase: vizuální doména (barva sloupců). type: 'quiz' = má správnou odpověď, 'poll' = jen rozložení.
// debrief: pointa, kterou vidí řečník na plátně po "Odhalit".
const QUESTIONS = [
  {
    id: 'm1', phase: 'det', type: 'quiz',
    text: '2 + 2 =',
    options: [ {id:'a',label:'4'}, {id:'b',label:'5'}, {id:'c',label:'22'}, {id:'d',label:'8'} ],
    correct: 'a',
    debrief: 'Jedna ověřitelná pravda. Všichni se shodnou. Tohle je deterministický svět.'
  },
  {
    id: 'm2', phase: 'det', type: 'quiz',
    text: '3 + 2 × 4 =',
    options: [ {id:'a',label:'11'}, {id:'b',label:'20'}, {id:'c',label:'24'}, {id:'d',label:'14'} ],
    correct: 'a',
    debrief: 'Kdo dal 20, četl zleva doprava. Mozek sáhl po zkratce, protože člověk je od přírody pravděpodobnostní stroj. A to je úplně v pohodě.'
  },
  {
    id: 'm3', phase: 'det', type: 'quiz',
    text: '(3 + 2) × 4 =',
    options: [ {id:'a',label:'20'}, {id:'b',label:'11'}, {id:'c',label:'24'}, {id:'d',label:'14'} ],
    correct: 'a',
    debrief: 'Jeden znak navíc (závorka) a výsledek je úplně jiný. V deterministické doméně rozhoduje přesnost zadání a pravidla, ne kontext.'
  },
  {
    id: 's1', phase: 'prob', type: 'poll',
    text: 'Jakou barvu má obloha?',
    options: [ {id:'blue',label:'Modrou'}, {id:'grey',label:'Šedivou'}, {id:'orange',label:'Oranžovou'}, {id:'black',label:'Černou'} ],
    debrief: 'Většina modrá, ale ne všichni. Konverguje to, a přesto tu není jedna jediná pravda.'
  },
  {
    id: 's2', phase: 'prob', type: 'poll',
    text: 'Jakou barvu má obloha při západu slunce?',
    options: [ {id:'blue',label:'Modrou'}, {id:'grey',label:'Šedivou'}, {id:'orange',label:'Oranžovou'}, {id:'black',label:'Černou'} ],
    debrief: 'Rozsypalo se to. Stejná otázka, jiný kontext, jiná pravda.'
  },
  {
    id: 's3', phase: 'prob', type: 'poll',
    text: 'Jakou barvu má obloha v noci?',
    options: [ {id:'blue',label:'Modrou'}, {id:'grey',label:'Šedivou'}, {id:'orange',label:'Oranžovou'}, {id:'black',label:'Černou'} ],
    debrief: 'Potřetí jinam. Není jedna správná odpověď, „modrá" je správně i špatně podle kontextu. Tady nenapíšeš IF. Tohle je doména LLM.'
  }
];

// Finální obrazovka po poslední otázce (jen plátno).
const OUTRO = {
  title: 'Takže: jeden správný přístup neexistuje.',
  lines: [
    'Deterministická úloha → deterministický nástroj (kód, pravidla, DB). Záleží na přesnosti a ověřitelnosti.',
    'Pravděpodobnostní úloha → pravděpodobnostní nástroj (LLM). Záleží na kontextu, ne na pravidlech.',
    'Reálný systém = kombinace. LLM chápe kontext a exaktní práci deleguje na deterministický nástroj.',
    'Boeing 737 MAX: tvrdé deterministické pravidlo (MCAS) na fuzzy realitu, z jednoho čidla, bez kontextu a bez lidského veta. Špatně zvolený bod na ose.',
    'Otázka nezní „AI ano/ne". Zní: instalujete si do firmy MCAS?'
  ]
};

module.exports = { QUESTIONS, OUTRO };

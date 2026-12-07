'use strict';
/**
 * Small English + Filipino profanity filter.
 * It is a first line of defence only — the admin page is the backstop.
 * Add words to the lists below as needed.
 */

// Matched as whole words after normalisation (avoids false positives like "class" or "Scunthorpe").
const WORDS = new Set([
  'fuck', 'fuk', 'fck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'cock', 'pussy', 'cunt',
  'slut', 'whore', 'nigger', 'nigga', 'fag', 'faggot', 'retard', 'porn', 'sex', 'rape',
  // Filipino
  'gago', 'gaga', 'tarantado', 'ulol', 'bobo', 'tanga', 'pakyu', 'tite', 'puki', 'pukinangina',
  'kantot', 'jakol', 'iyot', 'pota', 'potang', 'putang', 'punyeta', 'putangina', 'tangina',
  'bwisit', 'buwisit', 'pokpok', 'puta', 'shunga',
]);

// Long, unambiguous stems also matched inside a single word (catches "fuuuck", "motherfucker").
// Short words such as "cunt" are deliberately NOT here: they would flag innocent words like "Scunthorpe".
const STEMS = [
  'fuck', 'bitch', 'nigger', 'nigga', 'faggot', 'asshole',
  'putangina', 'tangina', 'tarantado', 'punyeta', 'pukinang', 'kantot',
];

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '+': 't' };

function normalise(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[0134578@$!+]/g, (c) => LEET[c] || c)
    .replace(/(.)\1{2,}/g, '$1$1'); // "fuuuuck" -> "fuuck"
}

function squash(s) {
  return s.replace(/(.)\1+/g, '$1').replace(/[^a-z]/g, ''); // letters only, doubles collapsed
}

const STEMS_SQ = STEMS.map(squash);

function wordIsBad(word) {
  const sq = squash(word);
  if (!sq) return false;
  return WORDS.has(word) || WORDS.has(sq) || STEMS_SQ.some((stem) => sq.includes(stem));
}

function isProfane(text) {
  if (!text) return false;
  const tokens = normalise(text).split(/[^a-z]+/).filter(Boolean);

  // 1) Each word on its own.
  if (tokens.some(wordIsBad)) return true;

  // 2) Runs of single letters written with spaces or dots: "f u c k", "f.u.c.k".
  let run = '';
  for (const t of [...tokens, '']) {
    if (t.length === 1) {
      run += t;
    } else {
      if (run.length >= 3 && wordIsBad(run)) return true;
      run = '';
    }
  }
  return false;
}

module.exports = { isProfane };

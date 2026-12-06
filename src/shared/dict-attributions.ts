/** An open dictionary or word list Inlay's built-in data comes from, credited in Settings → About. */
export interface DictAttribution {
  id: string;
  name: string;
  languages: string;
  license: string;
  url: string;
}

export const OPEN_SOURCE_DICT_ATTRIBUTIONS: readonly DictAttribution[] = [
  {
    id: 'cc-cedict',
    name: 'CC-CEDICT',
    languages: 'Chinese ↔ English',
    license: 'CC BY-SA 4.0',
    url: 'https://cc-cedict.org/',
  },
  {
    id: 'jmdict',
    name: 'JMdict / EDRDG',
    languages: 'Japanese ↔ English',
    license: 'CC BY-SA 4.0',
    url: 'https://www.edrdg.org/jmdict/j_jmdict.html',
  },
  {
    id: 'krdict',
    name: 'KRDict (National Institute of Korean Language)',
    languages: 'Korean ↔ English / Vietnamese',
    license: 'CC BY-SA 2.0 KR',
    url: 'https://krdict.korean.go.kr/',
  },
  {
    id: 'kaikki',
    name: 'English Wiktionary / Kaikki.org',
    languages: 'English, Japanese, Chinese, Korean, Spanish',
    license: 'CC BY-SA 4.0',
    url: 'https://en.wiktionary.org/',
  },
  {
    id: 'oewn',
    name: 'Open English WordNet',
    languages: 'English (multiword expressions & sense validation)',
    license: 'CC BY 4.0',
    url: 'https://github.com/globalwordnet/english-wordnet',
  },
  {
    id: 'ecdict',
    name: 'ECDICT',
    languages: 'English → Chinese',
    license: 'MIT',
    url: 'https://github.com/skywind3000/ECDICT',
  },
  {
    id: 'jlpt-decks',
    name: 'Open Anki JLPT Decks',
    languages: 'Japanese (JLPT N5–N1)',
    license: 'MIT / CC BY-SA',
    url: 'https://github.com/jamsinclair/open-anki-jlpt-decks',
  },
  {
    id: 'olp-cefrj',
    name: 'OLP English CEFR-J & Octanove',
    languages: 'English (CEFR A1–C1)',
    license: 'CC BY-SA 4.0',
    url: 'https://github.com/openlanguageprofiles/olp-en-cefrj',
  },
  {
    id: 'frequencywords',
    name: 'Hermit Dave FrequencyWords',
    languages: 'Spanish (OpenSubtitles CEFR frequency)',
    license: 'CC BY-SA 4.0',
    url: 'https://github.com/hermitdave/FrequencyWords',
  },
];

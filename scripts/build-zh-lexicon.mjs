// @ts-check
/**
 * Deterministic generator for `src/shared/data/zh-lexicon.json`.
 *
 * Reads HSK 1-5 vocabulary from `hsk_levels.tsv` and Chinese-English definitions
 * from CC-CEDICT (`cedict_ts.u8`, CC-BY-SA-4.0), merges curated homonyms and
 * 100+ Vietnamese everyday triggers, and emits a compact ~2,300-2,500-word lexicon (< 500 KB).
 *
 * Usage:
 *   node scripts/build-zh-lexicon.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXT_ROOT = path.resolve(__dirname, '..');
const ZHENZHU_MACOS_DIR =
  process.env.ZHENZHU_MACOS_DIR ?? path.resolve(EXT_ROOT, '../zhenzhu-monorepo/apps/macos/Zhenzhu');
const HSK_TSV_PATH = path.join(ZHENZHU_MACOS_DIR, 'hsk_levels.tsv');
const CEDICT_PATH = path.join(ZHENZHU_MACOS_DIR, 'cedict_ts.u8');
const OUTPUT_PATH = path.join(EXT_ROOT, 'src/shared/data/zh-lexicon.json');

const TARGET_MAX_ENTRIES = 2380;
const MAX_JSON_BYTES = 500 * 1024;

const TONE_MAP = {
  a: ['ā', 'á', 'ǎ', 'à'],
  e: ['ē', 'é', 'ě', 'è'],
  i: ['ī', 'í', 'ǐ', 'ì'],
  o: ['ō', 'ó', 'ǒ', 'ò'],
  u: ['ū', 'ú', 'ǔ', 'ù'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
  A: ['Ā', 'Á', 'Ǎ', 'À'],
  E: ['Ē', 'É', 'Ě', 'È'],
  I: ['Ī', 'Í', 'Ǐ', 'Ì'],
  O: ['Ō', 'Ó', 'Ǒ', 'Ò'],
  U: ['Ū', 'Ú', 'Ǔ', 'Ù'],
  Ü: ['Ǖ', 'Ǘ', 'Ǚ', 'Ǜ'],
};

const VOWELS_RE = /[aeiouüAEIOUÜ]/;

/**
 * Converts a single numbered pinyin syllable (e.g. "hang2", "lv4", "u:2")
 * into tone-marked pinyin.
 * @param {string} rawSyllable
 * @returns {string}
 */
export function convertSyllableToToneMarked(rawSyllable) {
  const normalized = rawSyllable
    .replace(/u:/g, 'ü')
    .replace(/U:/g, 'Ü')
    .replace(/v/g, 'ü')
    .replace(/V/g, 'Ü');
  const match = normalized.match(/^([a-zA-ZüÜ]+)([1-5])$/);
  if (!match) {
    return normalized;
  }
  const base = match[1];
  const tone = Number(match[2]);
  if (tone === 5 || Number.isNaN(tone) || tone < 1 || tone > 4) {
    return base;
  }

  const lower = base.toLowerCase();
  let targetIdx = -1;
  const aIdx = lower.indexOf('a');
  const eIdx = lower.indexOf('e');
  if (aIdx !== -1) {
    targetIdx = aIdx;
  } else if (eIdx !== -1) {
    targetIdx = eIdx;
  } else if (lower.includes('ou')) {
    targetIdx = lower.indexOf('o');
  } else {
    for (let i = base.length - 1; i >= 0; i -= 1) {
      if (VOWELS_RE.test(base[i])) {
        targetIdx = i;
        break;
      }
    }
  }

  if (targetIdx === -1) {
    return base;
  }

  const ch = base[targetIdx];
  const toned = TONE_MAP[ch]?.[tone - 1];
  if (!toned) {
    return base;
  }
  return base.slice(0, targetIdx) + toned + base.slice(targetIdx + 1);
}

/**
 * Converts CC-CEDICT bracketed numbered pinyin (e.g. "yin2 hang2", "yi1 dian3 r5")
 * into clean tone-marked Pinyin.
 * @param {string} rawPinyin
 * @returns {string}
 */
export function convertNumberedPinyin(rawPinyin) {
  const parts = rawPinyin.trim().split(/\s+/).filter(Boolean);
  const converted = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === 'r5' && converted.length > 0) {
      converted[converted.length - 1] += 'r';
      continue;
    }
    const syl = convertSyllableToToneMarked(part);
    if (
      converted.length > 0 &&
      /^[aeoāáǎàēéěèōóǒòAEOĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(syl) &&
      /[a-zA-ZüÜāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]$/.test(converted[converted.length - 1])
    ) {
      converted.push(`'${syl}`);
    } else {
      converted.push(syl);
    }
  }
  return converted.join('');
}

const EN_STOPWORDS = new Set([
  'a', 'an', 'the', 'to', 'in', 'of', 'and', 'or', 'is', 'am', 'are', 'was', 'were',
  'be', 'been', 'being', 'it', 'its', 'he', 'him', 'his', 'she', 'her', 'hers',
  'we', 'us', 'our', 'they', 'them', 'their', 'you', 'your', 'i', 'me', 'my',
  'as', 'at', 'by', 'for', 'on', 'with', 'from', 'into', 'onto', 'upon', 'out',
  'off', 'up', 'down', 'over', 'under', 'about', 'after', 'before', 'between',
  'through', 'during', 'without', 'within', 'against', 'toward', 'towards',
  'that', 'this', 'these', 'those', 'which', 'who', 'whom', 'whose', 'what',
  'where', 'when', 'why', 'how', 'if', 'then', 'else', 'than', 'so', 'such',
  'very', 'too', 'also', 'just', 'only', 'even', 'still', 'already', 'yet',
  'not', 'no', 'nor', 'neither', 'either', 'both', 'all', 'any', 'each', 'every',
  'some', 'many', 'much', 'more', 'most', 'few', 'little', 'other', 'another',
  'same', 'different', 'own', 'can', 'could', 'will', 'would', 'shall', 'should',
  'may', 'might', 'must', 'do', 'does', 'did', 'done', 'have', 'has', 'had',
  'having', 'make', 'get', 'got', 'let', 'put', 'set', 'say', 'said', 'take',
  'took', 'come', 'came', 'see', 'saw', 'give', 'gave', 'use', 'used', 'go',
  'one', 'two', 'three', 'first', 'second', 'etc', 'sth', 'sb', 'oneself',
  'eg', 'fig', 'lit', 'coll', 'tw', 'pr', 'abbr', 'something', 'someone',
  'somebody', 'anything', 'everything', 'nothing', 'thing', 'things', 'way',
  'ways', 'part', 'kind', 'sort', 'mr', 'mrs', 'ms',
  'past', 'since', 'until', 'while', 'across', 'along', 'around', 'above',
  'below', 'behind', 'beside', 'besides', 'beyond', 'inside', 'outside', 'among',
  'except', 'despite', 'whether', 'though', 'although', 'unless', 'therefore',
  'however', 'moreover', 'meanwhile', 'otherwise', 'instead', 'perhaps', 'maybe',
  'almost', 'nearly', 'quite', 'rather', 'really', 'actually', 'usually',
  'always', 'never', 'often', 'sometimes', 'seldom', 'ever',
]);

// Words/particles/pronouns/numbers we never want to auto-extract as WSD triggers
const SKIP_LEMMAS = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '着', '过', '地', '得', '呀', '哇', '啦', '嘛', '么',
  '我', '你', '您', '他', '她', '它', '我们', '你们', '他们', '她们', '它们', '自己', '大家',
  '这', '这儿', '这里', '这么', '这个', '这些', '那', '那儿', '那里', '那么', '那个', '那些',
  '哪', '哪儿', '哪里', '哪个', '哪些', '谁', '什么', '怎么', '怎么样', '怎样', '多少', '几',
  '一', '二', '两', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万', '零',
  '个', '位', '本', '张', '条', '件', '只', '双', '副', '套', '次', '回', '遍', '趟', '顿',
  '是', '有', '在', '不', '没', '没有', '很', '太', '真', '最', '更', '都', '也', '就', '才',
  '还', '再', '又', '把', '被', '给', '让', '叫', '向', '往', '从', '到', '对', '跟', '和',
  '或', '或者', '还是', '而', '而且', '但', '但是', '可是', '因为', '所以', '如果', '要是',
  '虽然', '不过', '然后', '于是', '只要', '只有', '无论', '不管', '即使', '的话',
  '上', '下', '前', '后', '左', '右', '里', '外', '中', '内', '旁', '边', '东', '西', '南', '北',
  '去', '来', '做', '作', '当', '成', '为', '于', '以', '之', '其', '所', '能', '会', '要', '想',
  '好', '坏', '多', '少', '早', '晚', '高', '低', '长', '短', '远', '近', '重', '轻',
]);

/**
 * Curated entries preserved verbatim from the original ZH_CORE_LEXICON so all
 * existing unit/integration tests and evals remain 100% deterministic.
 * @type {readonly import('../src/shared/types.js').WordLexiconEntry[]}
 */
const CURATED_ZH_ENTRIES = [
  {
    id: 'zh:bank',
    targetLang: 'zh',
    lemma: '银行',
    reading: 'yínháng',
    glossEn: 'bank (financial) / riverbank',
    glossVi: 'ngân hàng / bờ sông',
    level: 'hsk3',
    enTriggers: ['bank', 'banks'],
    viTriggers: ['ngân hàng', 'bờ sông'],
    targetTriggers: ['银行', '河岸'],
    isAmbiguous: true,
    senses: [
      {
        id: 'finance',
        descriptionEn: 'financial institution where money is deposited or lent',
        targetText: '银行',
        reading: 'yínháng',
        gloss: 'financial bank',
        isMatch: true,
      },
      {
        id: 'river',
        descriptionEn: 'land alongside a river or stream',
        targetText: '河岸',
        reading: 'héàn',
        gloss: 'riverbank',
        isMatch: false,
      },
    ],
  },
  {
    id: 'zh:duong_sugar_road',
    targetLang: 'zh',
    lemma: '路',
    reading: 'lù',
    glossEn: 'road / sugar (homonym in VI: đường)',
    glossVi: 'đường đi / đường ăn',
    level: 'hsk2',
    enTriggers: ['road', 'sugar'],
    viTriggers: ['đường'],
    targetTriggers: ['路', '糖'],
    isAmbiguous: true,
    senses: [
      {
        id: 'road',
        descriptionEn: 'a street, path, or way for travel',
        targetText: '路',
        reading: 'lù',
        gloss: 'road / path',
        isMatch: true,
      },
      {
        id: 'sugar',
        descriptionEn: 'sweet crystalline substance used in food',
        targetText: '糖',
        reading: 'táng',
        gloss: 'sugar',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:flower_spend',
    targetLang: 'zh',
    lemma: '花',
    reading: 'huā',
    glossEn: 'flower / to spend (time or money)',
    glossVi: 'bông hoa / tiêu (tiền, thời gian)',
    level: 'hsk3',
    enTriggers: ['flower', 'spend'],
    viTriggers: ['hoa', 'tiêu'],
    targetTriggers: ['花'],
    isAmbiguous: true,
    senses: [
      {
        id: 'blossom',
        descriptionEn: 'blossom or flowering plant',
        targetText: '花',
        reading: 'huā',
        gloss: 'flower',
        isMatch: true,
      },
      {
        id: 'spend',
        descriptionEn: 'to spend money, time, or effort',
        targetText: '花',
        reading: 'huā',
        gloss: 'to spend',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:da_hit_play',
    targetLang: 'zh',
    lemma: '打',
    reading: 'dǎ',
    glossEn: 'hit / play (ball) / make a call / type',
    glossVi: 'đánh / chơi (bóng) / gọi điện / gõ',
    level: 'hsk3',
    enTriggers: ['hit', 'play', 'call', 'type'],
    viTriggers: ['đánh', 'gọi', 'gõ'],
    targetTriggers: ['打'],
    isAmbiguous: true,
    senses: [
      {
        id: 'hit',
        descriptionEn: 'to strike or hit physically',
        targetText: '打',
        reading: 'dǎ',
        gloss: 'hit',
        isMatch: true,
      },
      {
        id: 'play_sport',
        descriptionEn: 'to play a ball sport or game',
        targetText: '打',
        reading: 'dǎ',
        gloss: 'play (sport)',
        isMatch: true,
      },
      {
        id: 'make_call',
        descriptionEn: 'to dial or make a phone call',
        targetText: '打电话',
        reading: 'dǎ diànhuà',
        gloss: 'make a phone call',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:xing_hang',
    targetLang: 'zh',
    lemma: '行',
    reading: 'xíng / háng',
    glossEn: 'okay / walk / row / profession',
    glossVi: 'được / đi / hàng / ngành nghề',
    level: 'hsk3',
    enTriggers: ['okay', 'row', 'profession'],
    viTriggers: ['được', 'hàng', 'ngành'],
    targetTriggers: ['行'],
    isAmbiguous: true,
    senses: [
      {
        id: 'okay',
        descriptionEn: 'acceptable, capable, or alright (xíng)',
        targetText: '行',
        reading: 'xíng',
        gloss: 'okay / capable',
        isMatch: true,
      },
      {
        id: 'row_trade',
        descriptionEn: 'a line, row, or business firm (háng)',
        targetText: '行',
        reading: 'háng',
        gloss: 'line / business',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:light',
    targetLang: 'zh',
    lemma: '灯',
    reading: 'dēng',
    glossEn: 'light (lamp) / light (not heavy)',
    glossVi: 'đèn / nhẹ',
    level: 'hsk2',
    enTriggers: ['light'],
    viTriggers: ['đèn', 'nhẹ'],
    targetTriggers: ['灯', '光', '轻'],
    isAmbiguous: true,
    senses: [
      {
        id: 'lamp',
        descriptionEn: 'illumination or electric lamp',
        targetText: '灯',
        reading: 'dēng',
        gloss: 'light / lamp',
        isMatch: true,
      },
      {
        id: 'not_heavy',
        descriptionEn: 'having little weight',
        targetText: '轻',
        reading: 'qīng',
        gloss: 'lightweight',
        isMatch: false,
      },
    ],
  },
  {
    id: 'zh:spring',
    targetLang: 'zh',
    lemma: '春天',
    reading: 'chūntiān',
    glossEn: 'spring (season) / water spring / coil',
    glossVi: 'mùa xuân / suối / lò xo',
    level: 'hsk2',
    enTriggers: ['spring'],
    viTriggers: ['mùa xuân', 'suối'],
    targetTriggers: ['春天', '泉水', '弹簧'],
    isAmbiguous: true,
    senses: [
      {
        id: 'season',
        descriptionEn: 'the season between winter and summer',
        targetText: '春天',
        reading: 'chūntiān',
        gloss: 'spring season',
        isMatch: true,
      },
      {
        id: 'water_source',
        descriptionEn: 'natural source of groundwater',
        targetText: '泉水',
        reading: 'quánshuǐ',
        gloss: 'natural spring',
        isMatch: false,
      },
    ],
  },
  {
    id: 'zh:ban_table_discuss',
    targetLang: 'zh',
    lemma: '桌子',
    reading: 'zhuōzi',
    glossEn: 'table (furniture) / discuss (VI: bàn)',
    glossVi: 'cái bàn / bàn bạc',
    level: 'hsk1',
    enTriggers: ['table', 'desk'],
    viTriggers: ['bàn'],
    targetTriggers: ['桌子', '讨论'],
    isAmbiguous: true,
    senses: [
      {
        id: 'furniture',
        descriptionEn: 'piece of furniture with a flat top',
        targetText: '桌子',
        reading: 'zhuōzi',
        gloss: 'table',
        isMatch: true,
      },
      {
        id: 'discuss',
        descriptionEn: 'to discuss or talk over a topic',
        targetText: '讨论',
        reading: 'tǎolùn',
        gloss: 'discuss',
        isMatch: false,
      },
    ],
  },
  {
    id: 'zh:nuoc_water_country',
    targetLang: 'zh',
    lemma: '水',
    reading: 'shuǐ',
    glossEn: 'water / country (VI: nước)',
    glossVi: 'nước uống / đất nước',
    level: 'hsk1',
    enTriggers: ['water'],
    viTriggers: ['nước'],
    targetTriggers: ['水', '国家'],
    isAmbiguous: true,
    senses: [
      {
        id: 'liquid',
        descriptionEn: 'clear liquid water for drinking or washing',
        targetText: '水',
        reading: 'shuǐ',
        gloss: 'water',
        isMatch: true,
      },
      {
        id: 'country',
        descriptionEn: 'nation or country',
        targetText: '国家',
        reading: 'guójiā',
        gloss: 'country',
        isMatch: false,
      },
    ],
  },
  {
    id: 'zh:apple',
    targetLang: 'zh',
    lemma: '苹果',
    reading: 'píngguǒ',
    glossEn: 'apple',
    glossVi: 'quả táo',
    level: 'hsk1',
    enTriggers: ['apple', 'apples'],
    viTriggers: ['táo', 'quả táo'],
    targetTriggers: ['苹果'],
    isAmbiguous: false,
    senses: [
      {
        id: 'fruit',
        descriptionEn: 'crisp round fruit',
        targetText: '苹果',
        reading: 'píngguǒ',
        gloss: 'apple',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:computer',
    targetLang: 'zh',
    lemma: '电脑',
    reading: 'diànnǎo',
    glossEn: 'computer',
    glossVi: 'máy tính',
    level: 'hsk1',
    enTriggers: ['computer', 'laptop'],
    viTriggers: ['máy tính'],
    targetTriggers: ['电脑'],
    isAmbiguous: false,
    senses: [
      {
        id: 'device',
        descriptionEn: 'electronic computing device',
        targetText: '电脑',
        reading: 'diànnǎo',
        gloss: 'computer',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:time',
    targetLang: 'zh',
    lemma: '时间',
    reading: 'shíjiān',
    glossEn: 'time',
    glossVi: 'thời gian',
    level: 'hsk2',
    enTriggers: ['time'],
    viTriggers: ['thời gian'],
    targetTriggers: ['时间'],
    isAmbiguous: false,
    senses: [
      {
        id: 'duration',
        descriptionEn: 'measured period or duration',
        targetText: '时间',
        reading: 'shíjiān',
        gloss: 'time',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:work',
    targetLang: 'zh',
    lemma: '工作',
    reading: 'gōngzuò',
    glossEn: 'work / job',
    glossVi: 'công việc',
    level: 'hsk2',
    enTriggers: ['work', 'job'],
    viTriggers: ['công việc', 'làm việc'],
    targetTriggers: ['工作'],
    isAmbiguous: false,
    senses: [
      {
        id: 'job',
        descriptionEn: 'employment or task to perform',
        targetText: '工作',
        reading: 'gōngzuò',
        gloss: 'work / job',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:friend',
    targetLang: 'zh',
    lemma: '朋友',
    reading: 'péngyou',
    glossEn: 'friend',
    glossVi: 'bạn bè',
    level: 'hsk1',
    enTriggers: ['friend', 'friends'],
    viTriggers: ['bạn bè', 'người bạn', 'bạn thân'],
    targetTriggers: ['朋友'],
    isAmbiguous: false,
    senses: [
      {
        id: 'friend',
        descriptionEn: 'person whom one knows and likes',
        targetText: '朋友',
        reading: 'péngyou',
        gloss: 'friend',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:book',
    targetLang: 'zh',
    lemma: '书',
    reading: 'shū',
    glossEn: 'book',
    glossVi: 'sách',
    level: 'hsk1',
    enTriggers: ['book', 'books'],
    viTriggers: ['sách', 'quyển sách'],
    targetTriggers: ['书'],
    isAmbiguous: false,
    senses: [
      {
        id: 'book',
        descriptionEn: 'written or printed work',
        targetText: '书',
        reading: 'shū',
        gloss: 'book',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:school',
    targetLang: 'zh',
    lemma: '学校',
    reading: 'xuéxiào',
    glossEn: 'school',
    glossVi: 'trường học',
    level: 'hsk1',
    enTriggers: ['school'],
    viTriggers: ['trường học', 'trường'],
    targetTriggers: ['学校'],
    isAmbiguous: false,
    senses: [
      {
        id: 'school',
        descriptionEn: 'educational institution',
        targetText: '学校',
        reading: 'xuéxiào',
        gloss: 'school',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:weather',
    targetLang: 'zh',
    lemma: '天气',
    reading: 'tiānqì',
    glossEn: 'weather',
    glossVi: 'thời tiết',
    level: 'hsk1',
    enTriggers: ['weather'],
    viTriggers: ['thời tiết'],
    targetTriggers: ['天气'],
    isAmbiguous: false,
    senses: [
      {
        id: 'weather',
        descriptionEn: 'atmospheric conditions',
        targetText: '天气',
        reading: 'tiānqì',
        gloss: 'weather',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:coffee',
    targetLang: 'zh',
    lemma: '咖啡',
    reading: 'kāfēi',
    glossEn: 'coffee',
    glossVi: 'cà phê',
    level: 'hsk2',
    enTriggers: ['coffee'],
    viTriggers: ['cà phê'],
    targetTriggers: ['咖啡'],
    isAmbiguous: false,
    senses: [
      {
        id: 'coffee',
        descriptionEn: 'brewed coffee beverage',
        targetText: '咖啡',
        reading: 'kāfēi',
        gloss: 'coffee',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:phone',
    targetLang: 'zh',
    lemma: '电话',
    reading: 'diànhuà',
    glossEn: 'telephone / phone call',
    glossVi: 'điện thoại',
    level: 'hsk1',
    enTriggers: ['phone', 'telephone'],
    viTriggers: ['điện thoại'],
    targetTriggers: ['电话'],
    isAmbiguous: false,
    senses: [
      {
        id: 'phone',
        descriptionEn: 'telephone device or call',
        targetText: '电话',
        reading: 'diànhuà',
        gloss: 'phone',
        isMatch: true,
      },
    ],
  },
  {
    id: 'zh:problem',
    targetLang: 'zh',
    lemma: '问题',
    reading: 'wèntí',
    glossEn: 'problem / question',
    glossVi: 'vấn đề / câu hỏi',
    level: 'hsk2',
    enTriggers: ['problem', 'question', 'issue'],
    viTriggers: ['vấn đề', 'câu hỏi'],
    targetTriggers: ['问题'],
    isAmbiguous: false,
    senses: [
      {
        id: 'problem',
        descriptionEn: 'matter needing solution or question',
        targetText: '问题',
        reading: 'wèntí',
        gloss: 'problem / question',
        isMatch: true,
      },
    ],
  },
];

// Curated Vietnamese triggers & homonym annotations merged cleanly on top of HSK 1-5 entries.
/** @type {Record<string, { glossVi: string; viTriggers: string[]; homonymSenses?: Array<{ id: string; descriptionEn: string; targetText?: string; reading?: string; gloss?: string; isMatch: boolean }> }>} */
const VI_ENRICHMENT = {
  医院: { glossVi: 'bệnh viện', viTriggers: ['bệnh viện'] },
  学习: { glossVi: 'học tập', viTriggers: ['học tập'] },
  公司: { glossVi: 'công ty', viTriggers: ['công ty'] },
  超市: { glossVi: 'siêu thị', viTriggers: ['siêu thị'] },
  饭馆: { glossVi: 'nhà hàng / quán ăn', viTriggers: ['nhà hàng', 'quán ăn'] },
  机场: { glossVi: 'sân bay', viTriggers: ['sân bay'] },
  地铁: { glossVi: 'tàu điện ngầm', viTriggers: ['tàu điện'] },
  公园: { glossVi: 'công viên', viTriggers: ['công viên'] },
  习惯: { glossVi: 'thói quen', viTriggers: ['thói quen'] },
  计划: { glossVi: 'kế hoạch', viTriggers: ['kế hoạch'] },
  会议: { glossVi: 'cuộc họp', viTriggers: ['cuộc họp'] },
  健康: { glossVi: 'sức khỏe', viTriggers: ['sức khỏe'] },
  经验: { glossVi: 'kinh nghiệm', viTriggers: ['kinh nghiệm'] },
  文化: { glossVi: 'văn hóa', viTriggers: ['văn hóa'] },
  社会: { glossVi: 'xã hội', viTriggers: ['xã hội'] },
  环境: { glossVi: 'môi trường', viTriggers: ['môi trường'] },
  技术: { glossVi: 'công nghệ / kỹ thuật', viTriggers: ['công nghệ', 'kỹ thuật'] },
  信息: { glossVi: 'thông tin', viTriggers: ['thông tin'] },
  数据: { glossVi: 'dữ liệu', viTriggers: ['dữ liệu'] },
  顾客: { glossVi: 'khách hàng', viTriggers: ['khách hàng'] },
  市场: { glossVi: 'thị trường', viTriggers: ['thị trường'] },
  经济: { glossVi: 'kinh tế', viTriggers: ['kinh tế'] },
  投资: { glossVi: 'đầu tư', viTriggers: ['đầu tư'] },
  价格: { glossVi: 'giá cả', viTriggers: ['giá cả'] },
  质量: { glossVi: 'chất lượng', viTriggers: ['chất lượng'] },
  服务: { glossVi: 'dịch vụ', viTriggers: ['dịch vụ'] },
  产品: { glossVi: 'sản phẩm', viTriggers: ['sản phẩm'] },
  旅游: { glossVi: 'du lịch', viTriggers: ['du lịch'] },
  宾馆: { glossVi: 'khách sạn', viTriggers: ['khách sạn'] },
  护照: { glossVi: 'hộ chiếu', viTriggers: ['hộ chiếu'] },
  行李: { glossVi: 'hành lý', viTriggers: ['hành lý'] },
  地图: { glossVi: 'bản đồ', viTriggers: ['bản đồ'] },
  图书馆: { glossVi: 'thư viện', viTriggers: ['thư viện'] },
  家庭: { glossVi: 'gia đình', viTriggers: ['gia đình'] },
  城市: { glossVi: 'thành phố', viTriggers: ['thành phố'] },
  早上: { glossVi: 'buổi sáng', viTriggers: ['buổi sáng'] },
  晚上: { glossVi: 'buổi tối', viTriggers: ['buổi tối'] },
  今天: { glossVi: 'hôm nay', viTriggers: ['hôm nay'] },
  明天: { glossVi: 'ngày mai', viTriggers: ['ngày mai'] },
  昨天: { glossVi: 'hôm qua', viTriggers: ['hôm qua'] },
  雨: { glossVi: 'mưa', viTriggers: ['mưa'] },
  钱: { glossVi: 'tiền', viTriggers: ['tiền'] },
  家: {
    glossVi: 'nhà / gia đình',
    viTriggers: ['nhà'],
    homonymSenses: [
      { id: 'home', descriptionEn: 'home or family residence', targetText: '家', reading: 'jiā', gloss: 'home', isMatch: true },
      { id: 'building', descriptionEn: 'physical house or building', targetText: '房子', reading: 'fángzi', gloss: 'house', isMatch: true },
    ],
  },
  车: { glossVi: 'xe', viTriggers: ['xe'] },
  新: { glossVi: 'mới', viTriggers: ['mới'] },
  旧: { glossVi: 'cũ', viTriggers: ['cũ'] },
  快: { glossVi: 'nhanh', viTriggers: ['nhanh'] },
  慢: { glossVi: 'chậm', viTriggers: ['chậm'] },
  难: { glossVi: 'khó', viTriggers: ['khó'] },
  容易: { glossVi: 'dễ', viTriggers: ['dễ'] },
  漂亮: { glossVi: 'đẹp', viTriggers: ['đẹp'] },
  大: { glossVi: 'lớn', viTriggers: ['lớn'] },
  小: { glossVi: 'nhỏ', viTriggers: ['nhỏ'] },
  吃: { glossVi: 'ăn', viTriggers: ['ăn'] },
  喝: { glossVi: 'uống', viTriggers: ['uống'] },
  读: { glossVi: 'đọc', viTriggers: ['đọc'] },
  写: { glossVi: 'viết', viTriggers: ['viết'] },
  买: { glossVi: 'mua', viTriggers: ['mua'] },
  听: { glossVi: 'nghe', viTriggers: ['nghe'] },
  说: { glossVi: 'nói', viTriggers: ['nói'] },
  看: { glossVi: 'nhìn / xem', viTriggers: ['nhìn', 'xem'] },
  喜欢: { glossVi: 'thích', viTriggers: ['thích'] },
  开始: { glossVi: 'bắt đầu', viTriggers: ['bắt đầu'] },
  结束: { glossVi: 'kết thúc', viTriggers: ['kết thúc'] },
  帮助: { glossVi: 'giúp đỡ', viTriggers: ['giúp đỡ'] },
  明白: { glossVi: 'hiểu', viTriggers: ['hiểu'] },
  记得: {
    glossVi: 'nhớ (ghi nhớ / nhớ nhung)',
    viTriggers: ['nhớ'],
    homonymSenses: [
      { id: 'remember', descriptionEn: 'to remember or recall a fact', targetText: '记得', reading: 'jìde', gloss: 'remember', isMatch: true },
      { id: 'miss', descriptionEn: 'to miss or long for someone', targetText: '想念', reading: 'xiǎngniàn', gloss: 'miss', isMatch: true },
    ],
  },
  忘记: { glossVi: 'quên', viTriggers: ['quên'] },
  准备: { glossVi: 'chuẩn bị', viTriggers: ['chuẩn bị'] },
  改变: { glossVi: 'thay đổi', viTriggers: ['thay đổi'] },
  发展: { glossVi: 'phát triển', viTriggers: ['phát triển'] },
  解决: { glossVi: 'giải quyết', viTriggers: ['giải quyết'] },
  选择: { glossVi: 'lựa chọn', viTriggers: ['lựa chọn'] },
  决定: { glossVi: 'quyết định', viTriggers: ['quyết định'] },
  机会: { glossVi: 'cơ hội', viTriggers: ['cơ hội'] },
  未来: { glossVi: 'tương lai', viTriggers: ['tương lai'] },
  过去: { glossVi: 'quá khứ', viTriggers: ['quá khứ'] },
  现在: { glossVi: 'hiện tại', viTriggers: ['hiện tại'] },
  医生: { glossVi: 'bác sĩ', viTriggers: ['bác sĩ'] },
  老师: { glossVi: 'giáo viên', viTriggers: ['giáo viên'] },
  学生: { glossVi: 'học sinh', viTriggers: ['học sinh'] },
  语言: { glossVi: 'ngôn ngữ', viTriggers: ['ngôn ngữ'] },
  音乐: { glossVi: 'âm nhạc', viTriggers: ['âm nhạc'] },
  电影: { glossVi: 'phim ảnh', viTriggers: ['phim ảnh'] },
  体育: { glossVi: 'thể thao', viTriggers: ['thể thao'] },
  夏天: { glossVi: 'mùa hè', viTriggers: ['mùa hè'] },
  冬天: { glossVi: 'mùa đông', viTriggers: ['mùa đông'] },
  太阳: { glossVi: 'mặt trời', viTriggers: ['mặt trời'] },
  月亮: { glossVi: 'mặt trăng', viTriggers: ['mặt trăng'] },
  海: { glossVi: 'biển', viTriggers: ['biển'] },
  山: { glossVi: 'núi', viTriggers: ['núi'] },
  河: { glossVi: 'sông', viTriggers: ['sông'] },
  树: { glossVi: 'cây', viTriggers: ['cây'] },
  衣服: { glossVi: 'quần áo', viTriggers: ['quần áo'] },
  鞋: { glossVi: 'giày', viTriggers: ['giày'] },
  茶: { glossVi: 'trà', viTriggers: ['trà'] },
  米饭: { glossVi: 'cơm', viTriggers: ['cơm'] },
  面包: { glossVi: 'bánh mì', viTriggers: ['bánh mì'] },
  肉: { glossVi: 'thịt', viTriggers: ['thịt'] },
  鱼: { glossVi: 'cá', viTriggers: ['cá'] },
  水果: { glossVi: 'trái cây', viTriggers: ['trái cây'] },
  颜色: { glossVi: 'màu sắc', viTriggers: ['màu sắc'] },
  名字: { glossVi: 'tên', viTriggers: ['tên'] },
  故事: { glossVi: 'câu chuyện', viTriggers: ['câu chuyện'] },
  历史: { glossVi: 'lịch sử', viTriggers: ['lịch sử'] },
  科学: { glossVi: 'khoa học', viTriggers: ['khoa học'] },
  教育: { glossVi: 'giáo dục', viTriggers: ['giáo dục'] },
  政府: { glossVi: 'chính phủ', viTriggers: ['chính phủ'] },
  法律: { glossVi: 'pháp luật', viTriggers: ['pháp luật'] },
  安全: { glossVi: 'an toàn', viTriggers: ['an toàn'] },
  危险: { glossVi: 'nguy hiểm', viTriggers: ['nguy hiểm'] },
  成功: { glossVi: 'thành công', viTriggers: ['thành công'] },
  失败: { glossVi: 'thất bại', viTriggers: ['thất bại'] },
  希望: { glossVi: 'hy vọng', viTriggers: ['hy vọng'] },
  世界: { glossVi: 'thế giới', viTriggers: ['thế giới'] },
  国家: { glossVi: 'quốc gia', viTriggers: ['quốc gia'] },
  生活: { glossVi: 'cuộc sống', viTriggers: ['cuộc sống'] },
  目标: { glossVi: 'mục tiêu', viTriggers: ['mục tiêu'] },
  结果: { glossVi: 'kết quả', viTriggers: ['kết quả'] },
  方法: { glossVi: 'phương pháp', viTriggers: ['phương pháp'] },
  研究: { glossVi: 'nghiên cứu', viTriggers: ['nghiên cứu'] },
  保护: { glossVi: 'bảo vệ', viTriggers: ['bảo vệ'] },
  管理: { glossVi: 'quản lý', viTriggers: ['quản lý'] },
  设计: { glossVi: 'thiết kế', viTriggers: ['thiết kế'] },
  交流: { glossVi: 'giao lưu', viTriggers: ['giao lưu'] },
  合作: { glossVi: 'hợp tác', viTriggers: ['hợp tác'] },
};

/**
 * @returns {Map<string, 'hsk1' | 'hsk2' | 'hsk3' | 'hsk4' | 'hsk5'>}
 */
function loadHsk1To5Map() {
  const raw = fs.readFileSync(HSK_TSV_PATH, 'utf8');
  const map = new Map();
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith('#') || line.startsWith('simplified')) continue;
    const parts = line.split('\t');
    const simp = parts[0]?.trim();
    if (!simp) continue;
    const oldNum = parts[1] ? Number.parseInt(parts[1], 10) : 99;
    const newNum = parts[2] && !parts[2].includes('-') ? Number.parseInt(parts[2], 10) : 99;
    const lvl = Math.min(
      Number.isNaN(oldNum) ? 99 : oldNum,
      Number.isNaN(newNum) ? 99 : newNum,
    );
    if (lvl >= 1 && lvl <= 5) {
      const existing = map.get(simp);
      const next = /** @type {'hsk1' | 'hsk2' | 'hsk3' | 'hsk4' | 'hsk5'} */ (`hsk${lvl}`);
      if (!existing || next < existing) {
        map.set(simp, next);
      }
    }
  }
  return map;
}

/**
 * @param {string} rawDef
 * @returns {string[]}
 */
function cleanCedictSenses(rawDef) {
  const rawParts = rawDef.split('/').map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const part of rawParts) {
    if (
      /^(CL:|also pr\.|Taiwan pr\.|also written|variant of|old variant of|erhua variant of|see\s|abbr\.\s+for|surname\s|\(surname\)|classifier for|measure word for|\(measure word|\(archaic\)|archaic\s|used in\s)/i.test(
        part,
      )
    ) {
      continue;
    }
    if (/\(archaic\)/i.test(part)) {
      continue;
    }
    let cleaned = part
      .replace(/[\u4e00-\u9fff]+\|[\u4e00-\u9fff]+\[[^\]]+\]/g, '')
      .replace(/[\u4e00-\u9fff]+\[[^\]]+\]/g, '')
      .replace(/\[[^\]]+\]/g, '')
      .replace(/\((?:abbr\.|see|same as|also written)\s*for?\s*\)/gi, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned || /^[,;.\-()]+$/.test(cleaned)) continue;
    if (/^(coll\.|fig\.|lit\.|Tw)$/i.test(cleaned)) continue;

    out.push(cleaned);
  }
  return out;
}

/**
 * Extracts crisp 1-2 word lowercase English triggers from cleaned CC-CEDICT senses.
 * @param {string[]} senses
 * @returns {string[]}
 */
function extractEnTriggers(senses) {
  const triggers = [];
  const seen = new Set();

  for (const sense of senses) {
    const withoutParens = sense.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    const clauses = withoutParens.split(/[;,]/);

    for (const rawClause of clauses) {
      let phrase = rawClause.trim().toLowerCase();
      phrase = phrase.replace(/^(to be|to|a|an|the)\s+/i, '').trim();
      if (!phrase) continue;
      if (!/^[a-z]+(?:\s+[a-z]+)?$/.test(phrase)) continue;

      const words = phrase.split(/\s+/);
      if (words.length === 1) {
        const w = words[0];
        if (w.length < 3 || EN_STOPWORDS.has(w)) continue;
      } else if (words.length === 2) {
        const [w1, w2] = words;
        if (w1.length < 2 || w2.length < 2) continue;
        if (EN_STOPWORDS.has(w1) || EN_STOPWORDS.has(w2)) continue;
      } else {
        continue;
      }

      if (!seen.has(phrase)) {
        seen.add(phrase);
        triggers.push(phrase);
      }
      if (triggers.length >= 2) {
        return triggers;
      }
    }
  }
  return triggers;
}

/**
 * Produces a concise English gloss string (max 44 chars).
 * @param {string[]} senses
 * @returns {string}
 */
function formatConciseGloss(senses) {
  const items = [];
  for (const s of senses) {
    const clean = s.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    items.push(clean);
    if (items.join(' / ').length >= 36 || items.length >= 2) break;
  }
  const joined = items.join(' / ');
  return joined.length > 44 ? `${joined.slice(0, 41).trim()}...` : joined;
}

/**
 * @param {Map<string, 'hsk1' | 'hsk2' | 'hsk3' | 'hsk4' | 'hsk5'>} hskMap
 */
function loadCedictByHsk(hskMap) {
  const raw = fs.readFileSync(CEDICT_PATH, 'utf8');
  /** @type {Map<string, Array<{ pinyin: string; reading: string; senses: string[] }>>} */
  const bySimp = new Map();

  for (const line of raw.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.+)\/\s*$/);
    if (!m) continue;
    const simp = m[2];
    if (!hskMap.has(simp)) continue;
    if (SKIP_LEMMAS.has(simp)) continue;
    if (!/^[\u4e00-\u9fff]+$/.test(simp)) continue;

    const rawPinyin = m[3];
    const cleanSenses = cleanCedictSenses(m[4]);
    if (cleanSenses.length === 0) continue;

    const reading = convertNumberedPinyin(rawPinyin);
    const list = bySimp.get(simp) ?? [];
    list.push({ pinyin: rawPinyin, reading, senses: cleanSenses });
    bySimp.set(simp, list);
  }

  return bySimp;
}

function main() {
  if (!fs.existsSync(HSK_TSV_PATH)) {
    throw new Error(`Missing HSK TSV file at ${HSK_TSV_PATH}`);
  }
  if (!fs.existsSync(CEDICT_PATH)) {
    throw new Error(`Missing CC-CEDICT file at ${CEDICT_PATH}`);
  }

  const hskMap = loadHsk1To5Map();
  const cedictByLemma = loadCedictByHsk(hskMap);

  const reservedEnTriggers = new Set();
  const reservedViTriggers = new Set();
  const curatedLemmas = new Set();
  for (const entry of CURATED_ZH_ENTRIES) {
    curatedLemmas.add(entry.lemma);
    for (const t of entry.enTriggers) reservedEnTriggers.add(t.toLowerCase().trim());
    for (const t of entry.viTriggers) reservedViTriggers.add(t.toLowerCase().trim());
  }

  const candidateLemmas = [...cedictByLemma.keys()]
    .filter((lemma) => !curatedLemmas.has(lemma))
    .sort((a, b) => {
      const la = hskMap.get(a) ?? 'hsk5';
      const lb = hskMap.get(b) ?? 'hsk5';
      if (la !== lb) return la.localeCompare(lb);
      const lenPrefA = a.length >= 2 ? 0 : 1;
      const lenPrefB = b.length >= 2 ? 0 : 1;
      if (lenPrefA !== lenPrefB) return lenPrefA - lenPrefB;
      return a.localeCompare(b, 'zh-Hans-CN');
    });

  /** @type {Array<import('../src/shared/types.js').WordLexiconEntry & { _distinctMeanings: Array<{ reading: string; descriptionEn: string }> }>} */
  const generatedPool = [];

  for (const lemma of candidateLemmas) {
    const level = hskMap.get(lemma) ?? 'hsk5';
    const records = cedictByLemma.get(lemma) ?? [];
    records.sort((a, b) => {
      const capA = /^[A-Z]/.test(a.pinyin) ? 1 : 0;
      const capB = /^[A-Z]/.test(b.pinyin) ? 1 : 0;
      return capA - capB;
    });

    const primaryRecord = records[0];
    if (!primaryRecord) continue;

    const allCleanSenses = [];
    for (const rec of records) {
      for (const s of rec.senses) {
        if (!allCleanSenses.includes(s)) {
          allCleanSenses.push(s);
        }
      }
    }

    const rawEnTriggers = extractEnTriggers(allCleanSenses).filter(
      (t) => !reservedEnTriggers.has(t),
    );
    const viMeta = VI_ENRICHMENT[lemma];
    const viTriggers = (viMeta?.viTriggers ?? []).filter((t) => !reservedViTriggers.has(t.toLowerCase()));

    if (rawEnTriggers.length === 0 && viTriggers.length === 0) {
      continue;
    }

    const glossEn = formatConciseGloss(primaryRecord.senses);
    if (!glossEn) continue;

    const distinctMeanings = [];
    for (const rec of records) {
      for (const s of rec.senses) {
        const short = s.length > 48 ? `${s.slice(0, 45).trim()}...` : s;
        if (!distinctMeanings.some((d) => d.descriptionEn === short && d.reading === rec.reading)) {
          distinctMeanings.push({ reading: rec.reading, descriptionEn: short });
        }
      }
    }

    generatedPool.push({
      id: `zh:${lemma}`,
      targetLang: 'zh',
      lemma,
      reading: primaryRecord.reading,
      glossEn,
      glossVi: viMeta?.glossVi ?? '',
      level,
      enTriggers: rawEnTriggers,
      viTriggers,
      targetTriggers: [lemma],
      senses: [],
      isAmbiguous: false,
      _distinctMeanings: distinctMeanings,
    });
  }

  const viEnriched = generatedPool.filter((e) => e.viTriggers.length > 0);
  const otherGenerated = generatedPool.filter((e) => e.viTriggers.length === 0);
  const maxGenerated = TARGET_MAX_ENTRIES - CURATED_ZH_ENTRIES.length;
  const selected = [...viEnriched, ...otherGenerated].slice(0, maxGenerated);

  // Detect English trigger homonyms across selected entries without exploding synonyms.
  // First, check how many distinct entries claim each trigger; if > 3 entries claim the same
  // generic English word (e.g. "really", "join", "handle"), assign that trigger only to the
  // earliest-HSK primary entry and keep up to 2-3 genuinely distinct homonyms on true ambiguous triggers.
  /** @type {Map<string, typeof selected>} */
  const triggerToEntries = new Map();
  for (const entry of selected) {
    for (const trig of entry.enTriggers) {
      const list = triggerToEntries.get(trig) ?? [];
      list.push(entry);
      triggerToEntries.set(trig, list);
    }
  }

  for (const [trig, list] of triggerToEntries.entries()) {
    if (list.length < 2) continue;
    // Keep at most 2 distinct meanings per trigger (genuine homonym pair); strip redundant claims
    // from additional synonyms so we don't mark 1,000+ everyday words as ambiguous.
    const kept = [];
    const seenRoots = new Set();
    for (const item of list) {
      const root = item.glossEn.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/)[0] ?? '';
      if (kept.length === 0) {
        seenRoots.add(root);
        kept.push(item);
      } else if (kept.length < 2 && !seenRoots.has(root)) {
        seenRoots.add(root);
        kept.push(item);
      } else {
        item.enTriggers = item.enTriggers.filter((t) => t !== trig);
      }
    }
    triggerToEntries.set(trig, kept);
  }

  // Filter out any generated entries that lost all triggers and have no viTriggers
  const activeSelected = selected.filter(
    (entry) => entry.enTriggers.length > 0 || entry.viTriggers.length > 0,
  );

  for (const entry of activeSelected) {
    const viMeta = VI_ENRICHMENT[entry.lemma];
    if (viMeta?.homonymSenses && viMeta.homonymSenses.length >= 2) {
      entry.isAmbiguous = true;
      entry.senses = viMeta.homonymSenses.slice(0, 4);
      continue;
    }

    const competingEntries = [];
    for (const trig of entry.enTriggers) {
      const matches = triggerToEntries.get(trig) ?? [];
      if (matches.length >= 2) {
        for (const other of matches) {
          if (other.lemma !== entry.lemma && !competingEntries.some((c) => c.lemma === other.lemma)) {
            competingEntries.push(other);
          }
        }
      }
    }

    if (competingEntries.length > 0) {
      entry.isAmbiguous = true;
      const senses = [
        {
          id: 's0',
          descriptionEn: entry.glossEn,
          isMatch: true,
        },
      ];
      for (let i = 0; i < Math.min(3, competingEntries.length); i += 1) {
        const comp = competingEntries[i];
        senses.push({
          id: `s${i + 1}`,
          descriptionEn: comp.glossEn,
          targetText: comp.lemma,
          reading: comp.reading,
          isMatch: true,
        });
      }
      entry.senses = senses;
      continue;
    }

    const distinctReadings = new Set(entry._distinctMeanings.map((d) => d.reading));
    if (distinctReadings.size >= 2) {
      entry.isAmbiguous = true;
      const seenReadings = new Set();
      const senses = [];
      for (const d of entry._distinctMeanings) {
        if (seenReadings.has(d.reading)) continue;
        seenReadings.add(d.reading);
        senses.push({
          id: `r${senses.length}`,
          descriptionEn: d.descriptionEn,
          ...(d.reading !== entry.reading ? { reading: d.reading } : {}),
          isMatch: true,
        });
        if (senses.length >= 4) break;
      }
      entry.senses = senses;
    }
  }

  const cleanedSelected = activeSelected.map(({ _distinctMeanings: _dm, ...rest }) => rest);
  const finalEntries = [...CURATED_ZH_ENTRIES, ...cleanedSelected];

  // Omit redundant default fields in JSON (`targetLang: 'zh'`, empty arrays/strings,
  // `isAmbiguous: false`, and `targetTriggers: [lemma]`) so ~2,500 entries stay well under 500 KB.
  // `src/shared/presets.ts` hydrates these defaults at module load.
  const compactEntries = finalEntries.map((e) => {
    /** @type {Record<string, unknown>} */
    const out = {
      id: e.id,
      lemma: e.lemma,
      reading: e.reading,
      glossEn: e.glossEn,
      level: e.level,
      enTriggers: e.enTriggers,
    };
    if (e.glossVi) out.glossVi = e.glossVi;
    if (e.viTriggers.length > 0) out.viTriggers = e.viTriggers;
    if (e.targetTriggers.length !== 1 || e.targetTriggers[0] !== e.lemma) {
      out.targetTriggers = e.targetTriggers;
    }
    if (e.isAmbiguous) out.isAmbiguous = true;
    if (e.senses.length > 0) out.senses = e.senses;
    return out;
  });

  const jsonLines = ['['];
  for (let i = 0; i < compactEntries.length; i += 1) {
    const comma = i < compactEntries.length - 1 ? ',' : '';
    jsonLines.push(`${JSON.stringify(compactEntries[i])}${comma}`);
  }
  jsonLines.push(']');
  const outputText = `${jsonLines.join('\n')}\n`;

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, outputText, 'utf8');

  const byteSize = Buffer.byteLength(outputText, 'utf8');
  const ambiguousCount = finalEntries.filter((e) => e.isAmbiguous).length;
  const viTriggerCount = finalEntries.reduce((acc, e) => acc + e.viTriggers.length, 0);

  if (finalEntries.length < 2000) {
    throw new Error(`Expected >= 2000 entries, got ${finalEntries.length}`);
  }
  if (byteSize >= MAX_JSON_BYTES) {
    throw new Error(`zh-lexicon.json exceeded 500 KB limit: ${byteSize} bytes`);
  }

  console.log(
    `Generated ${OUTPUT_PATH}: ${finalEntries.length} entries (${ambiguousCount} ambiguous, ${viTriggerCount} VI triggers), ${(byteSize / 1024).toFixed(1)} KB (${byteSize} bytes).`,
  );
}

main();

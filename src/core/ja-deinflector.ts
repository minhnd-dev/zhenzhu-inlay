/**
 * Lightweight Yomitan-style rule-based Japanese deinflector (~18KB, zero MeCab dependency).
 * Supports multi-step inflection chains across ichidan, godan, i-adj, na-adj, suru, and kuru.
 */

export interface DeinflectionCandidate {
  term: string;
  rules: number;
  reasons: string[];
}

// Bitmask rule categories matching Yomitan's part-of-speech compatibility flags
const RULE_NONE = 0;
const RULE_ICHIDAN = 1 << 0; // v1
const RULE_GODAN = 1 << 1; // v5
const RULE_I_ADJ = 1 << 2; // adj-i
const RULE_KURU = 1 << 3; // vk
const RULE_SURU = 1 << 4; // vs
const RULE_NA_ADJ = 1 << 5; // adj-na / noun
const RULE_VERB = RULE_ICHIDAN | RULE_GODAN | RULE_KURU | RULE_SURU;
const RULE_ALL = RULE_VERB | RULE_I_ADJ | RULE_NA_ADJ;

interface DeinflectRule {
  kanaIn: string;
  kanaOut: string;
  rulesIn: number;
  rulesOut: number;
  reason: string;
}

type ReasonEntry = readonly [reason: string, rules: readonly DeinflectRule[]];

function r(
  kanaIn: string,
  kanaOut: string,
  rulesIn: number,
  rulesOut: number,
  reason: string,
): DeinflectRule {
  return { kanaIn, kanaOut, rulesIn, rulesOut, reason };
}

const REASON_GROUPS: readonly ReasonEntry[] = [
  [
    'polite past negative',
    [
      r('ませんでした', 'る', 0, RULE_ICHIDAN, 'polite past negative'),
      r('いませんでした', 'う', 0, RULE_GODAN, 'polite past negative'),
      r('きませんでした', 'く', 0, RULE_GODAN, 'polite past negative'),
      r('ぎませんでした', 'ぐ', 0, RULE_GODAN, 'polite past negative'),
      r('しませんでした', 'す', 0, RULE_GODAN, 'polite past negative'),
      r('ちませんでした', 'つ', 0, RULE_GODAN, 'polite past negative'),
      r('にませんでした', 'ぬ', 0, RULE_GODAN, 'polite past negative'),
      r('びませんでした', 'ぶ', 0, RULE_GODAN, 'polite past negative'),
      r('みませんでした', 'む', 0, RULE_GODAN, 'polite past negative'),
      r('りませんでした', 'る', 0, RULE_GODAN, 'polite past negative'),
      r('しませんでした', 'する', 0, RULE_SURU, 'polite past negative'),
      r('来ませんでした', '来る', 0, RULE_KURU, 'polite past negative'),
      r('きませんでした', 'くる', 0, RULE_KURU, 'polite past negative'),
      r('きませんでした', '来る', 0, RULE_KURU, 'polite past negative'),
    ],
  ],
  [
    'polite negative',
    [
      r('ません', 'る', 0, RULE_ICHIDAN, 'polite negative'),
      r('いません', 'う', 0, RULE_GODAN, 'polite negative'),
      r('きません', 'く', 0, RULE_GODAN, 'polite negative'),
      r('ぎません', 'ぐ', 0, RULE_GODAN, 'polite negative'),
      r('しません', 'す', 0, RULE_GODAN, 'polite negative'),
      r('ちません', 'つ', 0, RULE_GODAN, 'polite negative'),
      r('にません', 'ぬ', 0, RULE_GODAN, 'polite negative'),
      r('びません', 'ぶ', 0, RULE_GODAN, 'polite negative'),
      r('みません', 'む', 0, RULE_GODAN, 'polite negative'),
      r('りません', 'る', 0, RULE_GODAN, 'polite negative'),
      r('しません', 'する', 0, RULE_SURU, 'polite negative'),
      r('来ません', '来る', 0, RULE_KURU, 'polite negative'),
      r('きません', 'くる', 0, RULE_KURU, 'polite negative'),
      r('きません', '来る', 0, RULE_KURU, 'polite negative'),
    ],
  ],
  [
    'polite past',
    [
      r('ました', 'る', 0, RULE_ICHIDAN, 'polite past'),
      r('いました', 'う', 0, RULE_GODAN, 'polite past'),
      r('きました', 'く', 0, RULE_GODAN, 'polite past'),
      r('ぎました', 'ぐ', 0, RULE_GODAN, 'polite past'),
      r('しました', 'す', 0, RULE_GODAN, 'polite past'),
      r('ちました', 'つ', 0, RULE_GODAN, 'polite past'),
      r('にました', 'ぬ', 0, RULE_GODAN, 'polite past'),
      r('びました', 'ぶ', 0, RULE_GODAN, 'polite past'),
      r('みました', 'む', 0, RULE_GODAN, 'polite past'),
      r('りました', 'る', 0, RULE_GODAN, 'polite past'),
      r('しました', 'する', 0, RULE_SURU, 'polite past'),
      r('来ました', '来る', 0, RULE_KURU, 'polite past'),
      r('きました', 'くる', 0, RULE_KURU, 'polite past'),
      r('きました', '来る', 0, RULE_KURU, 'polite past'),
      r('でした', '', 0, RULE_NA_ADJ, 'polite past'),
    ],
  ],
  [
    'polite',
    [
      r('ます', 'る', 0, RULE_ICHIDAN, 'polite'),
      r('います', 'う', 0, RULE_GODAN, 'polite'),
      r('きます', 'く', 0, RULE_GODAN, 'polite'),
      r('ぎます', 'ぐ', 0, RULE_GODAN, 'polite'),
      r('します', 'す', 0, RULE_GODAN, 'polite'),
      r('ちます', 'つ', 0, RULE_GODAN, 'polite'),
      r('にます', 'ぬ', 0, RULE_GODAN, 'polite'),
      r('びます', 'ぶ', 0, RULE_GODAN, 'polite'),
      r('みます', 'む', 0, RULE_GODAN, 'polite'),
      r('ります', 'る', 0, RULE_GODAN, 'polite'),
      r('します', 'する', 0, RULE_SURU, 'polite'),
      r('来ます', '来る', 0, RULE_KURU, 'polite'),
      r('きます', 'くる', 0, RULE_KURU, 'polite'),
      r('きます', '来る', 0, RULE_KURU, 'polite'),
      r('です', '', 0, RULE_NA_ADJ, 'polite'),
    ],
  ],
  [
    'progressive / -te iru',
    [
      r('ている', 'て', RULE_ICHIDAN, RULE_VERB, '-te iru'),
      r('でいる', 'で', RULE_ICHIDAN, RULE_GODAN, '-te iru'),
      r('てる', 'て', RULE_ICHIDAN, RULE_VERB, '-te ru'),
      r('でる', 'で', RULE_ICHIDAN, RULE_GODAN, '-te ru'),
      r('ていない', 'て', RULE_I_ADJ, RULE_VERB, '-te inai'),
      r('でいない', 'で', RULE_I_ADJ, RULE_GODAN, '-te inai'),
      r('ていた', 'て', 0, RULE_VERB, '-te ita'),
      r('でいた', 'で', 0, RULE_GODAN, '-te ita'),
      r('ていました', 'て', 0, RULE_VERB, '-te imashita'),
      r('でいました', 'で', 0, RULE_GODAN, '-te imashita'),
      r('ています', 'て', 0, RULE_VERB, '-te imasu'),
      r('でいます', 'で', 0, RULE_GODAN, '-te imasu'),
      r('ていません', 'て', 0, RULE_VERB, '-te imasen'),
      r('でいません', 'で', 0, RULE_GODAN, '-te imasen'),
      r('てた', 'て', 0, RULE_VERB, '-te ta'),
      r('でた', 'で', 0, RULE_GODAN, '-te ta'),
      r('てしまう', 'て', RULE_GODAN, RULE_VERB, '-te shimau'),
      r('でしまう', 'で', RULE_GODAN, RULE_GODAN, '-te shimau'),
      r('てしまった', 'て', 0, RULE_VERB, '-te shimatta'),
      r('でしまった', 'で', 0, RULE_GODAN, '-te shimatta'),
      r('ちゃう', 'て', RULE_GODAN, RULE_VERB, '-chau'),
      r('じゃう', 'で', RULE_GODAN, RULE_GODAN, '-jau'),
      r('ちゃった', 'て', 0, RULE_VERB, '-chatta'),
      r('じゃった', 'で', 0, RULE_GODAN, '-jatta'),
      r('ておく', 'て', RULE_GODAN, RULE_VERB, '-te oku'),
      r('でおく', 'で', RULE_GODAN, RULE_GODAN, '-te oku'),
      r('てみる', 'て', RULE_ICHIDAN, RULE_VERB, '-te miru'),
      r('でみる', 'で', RULE_ICHIDAN, RULE_GODAN, '-te miru'),
      r('ていく', 'て', RULE_GODAN, RULE_VERB, '-te iku'),
      r('でいく', 'で', RULE_GODAN, RULE_GODAN, '-te iku'),
      r('てくる', 'て', RULE_KURU, RULE_VERB, '-te kuru'),
      r('でくる', 'で', RULE_KURU, RULE_GODAN, '-te kuru'),
    ],
  ],
  [
    'past / -ta',
    [
      r('た', 'る', 0, RULE_ICHIDAN, 'past'),
      r('った', 'う', 0, RULE_GODAN, 'past'),
      r('った', 'つ', 0, RULE_GODAN, 'past'),
      r('った', 'る', 0, RULE_GODAN, 'past'),
      r('いた', 'く', 0, RULE_GODAN, 'past'),
      r('いだ', 'ぐ', 0, RULE_GODAN, 'past'),
      r('した', 'す', 0, RULE_GODAN, 'past'),
      r('んだ', 'ぬ', 0, RULE_GODAN, 'past'),
      r('んだ', 'ぶ', 0, RULE_GODAN, 'past'),
      r('んだ', 'む', 0, RULE_GODAN, 'past'),
      r('行った', '行く', 0, RULE_GODAN, 'past'),
      r('いった', 'いく', 0, RULE_GODAN, 'past'),
      r('した', 'する', 0, RULE_SURU, 'past'),
      r('来た', '来る', 0, RULE_KURU, 'past'),
      r('きた', 'くる', 0, RULE_KURU, 'past'),
      r('きた', '来る', 0, RULE_KURU, 'past'),
      r('かった', 'い', 0, RULE_I_ADJ, 'past'),
      r('よかった', 'いい', 0, RULE_I_ADJ, 'past'),
      r('良かった', '良い', 0, RULE_I_ADJ, 'past'),
      r('だった', '', 0, RULE_NA_ADJ, 'past'),
    ],
  ],
  [
    '-te form',
    [
      r('て', 'る', RULE_VERB, RULE_ICHIDAN, '-te'),
      r('って', 'う', RULE_VERB, RULE_GODAN, '-te'),
      r('って', 'つ', RULE_VERB, RULE_GODAN, '-te'),
      r('って', 'る', RULE_VERB, RULE_GODAN, '-te'),
      r('いて', 'く', RULE_VERB, RULE_GODAN, '-te'),
      r('いで', 'ぐ', RULE_VERB, RULE_GODAN, '-te'),
      r('して', 'す', RULE_VERB, RULE_GODAN, '-te'),
      r('んで', 'ぬ', RULE_VERB, RULE_GODAN, '-te'),
      r('んで', 'ぶ', RULE_VERB, RULE_GODAN, '-te'),
      r('んで', 'む', RULE_VERB, RULE_GODAN, '-te'),
      r('行って', '行く', RULE_VERB, RULE_GODAN, '-te'),
      r('いって', 'いく', RULE_VERB, RULE_GODAN, '-te'),
      r('して', 'する', RULE_VERB, RULE_SURU, '-te'),
      r('来て', '来る', RULE_VERB, RULE_KURU, '-te'),
      r('きて', 'くる', RULE_VERB, RULE_KURU, '-te'),
      r('きて', '来る', RULE_VERB, RULE_KURU, '-te'),
      r('くて', 'い', 0, RULE_I_ADJ, '-te'),
      r('よくて', 'いい', 0, RULE_I_ADJ, '-te'),
      r('良くて', '良い', 0, RULE_I_ADJ, '-te'),
      r('で', '', 0, RULE_NA_ADJ, '-te'),
    ],
  ],
  [
    'negative',
    [
      r('ない', 'る', RULE_I_ADJ, RULE_ICHIDAN, 'negative'),
      r('わない', 'う', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('かない', 'く', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('がない', 'ぐ', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('さない', 'す', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('たない', 'つ', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('なない', 'ぬ', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('ばない', 'ぶ', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('まない', 'む', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('らない', 'る', RULE_I_ADJ, RULE_GODAN, 'negative'),
      r('しない', 'する', RULE_I_ADJ, RULE_SURU, 'negative'),
      r('来ない', '来る', RULE_I_ADJ, RULE_KURU, 'negative'),
      r('こない', 'くる', RULE_I_ADJ, RULE_KURU, 'negative'),
      r('こない', '来る', RULE_I_ADJ, RULE_KURU, 'negative'),
      r('くない', 'い', RULE_I_ADJ, RULE_I_ADJ, 'negative'),
      r('よくない', 'いい', RULE_I_ADJ, RULE_I_ADJ, 'negative'),
      r('良くない', '良い', RULE_I_ADJ, RULE_I_ADJ, 'negative'),
      r('ではない', '', RULE_I_ADJ, RULE_NA_ADJ, 'negative'),
      r('じゃない', '', RULE_I_ADJ, RULE_NA_ADJ, 'negative'),
      r('ず', 'る', 0, RULE_ICHIDAN, 'negative -zu'),
      r('わず', 'う', 0, RULE_GODAN, 'negative -zu'),
      r('かず', 'く', 0, RULE_GODAN, 'negative -zu'),
      r('がず', 'ぐ', 0, RULE_GODAN, 'negative -zu'),
      r('さず', 'す', 0, RULE_GODAN, 'negative -zu'),
      r('たず', 'つ', 0, RULE_GODAN, 'negative -zu'),
      r('なず', 'ぬ', 0, RULE_GODAN, 'negative -zu'),
      r('ばず', 'ぶ', 0, RULE_GODAN, 'negative -zu'),
      r('まず', 'む', 0, RULE_GODAN, 'negative -zu'),
      r('らず', 'る', 0, RULE_GODAN, 'negative -zu'),
      r('せず', 'する', 0, RULE_SURU, 'negative -zu'),
      r('来ず', '来る', 0, RULE_KURU, 'negative -zu'),
      r('こず', 'くる', 0, RULE_KURU, 'negative -zu'),
    ],
  ],
  [
    'passive / potential',
    [
      r('られる', 'る', RULE_ICHIDAN, RULE_ICHIDAN, 'passive or potential'),
      r('われる', 'う', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('かれる', 'く', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('がれる', 'ぐ', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('される', 'す', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('たれる', 'つ', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('なれる', 'ぬ', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('ばれる', 'ぶ', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('まれる', 'む', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('られる', 'る', RULE_ICHIDAN, RULE_GODAN, 'passive'),
      r('される', 'する', RULE_ICHIDAN, RULE_SURU, 'passive'),
      r('来られる', '来る', RULE_ICHIDAN, RULE_KURU, 'passive or potential'),
      r('こられる', 'くる', RULE_ICHIDAN, RULE_KURU, 'passive or potential'),
      // Godan potential
      r('える', 'う', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('ける', 'く', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('げる', 'ぐ', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('せる', 'す', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('てる', 'つ', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('ねる', 'ぬ', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('べる', 'ぶ', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('める', 'む', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('れる', 'る', RULE_ICHIDAN, RULE_GODAN, 'potential'),
      r('できる', 'する', RULE_ICHIDAN, RULE_SURU, 'potential'),
    ],
  ],
  [
    'causative',
    [
      r('させる', 'る', RULE_ICHIDAN, RULE_ICHIDAN, 'causative'),
      r('わせる', 'う', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('かせる', 'く', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('がせる', 'ぐ', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('させる', 'す', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('たせる', 'つ', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('なせる', 'ぬ', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('ばせる', 'ぶ', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('ませる', 'む', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('らせる', 'る', RULE_ICHIDAN, RULE_GODAN, 'causative'),
      r('させる', 'する', RULE_ICHIDAN, RULE_SURU, 'causative'),
      r('来させる', '来る', RULE_ICHIDAN, RULE_KURU, 'causative'),
      r('こさせる', 'くる', RULE_ICHIDAN, RULE_KURU, 'causative'),
    ],
  ],
  [
    'causative passive',
    [
      r('させられる', 'る', RULE_ICHIDAN, RULE_ICHIDAN, 'causative passive'),
      r('わされる', 'う', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('かされる', 'く', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('がされる', 'ぐ', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('させられる', 'す', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('たされる', 'つ', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('なされる', 'ぬ', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('ばされる', 'ぶ', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('まされる', 'む', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('らされる', 'る', RULE_ICHIDAN, RULE_GODAN, 'causative passive'),
      r('させられる', 'する', RULE_ICHIDAN, RULE_SURU, 'causative passive'),
      r('来させられる', '来る', RULE_ICHIDAN, RULE_KURU, 'causative passive'),
      r('こさせられる', 'くる', RULE_ICHIDAN, RULE_KURU, 'causative passive'),
    ],
  ],
  [
    'desire (-tai)',
    [
      r('たい', 'る', RULE_I_ADJ, RULE_ICHIDAN, '-tai'),
      r('いたい', 'う', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('きたい', 'く', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('ぎたい', 'ぐ', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('したい', 'す', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('ちたい', 'つ', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('にたい', 'ぬ', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('びたい', 'ぶ', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('みたい', 'む', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('りたい', 'る', RULE_I_ADJ, RULE_GODAN, '-tai'),
      r('したい', 'する', RULE_I_ADJ, RULE_SURU, '-tai'),
      r('来たい', '来る', RULE_I_ADJ, RULE_KURU, '-tai'),
      r('きたい', 'くる', RULE_I_ADJ, RULE_KURU, '-tai'),
    ],
  ],
  [
    'conditional (-ba / -tara)',
    [
      r('れば', 'る', 0, RULE_ICHIDAN, 'provisional'),
      r('えば', 'う', 0, RULE_GODAN, 'provisional'),
      r('けば', 'く', 0, RULE_GODAN, 'provisional'),
      r('げば', 'ぐ', 0, RULE_GODAN, 'provisional'),
      r('せば', 'す', 0, RULE_GODAN, 'provisional'),
      r('てば', 'つ', 0, RULE_GODAN, 'provisional'),
      r('ねば', 'ぬ', 0, RULE_GODAN, 'provisional'),
      r('べば', 'ぶ', 0, RULE_GODAN, 'provisional'),
      r('めば', 'む', 0, RULE_GODAN, 'provisional'),
      r('れば', 'る', 0, RULE_GODAN, 'provisional'),
      r('すれば', 'する', 0, RULE_SURU, 'provisional'),
      r('来れば', '来る', 0, RULE_KURU, 'provisional'),
      r('くれば', 'くる', 0, RULE_KURU, 'provisional'),
      r('ければ', 'い', 0, RULE_I_ADJ, 'provisional'),
      r('たら', 'る', 0, RULE_ICHIDAN, 'conditional -tara'),
      r('ったら', 'う', 0, RULE_GODAN, 'conditional -tara'),
      r('ったら', 'つ', 0, RULE_GODAN, 'conditional -tara'),
      r('ったら', 'る', 0, RULE_GODAN, 'conditional -tara'),
      r('いたら', 'く', 0, RULE_GODAN, 'conditional -tara'),
      r('いだら', 'ぐ', 0, RULE_GODAN, 'conditional -tara'),
      r('したら', 'す', 0, RULE_GODAN, 'conditional -tara'),
      r('んだら', 'ぬ', 0, RULE_GODAN, 'conditional -tara'),
      r('んだら', 'ぶ', 0, RULE_GODAN, 'conditional -tara'),
      r('んだら', 'む', 0, RULE_GODAN, 'conditional -tara'),
      r('したら', 'する', 0, RULE_SURU, 'conditional -tara'),
      r('来たら', '来る', 0, RULE_KURU, 'conditional -tara'),
      r('きたら', 'くる', 0, RULE_KURU, 'conditional -tara'),
      r('かったら', 'い', 0, RULE_I_ADJ, 'conditional -tara'),
      r('だったら', '', 0, RULE_NA_ADJ, 'conditional -tara'),
    ],
  ],
  [
    'volitional',
    [
      r('よう', 'る', 0, RULE_ICHIDAN, 'volitional'),
      r('おう', 'う', 0, RULE_GODAN, 'volitional'),
      r('こう', 'く', 0, RULE_GODAN, 'volitional'),
      r('ごう', 'ぐ', 0, RULE_GODAN, 'volitional'),
      r('そう', 'す', 0, RULE_GODAN, 'volitional'),
      r('とう', 'つ', 0, RULE_GODAN, 'volitional'),
      r('のう', 'ぬ', 0, RULE_GODAN, 'volitional'),
      r('ぼう', 'ぶ', 0, RULE_GODAN, 'volitional'),
      r('もう', 'む', 0, RULE_GODAN, 'volitional'),
      r('ろう', 'る', 0, RULE_GODAN, 'volitional'),
      r('しよう', 'する', 0, RULE_SURU, 'volitional'),
      r('来よう', '来る', 0, RULE_KURU, 'volitional'),
      r('こよう', 'くる', 0, RULE_KURU, 'volitional'),
    ],
  ],
  [
    'imperative',
    [
      r('ろ', 'る', 0, RULE_ICHIDAN, 'imperative'),
      r('よ', 'る', 0, RULE_ICHIDAN, 'imperative'),
      r('え', 'う', 0, RULE_GODAN, 'imperative'),
      r('け', 'く', 0, RULE_GODAN, 'imperative'),
      r('げ', 'ぐ', 0, RULE_GODAN, 'imperative'),
      r('せ', 'す', 0, RULE_GODAN, 'imperative'),
      r('て', 'つ', 0, RULE_GODAN, 'imperative'),
      r('ね', 'ぬ', 0, RULE_GODAN, 'imperative'),
      r('べ', 'ぶ', 0, RULE_GODAN, 'imperative'),
      r('め', 'む', 0, RULE_GODAN, 'imperative'),
      r('れ', 'る', 0, RULE_GODAN, 'imperative'),
      r('しろ', 'する', 0, RULE_SURU, 'imperative'),
      r('せよ', 'する', 0, RULE_SURU, 'imperative'),
      r('来い', '来る', 0, RULE_KURU, 'imperative'),
      r('こい', 'くる', 0, RULE_KURU, 'imperative'),
    ],
  ],
  [
    'adverbial / nominal / stem',
    [
      r('く', 'い', 0, RULE_I_ADJ, 'adverbial'),
      r('よく', 'いい', 0, RULE_I_ADJ, 'adverbial'),
      r('良く', '良い', 0, RULE_I_ADJ, 'adverbial'),
      r('さ', 'い', 0, RULE_I_ADJ, '-sa'),
      r('そう', 'い', 0, RULE_I_ADJ, '-sou'),
      r('すぎる', 'い', RULE_ICHIDAN, RULE_I_ADJ, '-sugiru'),
      r('だ', '', 0, RULE_NA_ADJ, 'copula'),
      r('な', '', 0, RULE_NA_ADJ, 'attributive'),
      r('に', '', 0, RULE_NA_ADJ, 'adverbial'),
      // Allow compound noun+する forms (e.g. 勉強する -> 勉強)
      r('する', '', RULE_SURU, RULE_NA_ADJ, 'suru verbal noun'),
    ],
  ],
];

const MAX_DEINFLECT_DEPTH = 6;
const MAX_CANDIDATES = 64;

/**
 * Generates candidate dictionary lemmas from an inflected Japanese surface form
 * using bounded multi-step rule chaining.
 */
export function deinflectJapanese(term: string): DeinflectionCandidate[] {
  const trimmed = term.trim();
  if (!trimmed) {
    return [];
  }

  const results: DeinflectionCandidate[] = [
    { term: trimmed, rules: RULE_ALL, reasons: [] },
  ];
  const seen = new Set<string>([`${trimmed}:${RULE_ALL}`]);

  for (let i = 0; i < results.length && results.length < MAX_CANDIDATES; i += 1) {
    const current = results[i];
    if (!current || current.reasons.length >= MAX_DEINFLECT_DEPTH) {
      continue;
    }

    for (const [groupReason, rules] of REASON_GROUPS) {
      for (const rule of rules) {
        if (rule.rulesIn !== RULE_NONE && (current.rules & rule.rulesIn) === 0) {
          continue;
        }
        if (!current.term.endsWith(rule.kanaIn)) {
          continue;
        }
        const stemLen = current.term.length - rule.kanaIn.length;
        if (stemLen === 0 && rule.kanaOut.length === 0) {
          continue;
        }
        const nextTerm = `${current.term.slice(0, stemLen)}${rule.kanaOut}`;
        if (!nextTerm) {
          continue;
        }

        const dedupKey = `${nextTerm}:${rule.rulesOut}`;
        if (seen.has(dedupKey)) {
          continue;
        }
        seen.add(dedupKey);
        results.push({
          term: nextTerm,
          rules: rule.rulesOut,
          reasons: [...current.reasons, rule.reason || groupReason],
        });

        if (results.length >= MAX_CANDIDATES) {
          break;
        }
      }
      if (results.length >= MAX_CANDIDATES) {
        break;
      }
    }
  }

  return results;
}

/**
 * Resolves an inflected Japanese surface form to a matching lemma in `knownSet`
 * or `dictionarySet` if any deinflection step matches, otherwise returns `surface`.
 */
export function resolveJapaneseLemma(
  surface: string,
  knownSet: ReadonlySet<string>,
  dictionarySet?: ReadonlySet<string>,
): string {
  const trimmed = surface.trim();
  if (!trimmed) {
    return surface;
  }

  if (knownSet.has(trimmed)) {
    return trimmed;
  }

  const candidates = deinflectJapanese(trimmed);

  // Prefer knownSet matches first (shortest chain / first match)
  for (const candidate of candidates) {
    if (knownSet.has(candidate.term)) {
      return candidate.term;
    }
  }

  // Otherwise check optional dictionarySet
  if (dictionarySet) {
    if (dictionarySet.has(trimmed)) {
      return trimmed;
    }
    for (const candidate of candidates) {
      if (dictionarySet.has(candidate.term)) {
        return candidate.term;
      }
    }
  }

  return trimmed;
}

const JA_GRAMMATICAL_PARTICLES = new Set([
  'は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'から', 'まで', 'より', 'や',
  'ね', 'よ', 'か', 'な', 'だ', 'です', 'ます', 'た', 'て', 'で', 'ない', 'いる', 'ある',
  'する', 'れる', 'られる', 'せる', 'させる', 'こと', 'もの', 'これ', 'それ', 'あれ',
]);

const HAS_WORD_CONTENT_RE = /[\p{L}\p{N}]/u;
const NUMBERS_ONLY_RE = /^[\p{N}\s.,:%¥$]+$/u;

const jaWordSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

/**
 * Segments a Japanese sentence into content words using `Intl.Segmenter('ja')`,
 * stripping punctuation, whitespace, pure numbers, and common grammatical particles.
 */
export function segmentJapaneseContentWords(sentence: string): string[] {
  const trimmed = sentence.trim();
  if (!trimmed) {
    return [];
  }

  const rawTokens: string[] = [];
  if (jaWordSegmenter) {
    for (const seg of jaWordSegmenter.segment(trimmed)) {
      if (seg.isWordLike) {
        rawTokens.push(seg.segment);
      }
    }
  } else {
    for (const part of trimmed.split(/\s+/)) {
      if (part) rawTokens.push(part);
    }
  }

  const out: string[] = [];
  for (const token of rawTokens) {
    const clean = token.trim();
    if (!clean) continue;
    if (!HAS_WORD_CONTENT_RE.test(clean)) continue;
    if (NUMBERS_ONLY_RE.test(clean)) continue;
    if (JA_GRAMMATICAL_PARTICLES.has(clean)) continue;
    out.push(clean);
  }
  return out;
}

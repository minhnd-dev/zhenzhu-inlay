import { getCoreLexicon } from '../shared/presets.js';
import type { NativeLang, TargetLang, WordLexiconEntry } from '../shared/types.js';

export interface ParticleDictEntry {
  reading: string;
  glossEn: string;
  glossVi: string;
  glosses?: Partial<Record<NativeLang, string>>;
}

const ZH_PARTICLE_DICT: Readonly<Record<string, ParticleDictEntry>> = {
  的: {
    reading: 'de',
    glossEn: 'possessive / modifier particle (of)',
    glossVi: 'trợ từ sở hữu / định ngữ (của)',
  },
  了: {
    reading: 'le',
    glossEn: 'completed action / change of state',
    glossVi: 'trợ từ hoàn thành / biến đổi (rồi)',
  },
  在: {
    reading: 'zài',
    glossEn: 'at / in / currently doing',
    glossVi: 'ở / tại / đang',
  },
  是: {
    reading: 'shì',
    glossEn: 'to be (is / am / are)',
    glossVi: 'là',
  },
  我: {
    reading: 'wǒ',
    glossEn: 'I / me',
    glossVi: 'tôi / mình',
  },
  你: {
    reading: 'nǐ',
    glossEn: 'you',
    glossVi: 'bạn',
  },
  他: {
    reading: 'tā',
    glossEn: 'he / him',
    glossVi: 'anh ấy / ông ấy',
  },
  她: {
    reading: 'tā',
    glossEn: 'she / her',
    glossVi: 'cô ấy / bà ấy',
  },
  它: {
    reading: 'tā',
    glossEn: 'it',
    glossVi: 'nó',
  },
  们: {
    reading: 'men',
    glossEn: 'plural suffix (for people)',
    glossVi: 'hậu tố số nhiều (các / chúng)',
  },
  和: {
    reading: 'hé',
    glossEn: 'and / with',
    glossVi: 'và / với',
  },
  与: {
    reading: 'yǔ',
    glossEn: 'and / with',
    glossVi: 'và / cùng với',
  },
  把: {
    reading: 'bǎ',
    glossEn: 'object-fronting particle / handle',
    glossVi: 'giới từ đưa tân ngữ lên trước (đem / lấy)',
  },
  被: {
    reading: 'bèi',
    glossEn: 'passive voice marker (by)',
    glossVi: 'bị / được (câu bị động)',
  },
  给: {
    reading: 'gěi',
    glossEn: 'to give / for',
    glossVi: 'cho / đưa cho',
  },
  也: {
    reading: 'yě',
    glossEn: 'also / too',
    glossVi: 'cũng',
  },
  都: {
    reading: 'dōu',
    glossEn: 'all / both / already',
    glossVi: 'đều',
  },
  就: {
    reading: 'jiù',
    glossEn: 'then / right away / just',
    glossVi: 'thì / liền / ngay',
  },
  才: {
    reading: 'cái',
    glossEn: 'only then / just now',
    glossVi: 'mới / vừa mới',
  },
  还: {
    reading: 'hái',
    glossEn: 'still / also / yet',
    glossVi: 'vẫn / còn',
  },
  又: {
    reading: 'yòu',
    glossEn: 'again / also',
    glossVi: 'lại / nữa',
  },
  很: {
    reading: 'hěn',
    glossEn: 'very',
    glossVi: 'rất',
  },
  更: {
    reading: 'gèng',
    glossEn: 'even more',
    glossVi: 'hơn / càng',
  },
  最: {
    reading: 'zuì',
    glossEn: 'most / -est',
    glossVi: 'nhất',
  },
  这: {
    reading: 'zhè',
    glossEn: 'this',
    glossVi: 'này / đây',
  },
  那: {
    reading: 'nà',
    glossEn: 'that / then',
    glossVi: 'kia / đó / vậy thì',
  },
  个: {
    reading: 'gè',
    glossEn: 'general measure word',
    glossVi: 'lượng từ chung (cái / chiếc / người)',
  },
  一: {
    reading: 'yī',
    glossEn: 'one / a',
    glossVi: 'một',
  },
  不: {
    reading: 'bù',
    glossEn: 'not / no',
    glossVi: 'không',
  },
  没: {
    reading: 'méi',
    glossEn: 'not have / did not',
    glossVi: 'không có / chưa',
  },
  没有: {
    reading: 'méiyǒu',
    glossEn: 'do not have / did not',
    glossVi: 'không có / chưa',
  },
  吗: {
    reading: 'ma',
    glossEn: 'yes/no question particle',
    glossVi: 'trợ từ nghi vấn (à / không)',
  },
  呢: {
    reading: 'ne',
    glossEn: 'question / ongoing state particle',
    glossVi: 'trợ từ ngữ khí (nhỉ / thế / còn... thì sao)',
  },
  吧: {
    reading: 'ba',
    glossEn: 'suggestion / supposition particle',
    glossVi: 'nhé / nhỉ / đi (gợi ý)',
  },
  啊: {
    reading: 'a',
    glossEn: 'exclamation / softening particle',
    glossVi: 'à / nhé / ơi (trợ từ ngữ khí)',
  },
  上: {
    reading: 'shàng',
    glossEn: 'on / up / above',
    glossVi: 'trên / lên',
  },
  下: {
    reading: 'xià',
    glossEn: 'under / down / next',
    glossVi: 'dưới / xuống / sau',
  },
  里: {
    reading: 'lǐ',
    glossEn: 'inside / in',
    glossVi: 'trong / bên trong',
  },
  中: {
    reading: 'zhōng',
    glossEn: 'middle / in / among',
    glossVi: 'giữa / trong',
  },
  后: {
    reading: 'hòu',
    glossEn: 'after / behind',
    glossVi: 'sau / phía sau',
  },
  前: {
    reading: 'qián',
    glossEn: 'before / front',
    glossVi: 'trước / phía trước',
  },
  来: {
    reading: 'lái',
    glossEn: 'to come',
    glossVi: 'đến / tới',
  },
  去: {
    reading: 'qù',
    glossEn: 'to go',
    glossVi: 'đi',
  },
  会: {
    reading: 'huì',
    glossEn: 'can / will / know how to',
    glossVi: 'sẽ / biết (làm gì)',
  },
  能: {
    reading: 'néng',
    glossEn: 'can / be able to',
    glossVi: 'có thể',
  },
  可以: {
    reading: 'kěyǐ',
    glossEn: 'can / may / allowed to',
    glossVi: 'có thể / được phép',
  },
  要: {
    reading: 'yào',
    glossEn: 'want / need / going to',
    glossVi: 'muốn / cần / sắp',
  },
  想: {
    reading: 'xiǎng',
    glossEn: 'think / want to / miss',
    glossVi: 'nghĩ / muốn / nhớ',
  },
  说: {
    reading: 'shuō',
    glossEn: 'to say / speak',
    glossVi: 'nói',
  },
  做: {
    reading: 'zuò',
    glossEn: 'to do / make',
    glossVi: 'làm',
  },
  看: {
    reading: 'kàn',
    glossEn: 'to look / watch / read',
    glossVi: 'nhìn / xem / đọc',
  },
  到: {
    reading: 'dào',
    glossEn: 'to arrive / until / to',
    glossVi: 'đến / tới',
  },
  从: {
    reading: 'cóng',
    glossEn: 'from / since',
    glossVi: 'từ',
  },
  对: {
    reading: 'duì',
    glossEn: 'toward / right / correct',
    glossVi: 'đối với / đúng',
  },
  为: {
    reading: 'wèi',
    glossEn: 'for / because of',
    glossVi: 'vì / cho',
  },
  而: {
    reading: 'ér',
    glossEn: 'and / yet / whereas',
    glossVi: 'mà / và',
  },
  但: {
    reading: 'dàn',
    glossEn: 'but / however',
    glossVi: 'nhưng',
  },
  但是: {
    reading: 'dànshì',
    glossEn: 'but / however',
    glossVi: 'nhưng mà / tuy nhiên',
  },
  因为: {
    reading: 'yīnwèi',
    glossEn: 'because',
    glossVi: 'bởi vì',
  },
  所以: {
    reading: 'suǒyǐ',
    glossEn: 'so / therefore',
    glossVi: 'cho nên / vì vậy',
  },
  如果: {
    reading: 'rúguǒ',
    glossEn: 'if',
    glossVi: 'nếu như',
  },
  虽然: {
    reading: 'suīrán',
    glossEn: 'although / even though',
    glossVi: 'mặc dù / tuy',
  },
  已经: {
    reading: 'yǐjīng',
    glossEn: 'already',
    glossVi: 'đã',
  },
  非常: {
    reading: 'fēicháng',
    glossEn: 'very / extremely',
    glossVi: 'vô cùng / rất',
  },
  大家: {
    reading: 'dàjiā',
    glossEn: 'everyone / everybody',
    glossVi: 'mọi người',
  },
  一起: {
    reading: 'yīqǐ',
    glossEn: 'together',
    glossVi: 'cùng nhau',
  },
  然后: {
    reading: 'ránhòu',
    glossEn: 'then / after that',
    glossVi: 'sau đó / rồi',
  },
  时候: {
    reading: 'shíhou',
    glossEn: 'time / moment / when',
    glossVi: 'lúc / khi',
  },
};

const JA_PARTICLE_DICT: Readonly<Record<string, ParticleDictEntry>> = {
  は: {
    reading: 'wa',
    glossEn: 'topic marker particle',
    glossVi: 'trợ từ đánh dấu chủ đề',
  },
  が: {
    reading: 'ga',
    glossEn: 'subject marker / but',
    glossVi: 'trợ từ chủ ngữ / nhưng',
  },
  を: {
    reading: 'o',
    glossEn: 'direct object marker',
    glossVi: 'trợ từ tân ngữ trực tiếp',
  },
  に: {
    reading: 'ni',
    glossEn: 'to / at / in (time or target)',
    glossVi: 'ở / vào / tới (thời gian, đích đến)',
  },
  で: {
    reading: 'de',
    glossEn: 'at (action place) / by means of',
    glossVi: 'tại (nơi hành động) / bằng (phương tiện)',
  },
  と: {
    reading: 'to',
    glossEn: 'and / with / quoting',
    glossVi: 'và / cùng với / rằng',
  },
  も: {
    reading: 'mo',
    glossEn: 'also / too',
    glossVi: 'cũng',
  },
  の: {
    reading: 'no',
    glossEn: 'possessive / modifier particle (of)',
    glossVi: 'trợ từ sở hữu / bổ nghĩa (của)',
  },
  へ: {
    reading: 'e',
    glossEn: 'toward / to (direction)',
    glossVi: 'hướng về / tới',
  },
  から: {
    reading: 'kara',
    glossEn: 'from / because',
    glossVi: 'từ / bởi vì',
  },
  まで: {
    reading: 'made',
    glossEn: 'until / up to / as far as',
    glossVi: 'đến / cho tới',
  },
  より: {
    reading: 'yori',
    glossEn: 'than / from',
    glossVi: 'hơn / từ',
  },
  や: {
    reading: 'ya',
    glossEn: 'and (non-exhaustive list)',
    glossVi: 'và (liệt kê không đầy đủ)',
  },
  ね: {
    reading: 'ne',
    glossEn: "isn't it / right? (agreement)",
    glossVi: 'nhỉ / nhé (tìm sự đồng tình)',
  },
  よ: {
    reading: 'yo',
    glossEn: 'emphasis / informing listener',
    glossVi: 'đấy / nhé (nhấn mạnh)',
  },
  か: {
    reading: 'ka',
    glossEn: 'question marker / or',
    glossVi: 'trợ từ nghi vấn / hoặc',
  },
  だ: {
    reading: 'da',
    glossEn: 'to be (plain copula)',
    glossVi: 'là (thể thông thường)',
  },
  です: {
    reading: 'desu',
    glossEn: 'to be (polite copula)',
    glossVi: 'là (thể lịch sự)',
  },
  ます: {
    reading: 'masu',
    glossEn: 'polite verb ending (present/future)',
    glossVi: 'đuôi động từ lịch sự (hiện tại/tương lai)',
  },
  ました: {
    reading: 'mashita',
    glossEn: 'polite past verb ending',
    glossVi: 'đuôi động từ quá khứ lịch sự',
  },
  ません: {
    reading: 'masen',
    glossEn: 'polite negative verb ending',
    glossVi: 'đuôi động từ phủ định lịch sự',
  },
  た: {
    reading: 'ta',
    glossEn: 'plain past tense marker',
    glossVi: 'đuôi quá khứ thể thông thường',
  },
  て: {
    reading: 'te',
    glossEn: 'conjunctive form (and / doing)',
    glossVi: 'thể nối (rồi / đang)',
  },
  ない: {
    reading: 'nai',
    glossEn: 'not / non-existent',
    glossVi: 'không (phủ định)',
  },
  ある: {
    reading: 'aru',
    glossEn: 'to exist / have (inanimate)',
    glossVi: 'có (vật / sự việc)',
  },
  いる: {
    reading: 'iru',
    glossEn: 'to exist / be (animate)',
    glossVi: 'có / ở (người / động vật)',
  },
  する: {
    reading: 'suru',
    glossEn: 'to do',
    glossVi: 'làm',
  },
  なる: {
    reading: 'naru',
    glossEn: 'to become',
    glossVi: 'trở thành',
  },
  この: {
    reading: 'kono',
    glossEn: 'this (before noun)',
    glossVi: 'này (đi trước danh từ)',
  },
  その: {
    reading: 'sono',
    glossEn: 'that (before noun)',
    glossVi: 'đó (đi trước danh từ)',
  },
  あの: {
    reading: 'ano',
    glossEn: 'that over there (before noun)',
    glossVi: 'kia (đi trước danh từ)',
  },
  これ: {
    reading: 'kore',
    glossEn: 'this one',
    glossVi: 'cái này',
  },
  それ: {
    reading: 'sore',
    glossEn: 'that one',
    glossVi: 'cái đó',
  },
  あれ: {
    reading: 'are',
    glossEn: 'that one over there',
    glossVi: 'cái kia',
  },
  私: {
    reading: 'watashi',
    glossEn: 'I / me',
    glossVi: 'tôi',
  },
  彼: {
    reading: 'kare',
    glossEn: 'he / him',
    glossVi: 'anh ấy',
  },
  彼女: {
    reading: 'kanojo',
    glossEn: 'she / her',
    glossVi: 'cô ấy',
  },
  そして: {
    reading: 'soshite',
    glossEn: 'and then / furthermore',
    glossVi: 'và rồi / hơn nữa',
  },
  しかし: {
    reading: 'shikashi',
    glossEn: 'however / but',
    glossVi: 'tuy nhiên / nhưng',
  },
  だから: {
    reading: 'dakara',
    glossEn: 'so / therefore',
    glossVi: 'vì vậy / cho nên',
  },
  ため: {
    reading: 'tame',
    glossEn: 'for / in order to / because of',
    glossVi: 'để / vì',
  },
  こと: {
    reading: 'koto',
    glossEn: 'thing / matter (abstract)',
    glossVi: 'việc / điều',
  },
  もの: {
    reading: 'mono',
    glossEn: 'thing / object',
    glossVi: 'vật / đồ / thứ',
  },
};

const KO_PARTICLE_DICT: Readonly<Record<string, ParticleDictEntry>> = {
  은: { reading: 'eun', glossEn: 'topic marker', glossVi: 'tiểu từ chủ đề', glosses: { ko: '주제 조사' } },
  는: { reading: 'neun', glossEn: 'topic marker', glossVi: 'tiểu từ chủ đề', glosses: { ko: '주제 조사' } },
  이: { reading: 'i', glossEn: 'subject marker', glossVi: 'tiểu từ chủ ngữ', glosses: { ko: '주격 조사' } },
  가: { reading: 'ga', glossEn: 'subject marker', glossVi: 'tiểu từ chủ ngữ', glosses: { ko: '주격 조사' } },
  을: { reading: 'eul', glossEn: 'object marker', glossVi: 'tiểu từ tân ngữ', glosses: { ko: '목적격 조사' } },
  를: { reading: 'reul', glossEn: 'object marker', glossVi: 'tiểu từ tân ngữ', glosses: { ko: '목적격 조사' } },
  에: { reading: 'e', glossEn: 'at / to (time/place)', glossVi: 'ở / đến', glosses: { ko: '장소/시간 조사' } },
  에서: { reading: 'eseo', glossEn: 'at / from', glossVi: 'tại / từ', glosses: { ko: '장소/출발 조사' } },
  으로: { reading: 'euro', glossEn: 'toward / by means of', glossVi: 'hướng về / bằng', glosses: { ko: '방향/수단 조사' } },
  로: { reading: 'ro', glossEn: 'toward / by means of', glossVi: 'hướng về / bằng', glosses: { ko: '방향/수단 조사' } },
  와: { reading: 'wa', glossEn: 'and / with', glossVi: 'và / với', glosses: { ko: '접속 조사' } },
  과: { reading: 'gwa', glossEn: 'and / with', glossVi: 'và / với', glosses: { ko: '접속 조사' } },
  의: { reading: 'ui', glossEn: 'possessive (of)', glossVi: 'của', glosses: { ko: '소유 조사' } },
  도: { reading: 'do', glossEn: 'also / too', glossVi: 'cũng', glosses: { ko: '보조사 (역시)' } },
  만: { reading: 'man', glossEn: 'only / just', glossVi: 'chỉ', glosses: { ko: '한정 조사' } },
  저: { reading: 'jeo', glossEn: 'I / me (humble)', glossVi: 'tôi (khiêm tốn)' },
  나: { reading: 'na', glossEn: 'I / me', glossVi: 'tôi / mình' },
  오늘: { reading: 'oneul', glossEn: 'today', glossVi: 'hôm nay' },
  내일: { reading: 'naeil', glossEn: 'tomorrow', glossVi: 'ngày mai' },
  그리고: { reading: 'geurigo', glossEn: 'and / then', glossVi: 'và / sau đó' },
  하지만: { reading: 'hajiman', glossEn: 'however / but', glossVi: 'nhưng mà' },
};

const ES_PARTICLE_DICT: Readonly<Record<string, ParticleDictEntry>> = {
  el: { reading: '', glossEn: 'the (masc. sg.)', glossVi: 'cái / chiếc (giống đực)' },
  la: { reading: '', glossEn: 'the (fem. sg.)', glossVi: 'cái / chiếc (giống cái)' },
  los: { reading: '', glossEn: 'the (masc. pl.)', glossVi: 'những / các (giống đực)' },
  las: { reading: '', glossEn: 'the (fem. pl.)', glossVi: 'những / các (giống cái)' },
  un: { reading: '', glossEn: 'a / an (masc.)', glossVi: 'một' },
  una: { reading: '', glossEn: 'a / an (fem.)', glossVi: 'một' },
  de: { reading: '', glossEn: 'of / from', glossVi: 'của / từ' },
  en: { reading: '', glossEn: 'in / on / at', glossVi: 'ở / trong' },
  con: { reading: '', glossEn: 'with', glossVi: 'với' },
  por: { reading: '', glossEn: 'by / through / for', glossVi: 'bởi / vì / qua' },
  para: { reading: '', glossEn: 'for / in order to', glossVi: 'để / cho' },
  y: { reading: '', glossEn: 'and', glossVi: 'và' },
  pero: { reading: '', glossEn: 'but', glossVi: 'nhưng' },
  que: { reading: '', glossEn: 'that / which / who', glossVi: 'rằng / mà' },
  ser: { reading: '', glossEn: 'to be (essence)', glossVi: 'là (bản chất)' },
  estar: { reading: '', glossEn: 'to be (state/location)', glossVi: 'ở / đang' },
  tener: { reading: '', glossEn: 'to have', glossVi: 'có' },
  hacer: { reading: '', glossEn: 'to do / make', glossVi: 'làm' },
  ir: { reading: '', glossEn: 'to go', glossVi: 'đi' },
  hoy: { reading: '', glossEn: 'today', glossVi: 'hôm nay' },
};

const EN_PARTICLE_DICT: Readonly<Record<string, ParticleDictEntry>> = {
  the: {
    reading: '',
    glossEn: 'definite article',
    glossVi: 'mạo từ xác định',
    glosses: { zh: '该 / 这', ja: 'その', ko: '그', vi: 'mạo từ xác định' },
  },
  a: {
    reading: '',
    glossEn: 'one / indefinite article',
    glossVi: 'một',
    glosses: { zh: '一个', ja: 'ひとつの', ko: '하나의', vi: 'một' },
  },
  and: {
    reading: '',
    glossEn: 'and',
    glossVi: 'và',
    glosses: { zh: '和 / 与', ja: 'と / そして', ko: '그리고', vi: 'và' },
  },
  but: {
    reading: '',
    glossEn: 'but / however',
    glossVi: 'nhưng',
    glosses: { zh: '但是', ja: 'しかし', ko: '하지만', vi: 'nhưng' },
  },
  in: {
    reading: '',
    glossEn: 'in / inside',
    glossVi: 'trong / ở',
    glosses: { zh: '在…里', ja: '〜の中で', ko: '…안에', vi: 'trong / ở' },
  },
  on: {
    reading: '',
    glossEn: 'on / upon',
    glossVi: 'trên / vào lúc',
    glosses: { zh: '在…上', ja: '〜の上に', ko: '…위에', vi: 'trên' },
  },
  with: {
    reading: '',
    glossEn: 'with / together',
    glossVi: 'với',
    glosses: { zh: '和 / 用', ja: '〜と一緒に', ko: '…와/과', vi: 'với' },
  },
  for: {
    reading: '',
    glossEn: 'for / because of',
    glossVi: 'cho / để / vì',
    glosses: { zh: '为了 / 给', ja: '〜のために', ko: '…을 위해', vi: 'cho / để' },
  },
  be: {
    reading: '',
    glossEn: 'to be',
    glossVi: 'thì / là / ở',
    glosses: { zh: '是 / 在', ja: 'である / いる', ko: '이다 / 있다', vi: 'thì / là' },
  },
  have: {
    reading: '',
    glossEn: 'to have / own',
    glossVi: 'có',
    glosses: { zh: '有 / 拥有', ja: '持つ', ko: '가지다', vi: 'có' },
  },
  do: {
    reading: '',
    glossEn: 'to do / perform',
    glossVi: 'làm',
    glosses: { zh: '做', ja: 'する', ko: '하다', vi: 'làm' },
  },
  go: {
    reading: '',
    glossEn: 'to go / travel',
    glossVi: 'đi',
    glosses: { zh: '去', ja: '行く', ko: '가다', vi: 'đi' },
  },
};

const coreLexiconByLang: Partial<Record<TargetLang, Map<string, WordLexiconEntry>>> = {};

function getParticleDictForLang(targetLang: TargetLang): Readonly<Record<string, ParticleDictEntry>> {
  switch (targetLang) {
    case 'zh':
      return ZH_PARTICLE_DICT;
    case 'ja':
      return JA_PARTICLE_DICT;
    case 'ko':
      return KO_PARTICLE_DICT;
    case 'es':
      return ES_PARTICLE_DICT;
    case 'en':
      return EN_PARTICLE_DICT;
  }
}

/** Returns the keys present in the built-in common word & particle dictionary for `targetLang`. */
export function getCommonWordKeys(targetLang: TargetLang): readonly string[] {
  return Object.keys(getParticleDictForLang(targetLang));
}

function getCoreLexiconMap(targetLang: TargetLang): Map<string, WordLexiconEntry> {
  const cached = coreLexiconByLang[targetLang];
  if (cached) {
    return cached;
  }
  const map = new Map<string, WordLexiconEntry>();
  for (const entry of getCoreLexicon(targetLang)) {
    const normalized =
      targetLang === 'es' || targetLang === 'en' ? entry.lemma.trim().toLowerCase() : entry.lemma.trim();
    if (normalized && !map.has(normalized)) {
      map.set(normalized, entry);
    }
  }
  coreLexiconByLang[targetLang] = map;
  return map;
}

function pickLocalizedParticleGloss(particle: ParticleDictEntry, nativeLang: NativeLang): string {
  const mapped = particle.glosses?.[nativeLang]?.trim();
  if (mapped) {
    return mapped;
  }
  if (nativeLang === 'vi') {
    return particle.glossVi || particle.glossEn;
  }
  return particle.glossEn;
}

function pickLocalizedLexiconGloss(entry: WordLexiconEntry, nativeLang: NativeLang): string {
  const mapped = entry.glosses?.[nativeLang]?.trim();
  if (mapped) {
    return mapped;
  }
  if (nativeLang === 'vi') {
    return entry.glossVi || entry.glossEn;
  }
  return entry.glossEn;
}

/**
 * Looks up an offline reading and localized gloss for common particles, pronouns,
 * auxiliary verbs, and core lexicon words so gap-filled tokens are always informative on hover.
 */
export function lookupCommonWordGloss(
  surface: string,
  targetLang: TargetLang,
  nativeLang: NativeLang,
): { reading: string; gloss: string } | null {
  const trimmed = surface.trim();
  if (!trimmed) {
    return null;
  }
  const key = targetLang === 'es' || targetLang === 'en' ? trimmed.toLowerCase() : trimmed;

  const dict = getParticleDictForLang(targetLang);
  const particle = dict[key];
  if (particle) {
    return {
      reading: particle.reading,
      gloss: pickLocalizedParticleGloss(particle, nativeLang),
    };
  }

  const coreEntry = getCoreLexiconMap(targetLang).get(key);
  if (coreEntry) {
    return {
      reading: coreEntry.reading,
      gloss: pickLocalizedLexiconGloss(coreEntry, nativeLang),
    };
  }

  return null;
}

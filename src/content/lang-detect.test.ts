import { describe, expect, it } from 'vitest';
import { detectPageLanguage, extractViewportBlockText } from './lang-detect.js';

function makeDoc(htmlAttrLang: string | null, bodyHtml: string): Document {
  const doc = document.implementation.createHTMLDocument('Test');
  if (htmlAttrLang !== null) {
    doc.documentElement.setAttribute('lang', htmlAttrLang);
  }
  doc.body.innerHTML = bodyHtml;
  return doc;
}

describe('detectPageLanguage', () => {
  it('detects English from html lang and text', () => {
    const doc = makeDoc(
      'en-US',
      '<p>Walking past the financial bank on a sunny morning in Seattle.</p>',
    );
    expect(detectPageLanguage(doc)).toBe('en');
  });

  it('returns null for Vietnamese pages instead of misclassifying them as English', () => {
    const doc = makeDoc(
      null,
      '<p>Hôm nay trời đẹp quá, tôi đi uống cà phê với bạn ở gần trường học.</p>',
    );
    expect(detectPageLanguage(doc)).toBeNull();

    const docWithAttr = makeDoc('vi-VN', '<p>Welcome to Hanoi, Vietnam.</p>');
    expect(detectPageLanguage(docWithAttr)).toBeNull();

    const mislabeledVi = makeDoc(
      'en',
      '<p>Hôm nay trời đẹp quá, tôi đi uống cà phê với bạn ở gần trường học.</p>',
    );
    expect(detectPageLanguage(mislabeledVi)).toBeNull();
  });

  it('keeps English pages containing accented loanwords like résumé, Pokémon, café, cliché', () => {
    const doc = makeDoc(
      'en',
      '<p>She sent her updated résumé to a Pokémon café owner and avoided every cliché while meeting her fiancé and protégé.</p>',
    );
    expect(detectPageLanguage(doc)).toBe('en');
  });

  it('distinguishes Japanese (presence of Kana) from Chinese (Hanzi only)', () => {
    const jaDoc = makeDoc(
      null,
      '<p>今日は東京の銀行へ行って、新しい本を買いました。とても便利です。</p>',
    );
    const zhDoc = makeDoc(
      null,
      '<p>今天我去北京的银行办理业务，然后和朋友一起喝咖啡看书。</p>',
    );
    expect(detectPageLanguage(jaDoc)).toBe('ja');
    expect(detectPageLanguage(zhDoc)).toBe('zh');
  });

  it('overrides mislabeled html lang="zh" when visible text contains Kana', () => {
    const doc = makeDoc('zh-CN', '<p>これは日本語のテスト文章です。毎日勉強しています。</p>');
    expect(detectPageLanguage(doc)).toBe('ja');
  });

  it('keeps English when an English article quotes a few Chinese characters', () => {
    const doc = makeDoc(
      'en',
      '<p>In Mandarin, the word for apple is 苹果, and people often learn it in their first week of class.</p>',
    );
    expect(detectPageLanguage(doc)).toBe('en');
  });

  it('ignores protected code/script/editable elements when sampling', () => {
    const doc = makeDoc(
      null,
      '<code>const 今日は = "日本語テストデータです";</code><pre>これは無視されます</pre><p>Clean English paragraph for reading comprehension.</p>',
    );
    expect(detectPageLanguage(doc)).toBe('en');
  });

  it('returns null on empty pages without lang attribute', () => {
    const doc = makeDoc(null, '<p>   </p>');
    expect(detectPageLanguage(doc)).toBeNull();
  });

  it('detects Korean from Hangul text and html lang="ko"', () => {
    const koTextDoc = makeDoc(null, '<p>오늘 서울 날씨가 정말 좋아서 공원에서 산책을 했어요.</p>');
    expect(detectPageLanguage(koTextDoc)).toBe('ko');

    const koAttrDoc = makeDoc('ko-KR', '<p>안녕하세요!</p>');
    expect(detectPageLanguage(koAttrDoc)).toBe('ko');
  });

  it('keeps a page without html lang English or Chinese when it only has a few Hangul letters', () => {
    // A short English page whose language menu lists 한국어: the Latin text is the page's language.
    const enDoc = makeDoc(null, '<p>Sign up</p><nav>English · 한국어</nav>');
    expect(detectPageLanguage(enDoc)).toBe('en');

    const zhDoc = makeDoc(null, '<p>今天天气很好</p><nav>한국</nav>');
    expect(detectPageLanguage(zhDoc)).toBe('zh');
  });

  it('keeps a long Chinese page Chinese when its language menu lists 한국어', () => {
    const article = '<p>' + '今天天气很好，我们一起去公园散步吧。'.repeat(20) + '</p>';
    const menu = '<nav>中文 · English · 日本語 · 한국어</nav>';
    expect(detectPageLanguage(makeDoc(null, article + menu))).toBe('zh');
    expect(detectPageLanguage(makeDoc('zh', article + menu))).toBe('zh');
    // A real Korean page with a few Hanja is still Korean.
    expect(detectPageLanguage(makeDoc(null, '<p>' + '오늘은 날씨가 좋아요. 學校에 가요. '.repeat(10) + '</p>'))).toBe('ko');
  });
});

describe('extractViewportBlockText', () => {
  it('extracts clean normalized text while skipping protected descendants', () => {
    const doc = makeDoc(
      'en',
      `<p id="target">
        Walk to the <strong>bank</strong> and avoid
        <code>getBankBalance()</code>
        <span contenteditable="true">secret draft</span>
        <span contenteditable="false">visible note</span>.
      </p>`,
    );
    const target = doc.getElementById('target');
    expect(target).not.toBeNull();
    expect(extractViewportBlockText(target!)).toBe('Walk to the bank and avoid visible note.');
  });

  it('returns empty string when called directly on a protected element', () => {
    const doc = makeDoc('en', '<pre id="codeblock">const x = 1;</pre>');
    const el = doc.getElementById('codeblock');
    expect(el).not.toBeNull();
    expect(extractViewportBlockText(el!)).toBe('');
  });

  it('skips injected .inlay-token, .inlay-sentence-wrap, rt, and rp descendants', () => {
    const doc = makeDoc(
      'en',
      '<p id="p1">Walk to the <span class="inlay-token"><ruby>银行<rp>(</rp><rt class="inlay-rt">yínháng</rt><rp>)</rp></ruby></span> and <span class="inlay-sentence-wrap">买苹果</span> today.</p>',
    );
    const p1 = doc.getElementById('p1')!;
    expect(extractViewportBlockText(p1)).toBe('Walk to the and today.');
  });
});

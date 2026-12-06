/**
 * English names that Open English WordNet lacks (it has no place names). Written as the page
 * capitalizes them: like WordNet's names, they count only when capitalized the same way, so "New
 * York" is one word but "a new york-style pizza" keeps "new". Add a test in `zh-segmenter.test.ts`
 * with each group.
 */
export const EN_EXTRA_NAMES: readonly string[] = [
  'New York', 'New Zealand', 'New Jersey', 'New Delhi', 'New Mexico', 'New Orleans',
  'New Hampshire', 'New England', 'New South Wales', 'New York City', 'New Year', 'New Years',
  'Hong Kong', 'United States', 'United Kingdom', 'United Nations', 'South Korea', 'North Korea',
  'South Africa', 'Middle East', 'Great Britain', 'Bay of Pigs',
];

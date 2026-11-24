import type { PageExtractProvider, SearchProvider, WebResult } from "./web-search";

/** Invented examples on a reserved domain. Never present these as live venue data. */
export const SEARCH_FIXTURES: WebResult[] = [{
  url: "https://example.com/wibez-demo/bowling",
  title: "[DEMO] Example Bowling — fictional venue",
  content: "DEMO FIXTURE ONLY. Example Bowling is a fictional venue in Tampines. Games cost $8 per person. Open daily 10am to 10pm. Booking requires a $10 deposit. Cancel at least 24 hours before the booking for a full refund. These are invented test details, not a real offer.",
}, {
  url: "https://example.com/wibez-demo/escape-room",
  title: "[DEMO] Example Escape Room — fictional venue",
  content: "DEMO FIXTURE ONLY. Example Escape Room is a fictional venue in Bugis. Tickets cost $25 per person. Open daily 11am to 9pm. These are invented test details, not a real offer.",
}];

export const fixtureSearchProvider: SearchProvider = {
  name: "fixture_search",
  async search(_query, { maxResults }) { return SEARCH_FIXTURES.slice(0, maxResults).map(row => ({ ...row })); },
};
export const fixtureExtractProvider: PageExtractProvider = {
  name: "fixture_extract",
  async extract(urls) {
    return SEARCH_FIXTURES.filter(row => urls.includes(row.url)).map(row => ({ ...row }));
  },
};

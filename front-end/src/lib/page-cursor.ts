import { parseAsString } from "nuqs/server";

/**
 * Rows per page in every data grid. Pages are keyset pages: each one is a cheap index read
 * however far into the list it is (no OFFSET, no total count).
 */
export const GRID_PAGE_SIZE = 20;

/**
 * URL state of a grid's position: `?after=<cursor>`, the opaque keyset cursor the API returned
 * for the previous page (absent on the first page). Spread into each screen's search params so
 * the server renders the same page the browser will show.
 */
export const pageCursorParams = {
  after: parseAsString.withDefault(""),
};

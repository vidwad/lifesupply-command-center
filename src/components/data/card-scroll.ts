/**
 * Scrolling inside a dashboard card (owner request, 2026-12-28).
 *
 * On the Executive Summary the cards of a row stretch to the tallest one, so
 * one long card (the AI briefing, an exception list with long reasons) made
 * the whole row long. From the `lg` breakpoint, where the cards sit three to
 * a row, a card stops growing at CARD_SCROLL_CAP and its body scrolls.
 *
 * Below `lg` the cards are stacked one per row and nothing is capped: the
 * page itself scrolls, and a scrolling box inside a scrolling page is hard to
 * use by touch.
 */

/** On the card: the height it stops growing at. */
export const CARD_SCROLL_CAP = "lg:max-h-[32rem]";

/**
 * On the card's body, which must be a flex child of a `flex-col` card:
 * `min-h-0` lets it shrink below its content so the overflow can scroll.
 */
export const CARD_SCROLL_BODY = "min-h-0 lg:overflow-y-auto lg:[scrollbar-width:thin]";

/**
 * On the same body, with an `aria-label`: a named region the keyboard can
 * focus, so rows cut off by the cap can be scrolled to without a mouse (the
 * lists hold no links to tab to).
 */
export const CARD_SCROLL_REGION = { role: "region", tabIndex: 0 } as const;

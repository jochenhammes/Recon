/**
 * Which review list receives the keyboard (← → Enter Entf) when several are visible: the one used last.
 * `null` = none chosen yet (the tumor card's list answers then).
 */
let active: symbol | null = null;
export const setActiveReview = (owner: symbol) => {
  active = owner;
};
export const activeReview = () => active;

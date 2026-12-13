/**
 * Content types and real table names of shopping lists (docs/DATABASE.md §5).
 * Raw SQL uses these constants; bootstrap checks them against Strapi's
 * metadata so a rename fails at start, not at the first write.
 */
export const SHOPPING_LIST_UID = 'api::shopping-list.shopping-list';
export const SHOPPING_LIST_ITEM_UID = 'api::shopping-list-item.shopping-list-item';

/** `owner_id` and `plan_id` are real columns (useJoinTable: false). */
export const SHOPPING_LISTS_TABLE = 'shopping_lists';
/** `owner_id` and `list_id` are real columns (useJoinTable: false). */
export const SHOPPING_LIST_ITEMS_TABLE = 'shopping_list_items';

/** Unique partial index (plan_id) WHERE deleted_at IS NULL: one live list per plan. */
export const SHOPPING_LIST_PLAN_INDEX = 'shopping_lists_plan_live_uq';

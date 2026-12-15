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

/** Unique partial index (share_token_hash) WHERE share_token_hash IS NOT NULL. */
export const SHOPPING_LIST_SHARE_INDEX = 'shopping_lists_share_token_hash_uq';

/** Users who joined a shared list (shopping/share.ts); `list_id` and `user_id` are real columns. */
export const SHOPPING_LIST_MEMBER_UID = 'api::shopping-list-member.shopping-list-member';
export const SHOPPING_LIST_MEMBERS_TABLE = 'shopping_list_members';
/** Unique index (list_id, user_id): one membership per user and list. */
export const SHOPPING_LIST_MEMBER_INDEX = 'shopping_list_members_list_user_uq';

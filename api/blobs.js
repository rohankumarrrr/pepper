'use strict';
const BLOB_KEYS = {
  items: 'plaid/items', tokens: 'plaid/tokens',
  store: 'plaid/store/', storeState: 'plaid/store/state', storeRemoved: 'plaid/store/removed', storeTxns: 'plaid/store/txns/',
  openings: 'local/openings', matched: 'local/matched', replan: 'local/replan', logo: 'logo/', logoFound: 'local/logo-found',
  sfAccess: 'simplefin/access', sfRead: 'simplefin/read', sfAsked: 'simplefin/asked',
  journal: 'hub/journal',
};

function objectIn(text) {
  let o = null;
  try { o = JSON.parse(text); } catch (e) {  }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}
const unreadable = what => Object.assign(new Error(`Pepper can't read some of the bank data it saved: ${what}. So it asked no bank and changed nothing. Its database has to go back to a time when it could; the README says how.`), { code: 'unreadable', status: 409 });
const UNTIL = 'and doesn\'t re-plan your budget until it can. It left the record as it is; the README says how to repair it.';
const RECORDS = {
  [BLOB_KEYS.matched]: `Pepper can't read its record of which charges paid for your plans, so it matches no charges to them ${UNTIL}`,
  [BLOB_KEYS.openings]: `Pepper can't read its record of what was pending when each budget period began, so it sets and corrects no opening cash ${UNTIL}`,
};

module.exports = { BLOB_KEYS, RECORDS, objectIn, unreadable };

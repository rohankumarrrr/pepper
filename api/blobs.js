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

module.exports = { BLOB_KEYS, objectIn, unreadable };
